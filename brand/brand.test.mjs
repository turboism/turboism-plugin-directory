import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { attachMenu } from "./menu.mjs";
import {
  STAR_CACHE_STORAGE_KEY,
  STAR_CACHE_TTL_MS,
  applyGitHubStarsToLink,
  formatGitHubStarCopy,
  formatGitHubStars,
  loadGitHubStars,
  resolveStarEndpoints,
} from "./github-stars.mjs";
import { resolveBrandDocsHref, resolveBrandNavHref } from "./navigation.mjs";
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
  assert.ok(css.includes("html{scroll-padding-top:calc(var(--tb-header-height) + 1rem)}"));
  assert.ok(css.includes(".tb-skip-link{"));
  assert.ok(css.includes("z-index:70"));
  assert.ok(css.includes(".tb-footer-legal{"));
  assert.deepEqual(
    nav.links.map(([key]) => key),
    [
      "home",
      "features",
      "docs",
      "sdk",
      "plugins",
      "sponsor",
      "thanks",
      "download",
      "changelog",
      "about",
    ],
  );
  assert.equal(
    nav.links.find(([key]) => key === "changelog")?.[1],
    "https://turboism.dev/changelog",
  );
  for (const locale of ["en", "zh", "ja", "ko"]) {
    assert.ok(nav.labels[locale].skipToMain, `missing skipToMain label for ${locale}`);
    assert.ok(nav.labels[locale].language, `missing language label for ${locale}`);
    for (const [key] of nav.links) assert.ok(nav.labels[locale][key]);
    for (const key of [
      "legal",
      "privacy",
      "terms",
      "githubLabel",
      "githubTitle",
      "githubStarSingular",
      "githubStarPlural",
      "githubStarsTitle",
    ]) {
      assert.ok(nav.labels[locale][key], `missing ${key} label for ${locale}`);
    }
    assert.equal(resolveBrandDocsHref(locale), `https://turboism.dev/docs/${locale}`);
    assert.equal(
      resolveBrandNavHref("docs", "https://turboism.dev/docs", locale),
      `https://turboism.dev/docs/${locale}`,
    );
    assert.equal(
      resolveBrandNavHref("changelog", "https://turboism.dev/changelog", locale),
      "https://turboism.dev/changelog",
    );
  }
  assert.equal(resolveBrandDocsHref("invalid"), "https://turboism.dev/docs/en");
  assert.equal(
    resolveBrandDocsHref("ja", "https://turboism.dev/docs/"),
    "https://turboism.dev/docs/ja",
  );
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

test("brand footer links meet WCAG 2.2 minimum target size and alignment", () => {
  const css = read("brand.css");
  const footerLinkRule = css.match(/(?:^|\})\.tb-footer a\{([^}]+)\}/)?.[1] ?? "";
  assert.ok(footerLinkRule.includes("display:inline-flex"), "footer links must use inline-flex");
  assert.ok(footerLinkRule.includes("align-items:center"), "footer links must center-align text");
  assert.ok(footerLinkRule.includes("min-height:24px"), "footer links must have min-height:24px");
  assert.ok(footerLinkRule.includes("min-width:24px"), "footer links must have min-width:24px");
  const footerSpanRule = css.match(/(?:^|\})\.tb-footer>div>span\{([^}]+)\}/)?.[1] ?? "";
  assert.ok(
    footerSpanRule.includes("display:inline-flex"),
    "footer copyright span must use inline-flex",
  );
  assert.ok(
    footerSpanRule.includes("align-items:center"),
    "footer copyright span must center-align text",
  );
});

function brandContrastRatio(fgHex, bgHex) {
  const luminance = (hex) => {
    const clean = hex.replace(/^#/, "");
    const channels = [0, 2, 4].map((offset) => {
      const value = Number.parseInt(clean.slice(offset, offset + 2), 16) / 255;
      return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  };
  const l1 = luminance(fgHex);
  const l2 = luminance(bgHex);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

test("active nav and locale indicators meet WCAG 2.2 contrast and non-color differentiation", () => {
  const css = read("brand.css");
  const navActiveRule = css.match(/(?:^|\})\.tb-nav a\[aria-current=page\]\{([^}]+)\}/)?.[1] ?? "";
  assert.ok(navActiveRule, "expected .tb-nav a[aria-current=page] rule");
  assert.ok(
    navActiveRule.includes("color:var(--tb-deep)"),
    "active nav link must use --tb-deep text color",
  );
  assert.ok(
    navActiveRule.includes("font-weight:600"),
    "active nav link must use font-weight:600 for non-color differentiation",
  );
  assert.ok(
    navActiveRule.includes("border-bottom:2px solid var(--tb-violet)"),
    "active nav link must use a 2px solid --tb-violet bottom border",
  );
  assert.ok(
    !navActiveRule.includes("--tb-yellow"),
    "active nav link indicator must not use low-contrast --tb-yellow",
  );

  const localeActiveRule =
    css.match(/(?:^|\})\.tb-locale button\[aria-pressed=true\]\{([^}]+)\}/)?.[1] ?? "";
  assert.ok(localeActiveRule, "expected .tb-locale button[aria-pressed=true] rule");
  assert.ok(
    localeActiveRule.includes("color:var(--tb-deep)"),
    "active locale button must use --tb-deep text color",
  );
  assert.ok(
    localeActiveRule.includes("font-weight:600"),
    "active locale button must use font-weight:600 for non-color differentiation",
  );
  assert.ok(
    localeActiveRule.includes("border-bottom:2px solid var(--tb-violet)"),
    "active locale button must use a 2px solid --tb-violet bottom border",
  );
  assert.ok(
    !localeActiveRule.includes("--tb-yellow"),
    "active locale button indicator must not use low-contrast --tb-yellow",
  );

  assert.ok(
    brandContrastRatio("#6A5ACD", "#FCFBF7") >= 5.1,
    "--tb-violet indicator on --tb-paper must exceed WCAG 2.2 SC 1.4.11 (3:1)",
  );
  assert.ok(
    brandContrastRatio("#5848B5", "#FCFBF7") >= 6.7,
    "--tb-deep active text on --tb-paper must exceed WCAG 2.2 SC 1.4.3 (4.5:1)",
  );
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

test("staticHeaderScript compiles cleanly and wires attachMenu, localized docs/labels, and GitHub stars", () => {
  const nav = JSON.parse(read("navigation.json"));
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
  for (const locale of ["en", "zh", "ja", "ko"]) {
    const html = renderStaticHeader("changelog", locale);
    const text = nav.labels[locale];
    assert.ok(
      html.includes(`data-tb-locale="${locale}"`),
      `${locale}: static header should expose data-tb-locale`,
    );
    assert.ok(
      html.includes(`href="https://turboism.dev/docs/${locale}" data-tb-label="docs"`),
      `${locale}: static header docs link should resolve to /docs/${locale}`,
    );
    assert.ok(
      html.includes(
        `href="https://turboism.dev/changelog" data-tb-label="changelog" aria-current="page">${text.changelog}</a>`,
      ),
      `${locale}: static header should render active changelog link`,
    );
    assert.ok(
      html.includes(`<div class="tb-locale" role="group" aria-label="${text.language}">`),
      `${locale}: static header language group should localize aria-label`,
    );
    assert.ok(
      html.includes(`title="${text.githubTitle}"`),
      `${locale}: static header GitHub link should localize default title`,
    );
    assert.ok(
      html.includes(`<span class="tb-sr-only" data-tb-github-label>${text.githubLabel}</span>`),
      `${locale}: static header GitHub link should localize sr-only label`,
    );
  }
  // The skip link is relabelled by the generic [data-tb-label] loop; a dedicated
  // selector for an attribute the markup never renders is dead code.
  assert.match(staticHeaderScript, /querySelectorAll\('\[data-tb-label\]'\)/);
  assert.doesNotMatch(staticHeaderScript, /data-turboism-skip/);
  const githubLinkMatch = staticHtml.match(/<a\b[^>]*data-tb-github[^>]*>[\s\S]*?<\/a>/);
  assert.ok(githubLinkMatch, "static header should render GitHub link");
  const githubLink = githubLinkMatch[0];
  assert.doesNotMatch(githubLink, /\baria-label=/);
  assert.match(githubLink, /<span class="tb-sr-only" data-tb-github-label>Turboism GitHub<\/span>/);
  assert.match(githubLink, /<span class="tb-github-stars" data-tb-github-stars><\/span>/);
  assert.doesNotMatch(githubLink, /data-tb-github-stars[^>]*aria-hidden/);
  assert.match(githubLink, /<span class="tb-sr-only" data-tb-github-stars-suffix><\/span>/);
  new Function(staticHeaderScript);

  // Verify staticHeaderScript updates docs href, language aria-label, and GitHub star copy on locale switch
  const docsLink = {
    dataset: { tbLabel: "docs" },
    textContent: "Docs",
    attrs: new Map([["href", "https://turboism.dev/docs/en"]]),
    setAttribute(k, v) {
      this.attrs.set(k, v);
    },
  };
  const changelogLink = {
    dataset: { tbLabel: "changelog" },
    textContent: "Changelog",
    attrs: new Map(),
    setAttribute(k, v) {
      this.attrs.set(k, v);
    },
  };
  const navNode = {
    attrs: new Map(),
    setAttribute(k, v) {
      this.attrs.set(k, v);
    },
  };
  const localeGroup = {
    attrs: new Map(),
    setAttribute(k, v) {
      this.attrs.set(k, v);
    },
  };
  const summaryNode = {
    attrs: new Map(),
    setAttribute(k, v) {
      this.attrs.set(k, v);
    },
  };
  const ghLabelNode = { textContent: "Turboism GitHub" };
  const ghBadgeNode = { textContent: "28.7k" };
  const ghSuffixNode = { textContent: " stars" };
  const ghLink = {
    attrs: new Map([["data-tb-github-stars-count", "28700"]]),
    getAttribute(k) {
      return this.attrs.has(k) ? this.attrs.get(k) : null;
    },
    setAttribute(k, v) {
      this.attrs.set(k, v);
    },
    querySelector(sel) {
      if (sel === "[data-tb-github-label]") return ghLabelNode;
      if (sel === "[data-tb-github-stars]") return ghBadgeNode;
      if (sel === "[data-tb-github-stars-suffix]") return ghSuffixNode;
      return null;
    },
    closest() {
      return headerNode;
    },
  };
  const langButtons = ["en", "zh", "ja", "ko"].map((value) => {
    const handlers = new Map();
    return {
      dataset: { tbLang: value },
      attrs: new Map(),
      setAttribute(k, v) {
        this.attrs.set(k, v);
      },
      addEventListener(type, fn) {
        handlers.set(type, fn);
      },
      click() {
        handlers.get("click")?.();
      },
    };
  });
  const headerNode = {
    lang: "en",
    attrs: new Map([["data-tb-locale", "en"]]),
    getAttribute(k) {
      return this.attrs.has(k) ? this.attrs.get(k) : null;
    },
    setAttribute(k, v) {
      this.attrs.set(k, v);
    },
    matches() {
      return false;
    },
    querySelector(sel) {
      if (sel === "summary") return summaryNode;
      return null;
    },
    querySelectorAll(sel) {
      if (sel === "[data-tb-label]") return [docsLink, changelogLink];
      if (sel === '[data-tb-label="docs"]') return [docsLink];
      if (sel === "nav") return [navNode];
      if (sel === ".tb-locale") return [localeGroup];
      if (sel === "[data-tb-github]") return [ghLink];
      if (sel === "[data-tb-lang]") return langButtons;
      return [];
    },
  };
  const mockDocument = {
    cookie: "",
    querySelector(sel) {
      return sel === "[data-turboism-nav]" ? headerNode : null;
    },
    querySelectorAll() {
      return [];
    },
    addEventListener() {},
  };
  const mockWindow = {
    location: { hostname: "turboism.dev", protocol: "https:", pathname: "/sdk/index.html" },
    dispatchEvent() {},
  };
  new Function("document", "window", "localStorage", "fetch", staticHeaderScript)(
    mockDocument,
    mockWindow,
    null,
    undefined,
  );
  for (const [idx, locale] of ["en", "zh", "ja", "ko"].entries()) {
    langButtons[idx].click();
    const expected = nav.labels[locale];
    assert.equal(headerNode.getAttribute("data-tb-locale"), locale);
    assert.equal(docsLink.attrs.get("href"), `https://turboism.dev/docs/${locale}`);
    assert.equal(changelogLink.textContent, expected.changelog);
    assert.equal(localeGroup.attrs.get("aria-label"), expected.language);
    assert.equal(ghLabelNode.textContent, expected.githubLabel);
    assert.equal(ghSuffixNode.textContent, ` ${expected.githubStarPlural}`);
    assert.equal(ghLink.attrs.get("title"), formatGitHubStarCopy(28700, expected, locale).title);
  }

  const shell = read("shell.tsx");
  const reactGitHubMatch = shell.match(
    /function BrandGitHubLink[\s\S]*?\r?\n\}(?=\r?\nexport function BrandSocials)/,
  );
  assert.ok(reactGitHubMatch, "shell.tsx should define BrandGitHubLink");
  const reactGitHub = reactGitHubMatch[0];
  assert.doesNotMatch(reactGitHub, /\baria-label=/);
  assert.match(reactGitHub, /data-tb-github-label=""/);
  assert.match(reactGitHub, /\{text\.githubLabel\}/);
  assert.match(reactGitHub, /data-tb-github-stars-suffix=""/);
  assert.doesNotMatch(reactGitHub, /tb-github-stars[^>]*aria-hidden/);
  assert.doesNotMatch(shell, /aria-label="Language"/);
});

test("renderStaticHeader supports channel overrides without mutating navigation.json and preserves docsSuffix in staticHeaderScript", () => {
  const betaHtml = renderStaticHeader(null, "en", {
    skipHref: null,
    docsSuffix: "/beta",
  });
  assert.doesNotMatch(betaHtml, /aria-current="page"/);
  assert.ok(
    betaHtml.includes('data-tb-docs-suffix="/beta"'),
    "beta header should expose data-tb-docs-suffix",
  );
  assert.ok(
    betaHtml.includes('href="https://turboism.dev/docs/en/beta" data-tb-label="docs"'),
    "beta header docs link should include /beta suffix",
  );
  assert.ok(
    betaHtml.includes('href="https://turboism.dev/sdk/index.html" data-tb-label="sdk">SDK</a>'),
    "beta header sdk link should not carry aria-current=page",
  );

  const overriddenHtml = renderStaticHeader("sdk", "zh", {
    skipHref: null,
    linkOverrides: {
      docs: "https://turboism.dev/docs/zh/beta",
      sdk: "https://turboism.dev/docs/sdk-beta/index.html",
    },
  });
  assert.ok(
    overriddenHtml.includes('href="https://turboism.dev/docs/zh/beta" data-tb-label="docs"'),
  );
  assert.ok(
    overriddenHtml.includes(
      'href="https://turboism.dev/docs/sdk-beta/index.html" data-tb-label="sdk" aria-current="page"',
    ),
  );

  // staticHeaderScript should preserve data-tb-docs-suffix when switching locales
  const docsLink = {
    dataset: { tbLabel: "docs" },
    textContent: "Docs",
    attrs: new Map([["href", "https://turboism.dev/docs/en/beta"]]),
    setAttribute(k, v) {
      this.attrs.set(k, v);
    },
  };
  const langButtons = ["en", "zh", "ja", "ko"].map((value) => {
    const handlers = new Map();
    return {
      dataset: { tbLang: value },
      attrs: new Map(),
      setAttribute(k, v) {
        this.attrs.set(k, v);
      },
      addEventListener(type, fn) {
        handlers.set(type, fn);
      },
      click() {
        handlers.get("click")?.();
      },
    };
  });
  const headerNode = {
    lang: "en",
    attrs: new Map([
      ["data-tb-locale", "en"],
      ["data-tb-docs-suffix", "/beta"],
    ]),
    getAttribute(k) {
      return this.attrs.has(k) ? this.attrs.get(k) : null;
    },
    setAttribute(k, v) {
      this.attrs.set(k, v);
    },
    matches() {
      return false;
    },
    querySelector() {
      return null;
    },
    querySelectorAll(sel) {
      if (sel === "[data-tb-label]") return [docsLink];
      if (sel === '[data-tb-label="docs"]') return [docsLink];
      if (sel === "[data-tb-lang]") return langButtons;
      return [];
    },
  };
  const dispatched = [];
  new Function("document", "window", "localStorage", "fetch", staticHeaderScript)(
    {
      cookie: "",
      querySelector: (sel) => (sel === "[data-turboism-nav]" ? headerNode : null),
      querySelectorAll: () => [],
      addEventListener() {},
    },
    {
      location: {
        hostname: "turboism.dev",
        protocol: "https:",
        pathname: "/docs/sdk-beta/index.html",
      },
      dispatchEvent(ev) {
        dispatched.push(ev);
      },
    },
    null,
    undefined,
  );
  for (const [idx, locale] of ["en", "zh", "ja", "ko"].entries()) {
    langButtons[idx].click();
    assert.equal(docsLink.attrs.get("href"), `https://turboism.dev/docs/${locale}/beta`);
  }
  assert.ok(
    dispatched.some((ev) => ev?.type === "turboism:locale-change" && ev?.detail?.locale === "ko"),
    "staticHeaderScript should dispatch turboism:locale-change event",
  );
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
  assert.equal(attrs.get("data-tb-github-stars-count"), "28700");
  assert.equal(attrs.get("data-stars-loaded"), "true");
  assert.equal(attrs.has("aria-label"), false);
  assert.equal(attrs.get("title"), "GitHub (28,700 stars)");

  applyGitHubStarsToLink(link, 1);
  assert.equal(badge.textContent, "1");
  assert.equal(suffix.textContent, " star");
  assert.equal(attrs.has("aria-label"), false);
  assert.equal(attrs.get("title"), "GitHub (1 star)");

  const nav = JSON.parse(read("navigation.json"));
  applyGitHubStarsToLink(link, 28700, nav.labels.zh, "zh");
  assert.equal(suffix.textContent, " 个星标");
  assert.equal(attrs.get("title"), "GitHub（28,700 个星标）");

  applyGitHubStarsToLink(link, 28700, nav.labels.ja, "ja");
  assert.equal(suffix.textContent, " スター");
  assert.equal(attrs.get("title"), "GitHub（28,700 スター）");

  applyGitHubStarsToLink(link, 28700, nav.labels.ko, "ko");
  assert.equal(suffix.textContent, " 스타");
  assert.equal(attrs.get("title"), "GitHub (28,700 스타)");
});

test("AnnouncementBanner keeps clear button semantics, wraps in reduced motion, and syncs height", () => {
  const banner = read("announcement-banner.tsx");

  // Action button uses dynamic localized pause/resume labels without conflicting aria-pressed state.
  assert.match(banner, /type="button"/);
  assert.doesNotMatch(banner, /aria-pressed/);
  assert.match(banner, /aria-label=\{toggleLabel\}/);
  assert.match(banner, /title=\{toggleLabel\}/);
  assert.match(banner, /data-paused=\{paused\}/);
  assert.match(banner, /\.tb-announcement\[data-paused=true\] \.tb-announcement-toggle/);
  assert.match(banner, /\.tb-announcement\[data-paused=true\] \.tb-announcement-track/);
  assert.match(banner, /animation-play-state:paused/);
  assert.match(banner, /\.tb-announcement-toggle:focus-visible\{outline:/);

  for (const locale of ["en", "zh", "ja", "ko"]) {
    assert.match(
      banner,
      new RegExp(
        `${locale}:\\s*\\{\\s*pause:\\s*["'][^"']+["'],\\s*resume:\\s*["'][^"']+["']\\s*\\}`,
      ),
    );
  }

  // Button must live outside the role="status" container so toggling does not re-announce the banner text.
  const statusIdx = banner.indexOf('className="tb-announcement-viewport" role="status"');
  const statusCloseIdx = banner.indexOf("</div>", statusIdx);
  const buttonIdx = banner.indexOf("<button", statusIdx);
  assert.ok(statusIdx > -1, 'role="status" must be on the viewport container');
  assert.ok(
    statusCloseIdx > statusIdx && buttonIdx > statusCloseIdx,
    'pause button must be outside the role="status" live region',
  );

  // Reduced-motion mode wraps text cleanly without unfocusable horizontal overflow.
  assert.match(banner, /@media\(prefers-reduced-motion:reduce\)/);
  assert.doesNotMatch(banner, /overflow-x:\s*auto/);
  assert.match(banner, /height:auto;min-height:\$\{HEIGHT\}px;padding:6px 16px/);
  assert.match(banner, /white-space:normal;overflow-wrap:anywhere/);
  assert.match(banner, /padding:6px 12px/);
  assert.match(banner, /animation:none/);
  assert.match(banner, /\.tb-announcement-toggle\{display:none\}/);

  // Dynamic height sync keeps body padding and viewport shells aligned with wrapped banners.
  assert.match(
    banner,
    /body:has\(\.tb-announcement\)\{padding-top:var\(--tb-announcement-height,\$\{HEIGHT\}px\)\}/,
  );
  assert.match(banner, /setProperty\("--tb-announcement-height"/);
  assert.match(banner, /removeProperty\("--tb-announcement-height"/);
});
