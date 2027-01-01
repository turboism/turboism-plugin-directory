import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { resolveBrandNavHref } from "./navigation.mjs";
const require = createRequire(import.meta.url),
  { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const navigation = JSON.parse(
  await readFile(new URL("./navigation.json", import.meta.url), "utf8"),
);
const origin = process.env.SITE_ORIGIN || "http://127.0.0.1:3000";
const route = process.env.BRAND_ROUTE || "/",
  site = process.env.BRAND_SITE || "home";
await mkdir("artifacts/brand", { recursive: true });
for (let i = 0; i < 75; i++) {
  try {
    if ((await fetch(origin + route)).ok) break;
  } catch {}
  if (i === 74) throw new Error("Site did not start");
  await new Promise((resolve) => setTimeout(resolve, 1000));
}
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
});
const report = [];
async function verifySkipLinkAndScrollPadding(page, label) {
  const scrollPaddingTop = await page.evaluate(() =>
    parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop),
  );
  assert.ok(
    Number.isFinite(scrollPaddingTop) && scrollPaddingTop >= 96,
    `${label}: html scroll-padding-top should be >= 96px, got ${scrollPaddingTop}`,
  );
  await page.keyboard.press("Tab");
  const skipState = await page.evaluate(() => {
    const active = document.activeElement;
    if (!(active instanceof HTMLAnchorElement)) return null;
    const rect = active.getBoundingClientRect();
    const style = getComputedStyle(active);
    return {
      isSkipLink: active.matches("header.tb-header > a.tb-skip-link"),
      href: active.getAttribute("href"),
      text: active.textContent?.trim() ?? "",
      zIndex: Number(style.zIndex),
      rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
    };
  });
  assert.ok(skipState?.isSkipLink, `${label}: first Tab should focus .tb-skip-link`);
  assert.equal(skipState.href, "#main-content", `${label}: skip link should target #main-content`);
  assert.ok(skipState.text.length > 0, `${label}: skip link text should be non-empty`);
  assert.ok(skipState.zIndex >= 70, `${label}: skip link z-index should be >= 70`);
  assert.ok(
    skipState.rect.x >= 0 &&
      skipState.rect.y >= 0 &&
      skipState.rect.width > 20 &&
      skipState.rect.height > 20,
    `${label}: focused skip link should be visible in viewport`,
  );
  await page.keyboard.press("Enter");
  const targetState = await page.evaluate(() => ({
    id: document.activeElement?.id ?? null,
    tag: document.activeElement?.tagName ?? null,
  }));
  assert.equal(
    targetState.id,
    "main-content",
    `${label}: activating skip link should move focus to #main-content`,
  );
  await page.keyboard.press("Tab");
  const nextInHeader = await page.evaluate(() =>
    Boolean(document.activeElement?.closest("header.tb-header")),
  );
  assert.equal(
    nextInHeader,
    false,
    `${label}: Tab after skip link should move into main content rather than header`,
  );
}
async function verifyMenuDismissal(page, label) {
  const header = page.locator("header.tb-header");
  const menu = header.locator("details.tb-menu");
  const summary = menu.locator(":scope > summary");
  // Escape closes panel and restores focus to <summary>
  await summary.click();
  assert.notEqual(
    await menu.getAttribute("open"),
    null,
    `${label}: menu should open on summary click`,
  );
  await page.keyboard.press("Escape");
  assert.equal(await menu.getAttribute("open"), null, `${label}: Escape should close menu`);
  assert.equal(
    await summary.evaluate((node) => document.activeElement === node),
    true,
    `${label}: Escape should restore focus to summary`,
  );
  // Tabbing past last control inside .tb-menu-panel closes menu before next page element receives focus
  await summary.click();
  assert.notEqual(await menu.getAttribute("open"), null, `${label}: menu should re-open`);
  await menu.locator(".tb-menu-panel a, .tb-menu-panel button").last().focus();
  await page.keyboard.press("Tab");
  assert.equal(await menu.getAttribute("open"), null, `${label}: Tab out should close menu`);
  assert.equal(
    await menu.evaluate((node) => node.contains(document.activeElement)),
    false,
    `${label}: focus should move outside menu`,
  );
  // Clicking outside details.tb-menu closes panel
  await summary.click();
  assert.notEqual(
    await menu.getAttribute("open"),
    null,
    `${label}: menu should open before outside tap`,
  );
  const vp = page.viewportSize();
  const panelBox = await menu.locator(".tb-menu-panel").boundingBox();
  const clickY = panelBox && panelBox.y + panelBox.height < vp.height - 8 ? vp.height - 10 : 40;
  await page.mouse.click(Math.floor(vp.width / 2), clickY);
  assert.equal(
    await menu.getAttribute("open"),
    null,
    `${label}: outside pointerdown should close menu`,
  );
}
async function verifyFooterTargets(page, label) {
  const links = await page.locator("footer.tb-footer a").evaluateAll((nodes) =>
    nodes.map((node) => {
      const rect = node.getBoundingClientRect();
      return {
        href: node.getAttribute("href"),
        text: node.textContent?.trim() ?? "",
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height,
      };
    }),
  );
  assert.ok(links.length > 0, `${label}: expected footer.tb-footer links`);
  for (const link of links) {
    assert.ok(
      link.width >= 24 && link.height >= 24,
      `${label}: footer link "${link.text}" (${link.href}) must be >= 24x24px, got ${link.width}x${link.height}`,
    );
  }
  for (let i = 0; i < links.length; i++) {
    for (let j = i + 1; j < links.length; j++) {
      const a = links[i];
      const b = links[j];
      const overlaps = a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      assert.equal(
        overlaps,
        false,
        `${label}: footer links "${a.text}" and "${b.text}" bounding boxes overlap`,
      );
    }
  }
}
function rgbContrastRatio(fgRgb, bgRgb) {
  const parse = (rgb) => {
    const match = rgb.match(/rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)/);
    if (!match) throw new Error(`Unparseable RGB color: ${rgb}`);
    return match.slice(1, 4).map(Number);
  };
  const luminance = (rgb) => {
    const [r, g, b] = parse(rgb).map((channel) => {
      const value = channel / 255;
      return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const l1 = luminance(fgRgb);
  const l2 = luminance(bgRgb);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}
async function verifyHeaderContrast(page, label, isMobile) {
  const header = page.locator("header.tb-header");
  const navScope = isMobile ? ".tb-menu-panel .tb-nav" : ".tb-header-row > .tb-nav";
  const localeScope = isMobile
    ? ".tb-menu-panel .tb-locale"
    : ".tb-header-row > .tb-language .tb-locale";
  if (isMobile && (await header.locator(".tb-menu").getAttribute("open")) === null)
    await header.locator("summary").click();
  const styles = await header.evaluate(
    (node, { navScope, localeScope }) => {
      const bg = getComputedStyle(node).backgroundColor;
      const activeNav = node.querySelector(`${navScope} a[aria-current="page"]`);
      const inactiveNav = node.querySelector(`${navScope} a:not([aria-current="page"])`);
      const activeLocale = node.querySelector(`${localeScope} button[aria-pressed="true"]`);
      const inactiveLocale = node.querySelector(`${localeScope} button[aria-pressed="false"]`);
      const readStyle = (el) => {
        if (!el) return null;
        const s = getComputedStyle(el);
        return {
          color: s.color,
          fontWeight: Number(s.fontWeight),
          borderBottomStyle: s.borderBottomStyle,
          borderBottomWidth: parseFloat(s.borderBottomWidth),
          borderBottomColor: s.borderBottomColor,
        };
      };
      return {
        bg,
        activeNav: readStyle(activeNav),
        inactiveNav: readStyle(inactiveNav),
        activeLocale: readStyle(activeLocale),
        inactiveLocale: readStyle(inactiveLocale),
      };
    },
    { navScope, localeScope },
  );
  for (const [name, active, inactive] of [
    ["nav", styles.activeNav, styles.inactiveNav],
    ["locale", styles.activeLocale, styles.inactiveLocale],
  ]) {
    assert.ok(active, `${label}: expected active ${name} element`);
    assert.ok(inactive, `${label}: expected inactive ${name} element`);
    assert.equal(
      active.color,
      "rgb(88, 72, 181)",
      `${label}: active ${name} color must be --tb-deep`,
    );
    assert.equal(active.fontWeight, 600, `${label}: active ${name} font-weight must be 600`);
    assert.equal(inactive.fontWeight, 400, `${label}: inactive ${name} font-weight must be 400`);
    assert.equal(
      active.borderBottomStyle,
      "solid",
      `${label}: active ${name} must have solid border-bottom`,
    );
    assert.ok(
      active.borderBottomWidth >= 2,
      `${label}: active ${name} border-bottom width must be >= 2px`,
    );
    assert.equal(
      active.borderBottomColor,
      "rgb(106, 90, 205)",
      `${label}: active ${name} border-bottom color must be --tb-violet`,
    );
    assert.ok(
      rgbContrastRatio(active.borderBottomColor, styles.bg) >= 5.1,
      `${label}: active ${name} indicator contrast must be >= 5.1:1`,
    );
    assert.ok(
      rgbContrastRatio(active.color, styles.bg) >= 6.7,
      `${label}: active ${name} text contrast must be >= 6.7:1`,
    );
  }
  await page.emulateMedia({ forcedColors: "active" });
  const forcedBorders = await header.evaluate(
    (node, { navScope, localeScope }) => {
      const activeNav = node.querySelector(`${navScope} a[aria-current="page"]`);
      const activeLocale = node.querySelector(`${localeScope} button[aria-pressed="true"]`);
      const readBorder = (el) => {
        const s = getComputedStyle(el);
        return { style: s.borderBottomStyle, width: parseFloat(s.borderBottomWidth) };
      };
      return { nav: readBorder(activeNav), locale: readBorder(activeLocale) };
    },
    { navScope, localeScope },
  );
  await page.emulateMedia({ forcedColors: "none" });
  assert.equal(
    forcedBorders.nav.style,
    "solid",
    `${label}: forced-colors nav border must remain solid`,
  );
  assert.ok(
    forcedBorders.nav.width >= 2,
    `${label}: forced-colors nav border width must remain >= 2px`,
  );
  assert.equal(
    forcedBorders.locale.style,
    "solid",
    `${label}: forced-colors locale border must remain solid`,
  );
  assert.ok(
    forcedBorders.locale.width >= 2,
    `${label}: forced-colors locale border width must remain >= 2px`,
  );
  if (isMobile && (await header.locator(".tb-menu").getAttribute("open")) !== null)
    await header.locator("summary").click();
  if (!isMobile) {
    const trigger = header.locator("[data-qq-trigger]");
    if ((await trigger.count()) === 1) {
      await page.waitForFunction(
        () => document.querySelector("[data-qq-trigger]")?.disabled === false,
      );
      await trigger.click();
      const copyBtn = header.locator(".tb-qq-copy");
      await copyBtn.waitFor({ state: "visible" });
      await copyBtn.hover();
      const hoverStyle = await copyBtn.evaluate((el) => {
        const s = getComputedStyle(el);
        return { color: s.color, backgroundColor: s.backgroundColor };
      });
      assert.equal(
        hoverStyle.color,
        "rgb(48, 41, 75)",
        `${label}: .tb-qq-copy:hover text color must be --tb-ink`,
      );
      assert.equal(
        hoverStyle.backgroundColor,
        "rgb(238, 232, 170)",
        `${label}: .tb-qq-copy:hover background must be --tb-yellow`,
      );
      assert.ok(
        rgbContrastRatio(hoverStyle.color, hoverStyle.backgroundColor) >= 10.8,
        `${label}: .tb-qq-copy:hover contrast must be >= 10.8:1`,
      );
      await page.keyboard.press("Escape");
      await header.locator(".tb-qq-panel").waitFor({ state: "hidden" });
    }
  }
}
try {
  for (const width of [1440, 375]) {
    const page = await browser.newPage({
      viewport: { width, height: 900 },
      reducedMotion: "reduce",
    });
    await page.goto(origin + route, { waitUntil: "domcontentloaded" });
    await verifySkipLinkAndScrollPadding(page, `${site}@${width}`);
    for (const locale of ["en", "zh", "ja"]) {
      const header = page.locator("header.tb-header");
      assert.equal(await header.count(), 1);
      assert.equal(await header.getAttribute("data-turboism-brand"), navigation.version);
      if (width < 1200) await header.locator("summary").click();
      const group = header.locator(
        width < 1200 ? ".tb-menu-panel .tb-locale" : ".tb-header-row > .tb-language .tb-locale",
      );
      await group.locator(`button[lang="${locale === "zh" ? "zh-CN" : locale}"]`).click();
      await page.waitForFunction(
        (locale) => document.documentElement.lang === (locale === "zh" ? "zh-CN" : locale),
        locale,
      );
      if (width < 1200 && (await header.locator(".tb-menu").getAttribute("open")) !== null)
        await header.locator("summary").click();
      await page.evaluate(() => document.fonts.ready);
      assert.equal(
        await header.locator(":scope > a.tb-skip-link").textContent(),
        navigation.labels[locale].skipToMain,
        `${site}/${locale}/${width}: skip link label should match locale`,
      );
      const row = header.locator(".tb-header-row");
      assert.deepEqual(
        await row
          .locator(":scope > nav > a")
          .evaluateAll((nodes) => nodes.map((a) => [a.getAttribute("href"), a.textContent])),
        navigation.links.map(([key, href]) => [
          resolveBrandNavHref(key, href, locale),
          navigation.labels[locale][key],
        ]),
      );
      assert.equal(await row.locator(':scope > nav > a[aria-current="page"]').count(), 1);
      const activeEntry = navigation.links.find(([key]) => key === site);
      assert.equal(
        await row.locator(':scope > nav > a[aria-current="page"]').getAttribute("href"),
        resolveBrandNavHref(activeEntry[0], activeEntry[1], locale),
      );
      assert.equal(await row.locator(":scope > .tb-tools").count(), 0);
      assert.deepEqual(
        await row
          .locator(".tb-socials > a")
          .evaluateAll((nodes) => nodes.map((a) => a.getAttribute("href"))),
        navigation.socials.map((item) => item.href),
      );
      const css = await header.evaluate((node) => {
        const h = getComputedStyle(node),
          logo = getComputedStyle(node.querySelector(".tb-logo"));
        return {
          height: h.height,
          background: h.backgroundColor,
          font: h.fontFamily,
          logo: logo.color,
          overflow: document.documentElement.scrollWidth > innerWidth,
        };
      });
      assert.equal(css.height, "80px");
      assert.equal(css.background, "rgb(252, 251, 247)");
      assert.equal(css.logo, "rgb(106, 90, 205)");
      assert.match(css.font, /geist/i);
      assert.equal(css.overflow, false, `${site}/${locale}/${width} horizontal overflow`);
      await verifyHeaderContrast(page, `${site}/${locale}/${width}`, width < 1200);
      await verifyFooterTargets(page, `${site}/${locale}/${width}`);
      await page.evaluate(() => {
        document.activeElement?.blur();
        scrollTo(0, 0);
      });
      await page.screenshot({
        path: `artifacts/brand/${site}-${locale}-${width}.png`,
        fullPage: true,
      });
      report.push({ site, locale, width, ...css });
    }
    await page.close();
  }
  {
    const page = await browser.newPage({
      viewport: { width: 320, height: 568 },
      reducedMotion: "reduce",
    });
    await page.goto(origin + route, { waitUntil: "domcontentloaded" });
    for (const locale of ["en", "zh", "ja"]) {
      const header = page.locator("header.tb-header");
      await header.locator("summary").click();
      await header
        .locator(`.tb-menu-panel .tb-locale button[lang="${locale === "zh" ? "zh-CN" : locale}"]`)
        .click();
      await page.waitForFunction(
        (lang) => document.documentElement.lang === (lang === "zh" ? "zh-CN" : lang),
        locale,
      );
      if ((await header.locator(".tb-menu").getAttribute("open")) !== null)
        await header.locator("summary").click();
      await page.evaluate(() => document.fonts.ready);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
      assert.equal(overflow, false, `${site}/${locale}/320 horizontal overflow`);
      await verifyFooterTargets(page, `${site}/${locale}/320`);
    }
    await page.close();
  }
  for (const vp of [
    { width: 375, height: 812 },
    { width: 640, height: 360 },
  ]) {
    const page = await browser.newPage({ viewport: vp, reducedMotion: "reduce" });
    await page.goto(origin + route, { waitUntil: "domcontentloaded" });
    await verifyMenuDismissal(page, `${site}@${vp.width}x${vp.height}`);
    // Resizing across the 1200px breakpoint closes an open mobile menu
    await page.locator("header.tb-header details.tb-menu > summary").click();
    assert.notEqual(
      await page.locator("header.tb-header details.tb-menu").getAttribute("open"),
      null,
    );
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.waitForFunction(
      () => !document.querySelector("header.tb-header details.tb-menu")?.open,
    );
    assert.equal(
      await page.locator("header.tb-header details.tb-menu").getAttribute("open"),
      null,
      `${site}: resize across 1200px should close menu`,
    );
    await page.close();
  }
  if (process.env.BRAND_SDK_ROUTE) {
    const page = await browser.newPage({ viewport: { width: 375, height: 812 } });
    await page.goto(origin + process.env.BRAND_SDK_ROUTE, { waitUntil: "domcontentloaded" });
    assert.equal(await page.locator("header.tb-header").count(), 1);
    await verifyMenuDismissal(page, "sdk@375x812");
    await page.locator("header.tb-header summary").click();
    await page.locator('.tb-menu-panel [data-tb-lang="zh"]').click();
    assert.equal(await page.locator('.tb-menu-panel [data-tb-label="home"]').textContent(), "首页");
    assert.equal(
      await page.locator('.tb-menu-panel [data-tb-label="thanks"]').getAttribute("href"),
      "https://turboism.dev/thanks",
    );
    await page.locator("header.tb-header summary").click();
    await page.evaluate(() => document.fonts.ready);
    assert.match(
      await page.locator(".tb-logo").evaluate((node) => getComputedStyle(node).fontFamily),
      /geist/i,
    );
    await page.screenshot({ path: "artifacts/brand/sdk-zh-375.png", fullPage: true });
    await page.close();
  }
} finally {
  await browser.close();
  await writeFile("artifacts/brand/report.json", JSON.stringify(report, null, 2));
}
console.log(`Verified ${report.length} shared-header, locale, palette and mobile workflows.`);
