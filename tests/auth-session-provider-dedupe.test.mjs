import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { withBasePath } from "../lib/base-path.mjs";
import { resolveDirectoryAuthSyncAction } from "../lib/directory-view.mjs";

const REPO_ROOT = process.cwd();

function transpileTsModule(relPath, customRequire) {
  const fullPath = path.join(REPO_ROOT, relPath);
  const source = readFileSync(fullPath, "utf8");
  const { outputText } = ts.transpileModule(source, {
    fileName: fullPath,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  });
  const moduleObj = { exports: {} };
  const fn = new Function("exports", "require", "module", "__filename", "__dirname", outputText);
  fn(moduleObj.exports, customRequire, moduleObj, fullPath, path.dirname(fullPath));
  return moduleObj.exports;
}

function createFakeWindow() {
  const target = new EventTarget();
  return {
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
  };
}

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeJsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

function loadFreshAuthClient() {
  return transpileTsModule("lib/auth/client.ts", (id) => {
    if (id === "../base-path.mjs" || id === "@/lib/base-path.mjs") {
      return { withBasePath };
    }
    throw new Error(`Unexpected require in lib/auth/client.ts: ${id}`);
  });
}

function depsChanged(prev, next) {
  if (!prev || !next) return true;
  if (prev.length !== next.length) return true;
  for (let i = 0; i < prev.length; i += 1) {
    if (!Object.is(prev[i], next[i])) return true;
  }
  return false;
}

/**
 * Minimal deterministic React hook runtime for executing PublisherAuthSessionProvider
 * and usePublisherAuthSession with real mount/update/unmount effect lifecycles.
 */
function createMiniReactRuntime() {
  const contexts = new Map();
  let currentInstance = null;

  function createContext(defaultValue) {
    const ctx = {
      _defaultValue: defaultValue,
      Provider: ({ value, children }) => ({ type: "CONTEXT_PROVIDER", ctx, value, children }),
    };
    return ctx;
  }

  function nextHookIndex() {
    const idx = currentInstance.hookIndex;
    currentInstance.hookIndex += 1;
    return idx;
  }

  function useState(initial) {
    const inst = currentInstance;
    const idx = nextHookIndex();
    if (!(idx in inst.hooks)) {
      inst.hooks[idx] = typeof initial === "function" ? initial() : initial;
    }
    const setState = (updater) => {
      const prev = inst.hooks[idx];
      const next = typeof updater === "function" ? updater(prev) : updater;
      if (!Object.is(prev, next)) {
        inst.hooks[idx] = next;
        inst.onStateChange?.();
      }
    };
    return [inst.hooks[idx], setState];
  }

  function useRef(initial) {
    const inst = currentInstance;
    const idx = nextHookIndex();
    if (!(idx in inst.hooks)) {
      inst.hooks[idx] = { current: initial };
    }
    return inst.hooks[idx];
  }

  function useMemo(factory, deps) {
    const inst = currentInstance;
    const idx = nextHookIndex();
    const prev = inst.hooks[idx];
    if (!prev || depsChanged(prev.deps, deps)) {
      const value = factory();
      inst.hooks[idx] = { value, deps };
      return value;
    }
    return prev.value;
  }

  function useContext(ctx) {
    return contexts.has(ctx) ? contexts.get(ctx) : ctx._defaultValue;
  }

  function useEffect(effect, deps) {
    const inst = currentInstance;
    const idx = nextHookIndex();
    const prev = inst.hooks[idx];
    if (!prev || depsChanged(prev.deps, deps)) {
      inst.pendingEffects.push({ idx, effect, deps, prevCleanup: prev?.cleanup });
    }
  }

  function createHookInstance(renderFn, onStateChange) {
    const inst = {
      hooks: [],
      hookIndex: 0,
      pendingEffects: [],
      onStateChange,
      lastResult: undefined,
      render(props) {
        inst.hookIndex = 0;
        inst.pendingEffects = [];
        currentInstance = inst;
        try {
          inst.lastResult = renderFn(props);
        } finally {
          currentInstance = null;
        }
        for (const pending of inst.pendingEffects) {
          if (typeof pending.prevCleanup === "function") {
            pending.prevCleanup();
          }
          const cleanup = pending.effect();
          inst.hooks[pending.idx] = { deps: pending.deps, cleanup };
        }
        return inst.lastResult;
      },
      unmount() {
        for (const hook of inst.hooks) {
          if (hook && typeof hook.cleanup === "function") {
            hook.cleanup();
          }
        }
        inst.hooks = [];
      },
    };
    return inst;
  }

  const ReactStub = {
    createContext,
    useState,
    useRef,
    useMemo,
    useContext,
    useEffect,
  };

  const jsxRuntime = {
    jsx: (type, props) => (typeof type === "function" ? type(props) : { type, props }),
    jsxs: (type, props) => (typeof type === "function" ? type(props) : { type, props }),
    Fragment: ({ children }) => children,
  };

  return {
    ReactStub,
    jsxRuntime,
    contexts,
    createHookInstance,
  };
}

async function flushMicrotasks(turns = 6) {
  for (let i = 0; i < turns; i += 1) {
    await Promise.resolve();
  }
}

test("fetchAuthSession coalesces concurrent in-flight requests and isolates per-caller AbortSignals", async () => {
  const originalWindow = globalThis.window;
  const originalFetch = globalThis.fetch;
  const fakeWindow = createFakeWindow();
  globalThis.window = fakeWindow;

  const syncedEvents = [];
  fakeWindow.addEventListener("turboism:auth-session-synced", (event) => {
    syncedEvents.push(event.detail);
  });

  let fetchCalls = 0;
  let capturedInit = null;
  let deferred = createDeferred();

  globalThis.fetch = (url, init) => {
    fetchCalls += 1;
    capturedInit = { url, init };
    return deferred.promise;
  };

  try {
    const client = loadFreshAuthClient();

    // Already-aborted signal rejects immediately without issuing a network request
    const preAborted = new AbortController();
    preAborted.abort();
    await assert.rejects(() => client.fetchAuthSession(preAborted.signal), { name: "AbortError" });
    assert.equal(fetchCalls, 0);

    // Three concurrent callers share a single underlying fetch
    const c1 = new AbortController();
    const c2 = new AbortController();
    const p1 = client.fetchAuthSession(c1.signal);
    const p2 = client.fetchAuthSession(c2.signal);
    const p3 = client.fetchAuthSession();

    assert.equal(fetchCalls, 1);
    assert.equal(capturedInit.url, withBasePath("/api/auth/session"));
    assert.equal(capturedInit.init.cache, "no-store");
    assert.equal(
      capturedInit.init.signal,
      undefined,
      "Shared fetch must not bind an individual caller AbortSignal",
    );

    // Aborting caller 1 rejects only caller 1; callers 2 and 3 still resolve
    c1.abort();
    await assert.rejects(() => p1, { name: "AbortError" });

    const aliceSession = {
      authenticated: true,
      user: {
        githubId: 42,
        login: "alice",
        name: "Alice",
        avatarUrl: "https://example.com/a.png",
        provider: "github",
      },
      capabilities: {
        oauthConfigured: true,
        devMockEnabled: false,
        submissionBotConfigured: true,
      },
    };
    deferred.resolve(makeJsonResponse(aliceSession));

    const [r2, r3] = await Promise.all([p2, p3]);
    assert.deepEqual(r2, aliceSession);
    assert.deepEqual(r3, aliceSession);
    assert.equal(client.getLastKnownAuthenticated(), true);
    assert.equal(client.getLastKnownAuthIdentityKey(), "github:42:alice");
    assert.equal(client.hasKnownAuthSession(), true);
    assert.equal(syncedEvents.length, 1);
    assert.deepEqual(syncedEvents[0], {
      authenticated: true,
      identityKey: "github:42:alice",
    });

    // Sequential fetch after settlement performs a new request, but suppresses duplicate sync broadcast
    deferred = createDeferred();
    const p4 = client.fetchAuthSession();
    assert.equal(fetchCalls, 2);
    deferred.resolve(makeJsonResponse(aliceSession));
    await p4;
    assert.equal(
      syncedEvents.length,
      1,
      "Identical subsequent session must not re-broadcast AUTH_SESSION_SYNCED_EVENT",
    );

    // Switching to another account broadcasts a new AUTH_SESSION_SYNCED_EVENT
    deferred = createDeferred();
    const bobSession = {
      ...aliceSession,
      user: { ...aliceSession.user, githubId: 99, login: "bob", name: "Bob" },
    };
    const p5 = client.fetchAuthSession();
    assert.equal(fetchCalls, 3);
    deferred.resolve(makeJsonResponse(bobSession));
    await p5;
    assert.equal(syncedEvents.length, 2);
    assert.deepEqual(syncedEvents[1], {
      authenticated: true,
      identityKey: "github:99:bob",
    });
  } finally {
    globalThis.window = originalWindow;
    globalThis.fetch = originalFetch;
  }
});

test("logoutAuthSession clears in-flight coalescing and broadcasts signed-out + AUTH_CHANGED_EVENT", async () => {
  const originalWindow = globalThis.window;
  const originalFetch = globalThis.fetch;
  const fakeWindow = createFakeWindow();
  globalThis.window = fakeWindow;

  const syncedEvents = [];
  let authChangedCount = 0;
  fakeWindow.addEventListener("turboism:auth-session-synced", (e) => syncedEvents.push(e.detail));
  fakeWindow.addEventListener("turboism:auth-changed", () => {
    authChangedCount += 1;
  });

  const firstSessionDeferred = createDeferred();
  let sessionFetches = 0;

  globalThis.fetch = (url) => {
    if (String(url).includes("/api/auth/logout")) {
      return Promise.resolve(makeJsonResponse({ ok: true }));
    }
    sessionFetches += 1;
    if (sessionFetches === 1) {
      return firstSessionDeferred.promise;
    }
    return Promise.resolve(
      makeJsonResponse({
        authenticated: false,
        user: null,
        capabilities: {
          oauthConfigured: true,
          devMockEnabled: false,
          submissionBotConfigured: false,
        },
      }),
    );
  };

  try {
    const client = loadFreshAuthClient();

    // Start a session fetch that is still in-flight when logout occurs
    const stalePromise = client.fetchAuthSession();
    assert.equal(sessionFetches, 1);

    const ok = await client.logoutAuthSession();
    assert.equal(ok, true);
    assert.equal(authChangedCount, 1);
    assert.equal(client.getLastKnownAuthenticated(), false);
    assert.equal(syncedEvents.at(-1)?.authenticated, false);

    // Post-logout fetchAuthSession must start a fresh request rather than coalescing onto stalePromise
    const freshSession = await client.fetchAuthSession();
    assert.equal(sessionFetches, 2);
    assert.equal(freshSession.authenticated, false);

    // Resolve stale promise to keep runtime clean
    firstSessionDeferred.resolve(
      makeJsonResponse({
        authenticated: false,
        user: null,
        capabilities: {
          oauthConfigured: true,
          devMockEnabled: false,
          submissionBotConfigured: false,
        },
      }),
    );
    await stalePromise;
  } finally {
    globalThis.window = originalWindow;
    globalThis.fetch = originalFetch;
  }
});

test("PublisherAuthSessionProvider shares 1 session fetch across consumers, filters pageshow.persisted, and fires onSession for late SPA mounts", async () => {
  const originalWindow = globalThis.window;
  const originalFetch = globalThis.fetch;
  const fakeWindow = createFakeWindow();
  globalThis.window = fakeWindow;

  let sessionFetchCalls = 0;
  let currentSessionPayload = {
    authenticated: true,
    user: {
      githubId: 77,
      login: "discord-user",
      name: "Discord User",
      avatarUrl: "https://example.com/d.png",
      provider: "discord",
    },
    capabilities: {
      oauthConfigured: true,
      discordOauthConfigured: true,
      googleOauthConfigured: false,
      devMockEnabled: false,
      submissionBotConfigured: true,
    },
  };

  globalThis.fetch = (url) => {
    if (String(url).includes("/api/auth/logout")) {
      currentSessionPayload = {
        authenticated: false,
        user: null,
        capabilities: currentSessionPayload.capabilities,
      };
      return Promise.resolve(makeJsonResponse({ ok: true }));
    }
    sessionFetchCalls += 1;
    return Promise.resolve(makeJsonResponse(currentSessionPayload));
  };

  try {
    const client = loadFreshAuthClient();
    const runtime = createMiniReactRuntime();

    const providerModule = transpileTsModule(
      "components/publisher-auth-session-provider.tsx",
      (id) => {
        if (id === "react") return runtime.ReactStub;
        if (id === "react/jsx-runtime") return runtime.jsxRuntime;
        if (id === "@/lib/auth/client") return client;
        throw new Error(`Unexpected require in provider: ${id}`);
      },
    );

    const hookModule = transpileTsModule("components/use-publisher-auth-session.ts", (id) => {
      if (id === "react") return runtime.ReactStub;
      if (id === "@/components/publisher-auth-session-provider") return providerModule;
      if (id === "@/lib/auth/client") return client;
      throw new Error(`Unexpected require in hook: ${id}`);
    });

    const consumers = [];
    const renderTree = () => {
      const providerEl = providerInst.render({ children: null });
      runtime.contexts.set(providerEl.ctx, providerEl.value);
      for (const consumer of consumers) {
        consumer.render();
      }
    };

    const providerInst = runtime.createHookInstance(
      (props) => providerModule.PublisherAuthSessionProvider(props),
      () => renderTree(),
    );

    // Mount two always-on root layout consumers (AuthorProfileProvider + PublisherAuthBar)
    const consumerA = runtime.createHookInstance(() => hookModule.usePublisherAuthSession());
    const consumerB = runtime.createHookInstance(() => hookModule.usePublisherAuthSession());
    consumers.push(consumerA, consumerB);

    renderTree();
    assert.equal(consumerA.lastResult.loading, true, "Initial SSR/hydration loading must be true");
    assert.equal(consumerA.lastResult.session, null, "Initial SSR/hydration session must be null");
    assert.equal(
      sessionFetchCalls,
      1,
      "Multiple consumers under Provider must trigger only 1 fetch",
    );

    await flushMicrotasks();
    assert.equal(consumerA.lastResult.loading, false);
    assert.equal(consumerB.lastResult.loading, false);
    assert.equal(consumerA.lastResult.session?.user?.login, "discord-user");
    assert.strictEqual(consumerA.lastResult.session, consumerB.lastResult.session);

    // Initial load pageshow (persisted: false) must NOT refetch
    const nonPersistedEvent = new Event("pageshow");
    Object.defineProperty(nonPersistedEvent, "persisted", { value: false });
    fakeWindow.dispatchEvent(nonPersistedEvent);
    await flushMicrotasks();
    assert.equal(sessionFetchCalls, 1, "pageshow with persisted=false must be ignored");

    // BFCache restore pageshow (persisted: true) triggers exactly 1 refresh
    const persistedEvent = new Event("pageshow");
    Object.defineProperty(persistedEvent, "persisted", { value: true });
    fakeWindow.dispatchEvent(persistedEvent);
    await flushMicrotasks();
    assert.equal(sessionFetchCalls, 2, "pageshow with persisted=true must trigger 1 refresh");

    // SPA navigation mounts SubmitWizard after session is already cached:
    // 0 additional fetches, loading is immediately false, and onSession fires immediately to enforce upload mode
    let submitMode = "github";
    const onSessionCalls = [];
    const submitWizardConsumer = runtime.createHookInstance(() =>
      hookModule.usePublisherAuthSession({
        onSession: (next) => {
          onSessionCalls.push(next);
          if (next.authenticated && (next.user?.provider ?? "github") !== "github") {
            submitMode = "upload";
          }
        },
      }),
    );
    consumers.push(submitWizardConsumer);
    submitWizardConsumer.render();

    assert.equal(sessionFetchCalls, 2, "SPA mount under Provider must not trigger a new fetch");
    assert.equal(submitWizardConsumer.lastResult.loading, false);
    assert.equal(onSessionCalls.length, 1);
    assert.equal(submitMode, "upload");

    // Re-rendering SubmitWizard with unchanged session does NOT re-fire onSession
    submitWizardConsumer.render();
    assert.equal(onSessionCalls.length, 1);

    // Sign-out via logoutAuthSession triggers at most 1 session refresh via AUTH_CHANGED_EVENT
    const callsBeforeLogout = sessionFetchCalls;
    await client.logoutAuthSession();
    await flushMicrotasks();
    assert.equal(
      sessionFetchCalls - callsBeforeLogout,
      1,
      "Logout must trigger at most 1 /api/auth/session verification fetch",
    );
    assert.equal(consumerA.lastResult.session?.authenticated, false);

    // Cleanup provider & verify isolated fallback outside Provider still works and filters pageshow
    providerInst.unmount();
    runtime.contexts.clear();

    const callsBeforeFallback = sessionFetchCalls;
    const isolatedConsumer = runtime.createHookInstance(
      () => hookModule.usePublisherAuthSession(),
      () => isolatedConsumer.render(),
    );
    isolatedConsumer.render();
    await flushMicrotasks();
    assert.equal(sessionFetchCalls - callsBeforeFallback, 1);

    fakeWindow.dispatchEvent(nonPersistedEvent);
    await flushMicrotasks();
    assert.equal(
      sessionFetchCalls - callsBeforeFallback,
      1,
      "Isolated fallback must also ignore pageshow with persisted=false",
    );

    fakeWindow.dispatchEvent(persistedEvent);
    await flushMicrotasks();
    assert.equal(sessionFetchCalls - callsBeforeFallback, 2);

    isolatedConsumer.unmount();
  } finally {
    globalThis.window = originalWindow;
    globalThis.fetch = originalFetch;
  }
});

test("resolveDirectoryAuthSyncAction deduplicates repeated same-identity events while preserving real transitions", () => {
  // 1. Fresh page load, signed-in user on default directory where mount skipped sync (idle):
  //    initial session resolution must trigger 1 sync without bumping serverRefreshNonce.
  assert.deepEqual(
    resolveDirectoryAuthSyncAction({
      status: "idle",
      wasKnown: false,
      wasAuthenticated: false,
      previousIdentityKey: null,
      authenticated: true,
      identityKey: "github:1:alice",
      hasClientLikeIdentity: false,
      isServerPaginated: true,
      likedOnly: false,
    }),
    { action: "sync", refreshServerPage: false },
  );

  // 2. Fresh page load on ?liked=1 (or returning user with local like identity) where mount ALREADY started sync (loading):
  //    initial session resolution must NOT abort/restart metrics or bump serverRefreshNonce.
  assert.deepEqual(
    resolveDirectoryAuthSyncAction({
      status: "loading",
      wasKnown: false,
      wasAuthenticated: false,
      previousIdentityKey: null,
      authenticated: true,
      identityKey: "github:1:alice",
      hasClientLikeIdentity: true,
      isServerPaginated: true,
      likedOnly: true,
    }),
    { action: "noop", refreshServerPage: false },
  );

  // 3. Duplicate AUTH_SESSION_SYNCED_EVENT for the same signed-in identity after sync started/completed:
  //    must be a complete no-op (no metrics abort/refetch, no ?liked=1 refetch).
  for (const status of ["loading", "synced"]) {
    assert.deepEqual(
      resolveDirectoryAuthSyncAction({
        status,
        wasKnown: true,
        wasAuthenticated: true,
        previousIdentityKey: "github:1:alice",
        authenticated: true,
        identityKey: "github:1:alice",
        hasClientLikeIdentity: true,
        isServerPaginated: true,
        likedOnly: true,
      }),
      { action: "noop", refreshServerPage: false },
    );
  }

  // 4. Returning anonymous visitor with client like identity receiving repeated unauthenticated sync events:
  assert.deepEqual(
    resolveDirectoryAuthSyncAction({
      status: "synced",
      wasKnown: true,
      wasAuthenticated: false,
      previousIdentityKey: null,
      authenticated: false,
      identityKey: null,
      hasClientLikeIdentity: true,
      isServerPaginated: true,
      likedOnly: true,
    }),
    { action: "noop", refreshServerPage: false },
  );

  // 5. Real sign-in transition (anonymous -> authenticated) syncs metrics and refreshes ?liked=1 server page
  assert.deepEqual(
    resolveDirectoryAuthSyncAction({
      status: "synced",
      wasKnown: true,
      wasAuthenticated: false,
      previousIdentityKey: null,
      authenticated: true,
      identityKey: "github:1:alice",
      hasClientLikeIdentity: false,
      isServerPaginated: true,
      likedOnly: true,
    }),
    { action: "sync", refreshServerPage: true },
  );

  // 6. Account switch (alice -> bob) syncs metrics and refreshes ?liked=1 server page
  assert.deepEqual(
    resolveDirectoryAuthSyncAction({
      status: "synced",
      wasKnown: true,
      wasAuthenticated: true,
      previousIdentityKey: "github:1:alice",
      authenticated: true,
      identityKey: "github:2:bob",
      hasClientLikeIdentity: false,
      isServerPaginated: true,
      likedOnly: true,
    }),
    { action: "sync", refreshServerPage: true },
  );

  // 7. Sign-out without client like identity clears liked state and refreshes ?liked=1 server page
  assert.deepEqual(
    resolveDirectoryAuthSyncAction({
      status: "synced",
      wasKnown: true,
      wasAuthenticated: true,
      previousIdentityKey: "github:1:alice",
      authenticated: false,
      identityKey: null,
      hasClientLikeIdentity: false,
      isServerPaginated: true,
      likedOnly: true,
    }),
    { action: "signed-out", refreshServerPage: true },
  );

  // 8. Sign-out WITH client like identity re-syncs anonymous likes and refreshes ?liked=1 server page
  assert.deepEqual(
    resolveDirectoryAuthSyncAction({
      status: "synced",
      wasKnown: true,
      wasAuthenticated: true,
      previousIdentityKey: "github:1:alice",
      authenticated: false,
      identityKey: null,
      hasClientLikeIdentity: true,
      isServerPaginated: true,
      likedOnly: true,
    }),
    { action: "sync", refreshServerPage: true },
  );
});

test("RootLayout, PublisherAuthBar, and DirectoryBrowser preserve SSR and deduplication wiring", () => {
  const layoutSource = readFileSync(path.join(REPO_ROOT, "app", "layout.tsx"), "utf8");
  const authBarSource = readFileSync(
    path.join(REPO_ROOT, "components", "publisher-auth-bar.tsx"),
    "utf8",
  );
  const directoryBrowserSource = readFileSync(
    path.join(REPO_ROOT, "components", "directory-browser.tsx"),
    "utf8",
  );

  assert.doesNotMatch(
    layoutSource,
    /^\s*["']use client["']/,
    "app/layout.tsx must remain a Server Component",
  );
  assert.match(
    layoutSource,
    /<LanguageProvider>\s*<PublisherAuthSessionProvider>\s*<AuthorProfileProvider>/,
    "PublisherAuthSessionProvider must sit inside LanguageProvider and outside AuthorProfileProvider",
  );
  assert.doesNotMatch(
    authBarSource,
    /\bfetchAuthSession\b/,
    "PublisherAuthBar must not manually call fetchAuthSession after logoutAuthSession",
  );
  assert.match(
    directoryBrowserSource,
    /resolveDirectoryAuthSyncAction\(/,
    "DirectoryBrowser must guard AUTH_SESSION_SYNCED_EVENT handling via resolveDirectoryAuthSyncAction",
  );
});
