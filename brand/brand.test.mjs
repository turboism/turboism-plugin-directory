import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { attachMenu } from "./menu.mjs";
import {
  STAR_CACHE_STORAGE_KEY,
  STAR_CACHE_TTL_MS,
  applyGitHubStarsToLink,
  formatGitHubStars,
  loadGitHubStars,
  resolveStarEndpoints,
} from "./github-stars.mjs";
import { renderStaticHeader, staticHeaderScript } from "./static-header.mjs";
const read = (name) => readFileSync(new URL(name, import.meta.url), "utf8");
test("approved palette, shared fonts, and identical site navigation", () => {
  const css = read("brand.css"),
    shell = read("shell.tsx"),
    fonts = read("fonts.ts"),
    nav = JSON.parse(read("navigation.json"));
  for (const color of ["#6A5ACD", "#EEE8AA", "#FCFBF7", "#30294B", "#756D89", "#E5E1EE"])
    assert.ok(css.includes(color));
  assert.doesNotMatch(css, /--color-(red|amber|green)-\d+\s*:/);
  assert.ok(css.includes("prefers-reduced-motion"));
  assert.ok(css.includes(".tb-sr-only{"));
  assert.ok(css.includes(".tb-footer-legal{"));
  assert.ok(css.includes("html{scroll-padding-top:calc(var(--tb-header-height) + 1rem)}"));
  assert.ok(css.includes(".tb-skip-link{"));
  assert.ok(css.includes("z-index:70"));
  assert.deepEqual(
    nav.links.map(([key]) => key),
    ["home", "features", "docs", "sdk", "plugins", "sponsor", "thanks", "download", "about"],
  );
  for (const locale of ["en", "zh", "ja", "ko"]) {
    assert.ok(nav.labels[locale].skipToMain, `missing skipToMain label for ${locale}`);
    for (const [key] of nav.links) assert.ok(nav.labels[locale][key]);
    for (const key of ["legal", "privacy", "terms"]) assert.ok(nav.labels[locale][key]);
  }
  for (const family of ["Geist", "Tinos", "Noto_Serif_SC", "Noto_Serif_JP"])
    assert.ok(fonts.includes(family));
  assert.match(shell, /data-turboism-brand/);
  assert.match(shell, /skipHref = "#main-content"/);
  assert.match(shell, /className="tb-skip-link"/);
  assert.match(shell, /<details/);
  assert.match(shell, /aria-current/);
  assert.match(shell, /attachMenu/);
  assert.match(shell, /contact@turboism\.dev/);
  assert.match(shell, /mailto:/);
  assert.match(shell, /https:\/\/turboism\.dev\/privacy/);
  assert.match(shell, /https:\/\/turboism\.dev\/terms/);
  assert.match(shell, /tb-footer-legal/);
  assert.doesNotMatch(
    shell,
    /tb-tools|非 Live2D 官方出品|给想法一点活动空间|首页设计预览|为创作者而做/,
  );
  assert.ok(read("../app/layout.tsx").includes("@/brand/brand.css"));
});

function createMenuFixture({ hasTools = false } = {}) {
  const emitter = () => {
    const map = new Map();
    return {
      addEventListener(type, fn) {
        (map.get(type) ?? map.set(type, new Set()).get(type)).add(fn);
      },
      removeEventListener(type, fn) {
        map.get(type)?.delete(fn);
      },
      dispatch(type, event = {}) {
        for (const fn of [...(map.get(type) ?? [])]) fn(event);
      },
    };
  };
  const media = { ...emitter(), matches: false, query: "" };
  const doc = {
    ...emitter(),
    activeElement: null,
    defaultView: {
      matchMedia(query) {
        media.query = query;
        return media;
      },
    },
  };
  const summary = {
    focused: 0,
    focus() {
      this.focused++;
      doc.activeElement = summary;
    },
    closest() {
      return null;
    },
  };
  const link = {
    closest(sel) {
      return sel === "a[href]" ? link : null;
    },
  };
  const button = {
    closest() {
      return null;
    },
  };
  const outside = {
    closest() {
      return null;
    },
  };
  const panel = {
    contains(node) {
      return node === panel || node === link || node === button;
    },
  };
  const row = {
    querySelector(sel) {
      return sel === ":scope > .tb-tools" && hasTools ? {} : null;
    },
  };
  const details = {
    ...emitter(),
    open: false,
    ownerDocument: doc,
    matches(sel) {
      return sel === "details.tb-menu";
    },
    querySelector(sel) {
      if (sel === ":scope > summary" || sel === "summary") return summary;
      if (sel === ".tb-menu-panel") return panel;
      return null;
    },
    closest(sel) {
      return sel === ".tb-header-row" ? row : null;
    },
    contains(node) {
      return node === details || node === summary || panel.contains(node);
    },
  };
  return { doc, media, details, summary, panel, link, button, outside };
}

test("attachMenu dismisses on Escape with focus restoration, focusout, outside pointerdown, panel link click, and desktop breakpoint", () => {
  const f = createMenuFixture();
  const cleanup = attachMenu(f.details);
  assert.equal(f.media.query, "(min-width: 1200px)");

  // Escape closes and focuses <summary> when focus is inside details.tb-menu
  f.details.open = true;
  f.doc.activeElement = f.link;
  let prevented = false;
  f.doc.dispatch("keydown", {
    key: "Escape",
    preventDefault() {
      prevented = true;
    },
  });
  assert.equal(f.details.open, false);
  assert.equal(prevented, true);
  assert.equal(f.summary.focused, 1);

  // Escape closes without moving focus when focus was outside details.tb-menu
  f.details.open = true;
  f.doc.activeElement = f.outside;
  f.doc.dispatch("keydown", { key: "Escape", preventDefault() {} });
  assert.equal(f.details.open, false);
  assert.equal(f.summary.focused, 1);

  // focusout closes only when relatedTarget is non-null and outside details.tb-menu
  f.details.open = true;
  f.details.dispatch("focusout", { relatedTarget: null });
  assert.equal(f.details.open, true);
  f.details.dispatch("focusout", { relatedTarget: f.button });
  assert.equal(f.details.open, true);
  f.details.dispatch("focusout", { relatedTarget: f.outside });
  assert.equal(f.details.open, false);

  // pointerdown closes only when target is outside details.tb-menu
  f.details.open = true;
  f.doc.dispatch("pointerdown", { target: f.summary });
  assert.equal(f.details.open, true);
  f.doc.dispatch("pointerdown", { target: f.outside });
  assert.equal(f.details.open, false);

  // click inside panel closes on navigation link, keeps open on language button
  f.details.open = true;
  f.details.dispatch("click", { target: f.button });
  assert.equal(f.details.open, true);
  f.details.dispatch("click", { target: f.link });
  assert.equal(f.details.open, false);

  // crossing desktop breakpoint closes menu
  f.details.open = true;
  f.media.dispatch("change", { matches: false });
  assert.equal(f.details.open, true);
  f.media.dispatch("change", { matches: true });
  assert.equal(f.details.open, false);

  // cleanup removes all listeners
  cleanup();
  f.details.open = true;
  f.doc.dispatch("keydown", { key: "Escape", preventDefault() {} });
  f.details.dispatch("focusout", { relatedTarget: f.outside });
  f.doc.dispatch("pointerdown", { target: f.outside });
  f.details.dispatch("click", { target: f.link });
  f.media.dispatch("change", { matches: true });
  assert.equal(f.details.open, true);
});

test("staticHeaderScript compiles cleanly and wires attachMenu and GitHub stars", () => {
  assert.match(staticHeaderScript, /attachMenu/);
  assert.match(staticHeaderScript, /attachGitHubStars/);
  const staticHtml = renderStaticHeader("sdk");
  const skipIdx = staticHtml.indexOf(
    '<a class="tb-skip-link" data-tb-label="skipToMain" href="#main-content">Skip to main content</a>',
  );
  const logoIdx = staticHtml.indexOf('class="tb-logo"');
  assert.ok(skipIdx !== -1, "static header should render localized skip link");
  assert.ok(logoIdx !== -1 && skipIdx < logoIdx, "skip link must precede logo in static header");
  assert.match(
    renderStaticHeader("sdk", "zh"),
    /<a class="tb-skip-link" data-tb-label="skipToMain" href="#main-content">跳至正文内容<\/a>/,
  );
  assert.doesNotMatch(renderStaticHeader("sdk", "en", { skipHref: null }), /tb-skip-link/);
  const githubLinkMatch = staticHtml.match(/<a\b[^>]*data-tb-github[^>]*>[\s\S]*?<\/a>/);
  assert.ok(githubLinkMatch, "static header should render GitHub link");
  const githubLink = githubLinkMatch[0];
  assert.doesNotMatch(githubLink, /\baria-label=/);
  assert.match(githubLink, /<span class="tb-sr-only">Turboism GitHub<\/span>/);
  assert.match(githubLink, /<span class="tb-github-stars" data-tb-github-stars><\/span>/);
  assert.doesNotMatch(githubLink, /data-tb-github-stars[^>]*aria-hidden/);
  assert.match(githubLink, /<span class="tb-sr-only" data-tb-github-stars-suffix><\/span>/);
  new Function(staticHeaderScript);

  const shell = read("shell.tsx");
  const reactGitHubMatch = shell.match(/function BrandGitHubLink[\s\S]*?\n\}/);
  assert.ok(reactGitHubMatch, "shell.tsx should define BrandGitHubLink");
  const reactGitHub = reactGitHubMatch[0];
  assert.doesNotMatch(reactGitHub, /\baria-label=/);
  assert.match(reactGitHub, /<span className="tb-sr-only">Turboism GitHub<\/span>/);
  assert.match(reactGitHub, /data-tb-github-stars-suffix=""/);
  assert.doesNotMatch(reactGitHub, /tb-github-stars[^>]*aria-hidden/);
});

test("formatGitHubStars formats exact and compact star counts", () => {
  assert.equal(formatGitHubStars(0), "0");
  assert.equal(formatGitHubStars(20), "20");
  assert.equal(formatGitHubStars(999), "999");
  assert.equal(formatGitHubStars(1000), "1k");
  assert.equal(formatGitHubStars(1250), "1.3k");
  assert.equal(formatGitHubStars(28700), "28.7k");
  assert.equal(formatGitHubStars(105000), "105k");
  assert.equal(formatGitHubStars(1200000), "1.2m");
  assert.equal(formatGitHubStars(-1), "");
});

test("loadGitHubStars uses fresh cache, falls back across endpoints, and updates DOM links", async () => {
  const store = new Map();
  const storage = {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, value);
    },
  };
  const calls = [];
  const updates = [];
  let canceled = 0;
  const now = 1_700_000_000_000;
  const fetcher = async (url) => {
    calls.push(url);
    if (url.includes("turboism.dev")) {
      return {
        ok: false,
        status: 503,
        body: {
          cancel() {
            canceled++;
            return Promise.resolve();
          },
        },
      };
    }
    return Response.json({ stargazers_count: 28700 });
  };

  const first = await loadGitHubStars({
    storage,
    fetcher,
    locationOrigin: "https://docs.turboism.dev",
    nowMs: now,
    onUpdate: (count) => updates.push(count),
  });
  assert.equal(first, 28700);
  assert.equal(canceled, 1);
  assert.deepEqual(calls, resolveStarEndpoints("https://docs.turboism.dev"));
  assert.deepEqual(updates, [28700]);
  assert.ok(store.has(STAR_CACHE_STORAGE_KEY));

  // Fresh cache avoids network requests.
  const second = await loadGitHubStars({
    storage,
    fetcher: async () => {
      throw new Error("should not fetch while fresh");
    },
    nowMs: now + 60_000,
  });
  assert.equal(second, 28700);

  // Stale cache emits cached value immediately and refreshes in the background.
  const staleUpdates = [];
  const refreshed = await loadGitHubStars({
    storage,
    fetcher: async () => Response.json({ stars: 28900 }),
    endpoints: ["/api/github-stars"],
    nowMs: now + STAR_CACHE_TTL_MS + 1000,
    onUpdate: (count) => staleUpdates.push(count),
  });
  assert.equal(refreshed, 28900);
  assert.deepEqual(staleUpdates, [28700, 28900]);

  const attrs = new Map();
  const badge = { textContent: "" };
  const suffix = { textContent: "" };
  const link = {
    querySelector: (sel) => {
      if (sel === "[data-tb-github-stars]") return badge;
      if (sel === "[data-tb-github-stars-suffix]") return suffix;
      return null;
    },
    setAttribute: (k, v) => attrs.set(k, v),
  };
  applyGitHubStarsToLink(link, 28700);
  assert.equal(badge.textContent, "28.7k");
  assert.equal(suffix.textContent, " stars");
  assert.equal(attrs.get("data-stars-loaded"), "true");
  assert.equal(attrs.has("aria-label"), false);
  assert.equal(attrs.get("title"), "GitHub (28,700 stars)");

  applyGitHubStarsToLink(link, 1);
  assert.equal(badge.textContent, "1");
  assert.equal(suffix.textContent, " star");
  assert.equal(attrs.has("aria-label"), false);
  assert.equal(attrs.get("title"), "GitHub (1 stars)");
});
