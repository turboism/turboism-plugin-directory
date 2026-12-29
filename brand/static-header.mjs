import { persistLanguagePreference, readLanguagePreference } from "./language-preference.mjs";
import {
  DEFAULT_GITHUB_STAR_LABELS,
  applyGitHubStarsToLink,
  formatGitHubStarCopy,
  formatGitHubStars,
  githubStarsStaticScript,
  isValidStarCount,
} from "./github-stars.mjs";
import { attachMenu } from "./menu.mjs";
import {
  BRAND_LOCALES,
  DEFAULT_BRAND_DOCS_HREF,
  normalizeBrandLocale,
  resolveBrandDocsHref,
  resolveBrandNavHref,
} from "./navigation.mjs";
import { readFileSync } from "node:fs";
import { qqMarkup, qqStaticScript } from "./qq.mjs";
const navigation = JSON.parse(readFileSync(new URL("./navigation.json", import.meta.url), "utf8"));
const docsBaseHref =
  navigation.links.find(([key]) => key === "docs")?.[1] ?? DEFAULT_BRAND_DOCS_HREF;
const escape = (value) =>
  String(value)
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
export function renderStaticHeader(
  active = "sdk",
  locale = "en",
  { skipHref = "#main-content", docsSuffix = "", linkOverrides = {} } = {},
) {
  const safeLocale = normalizeBrandLocale(locale);
  const text = navigation.labels[safeLocale] ?? navigation.labels.en;
  const normalizedDocsSuffix =
    typeof docsSuffix === "string" && docsSuffix
      ? docsSuffix.startsWith("/")
        ? docsSuffix.replace(/\/+$/, "")
        : `/${docsSuffix.replace(/\/+$/, "")}`
      : "";
  const skip = skipHref
    ? `<a class="tb-skip-link" data-tb-label="skipToMain" href="${escape(skipHref)}">${escape(text.skipToMain)}</a>`
    : "";
  const resolveLinkHref = (key, href) => {
    if (typeof linkOverrides?.[key] === "string" && linkOverrides[key]) {
      return linkOverrides[key];
    }
    if (key === "docs") {
      return `${resolveBrandDocsHref(safeLocale, href)}${normalizedDocsSuffix}`;
    }
    return resolveBrandNavHref(key, href, safeLocale);
  };
  const nav = `<nav class="tb-nav" aria-label="${escape(text.nav)}">${navigation.links.map(([key, href]) => `<a href="${escape(resolveLinkHref(key, href))}" data-tb-label="${key}"${active && key === active ? ' aria-current="page"' : ""}>${escape(text[key])}</a>`).join("")}</nav>`;
  const language = `<div class="tb-language"><div class="tb-locale" role="group" aria-label="${escape(text.language)}">${["en", "zh", "ja", "ko"].map((value) => `<button type="button" data-tb-lang="${value}" lang="${value === "zh" ? "zh-CN" : value}" aria-pressed="${value === safeLocale}">${{ en: "EN", zh: "中文", ja: "日本語", ko: "한국어" }[value]}</button>`).join("")}</div></div>`;
  const socials = `<div class="tb-socials">${navigation.socials.map((item) => (item.name === "GitHub" ? `<a class="tb-icon tb-icon-github" data-tb-github href="${escape(item.href)}" target="_blank" rel="noopener noreferrer" title="${escape(text.githubTitle)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${item.path}"/></svg><span class="tb-sr-only" data-tb-github-label>${escape(text.githubLabel)}</span> <span class="tb-github-stars" data-tb-github-stars></span> <span class="tb-sr-only" data-tb-github-stars-suffix></span></a>` : `<a class="tb-icon" href="${escape(item.href)}" target="_blank" rel="noopener noreferrer" aria-label="Turboism ${item.name}" title="${item.name}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${item.path}"/></svg></a>${item.name === "Discord" ? qqMarkup(safeLocale) : ""}`)).join("")}</div>`;
  const docsSuffixAttr = normalizedDocsSuffix
    ? ` data-tb-docs-suffix="${escape(normalizedDocsSuffix)}"`
    : "";
  const docsOverrideAttr =
    typeof linkOverrides?.docs === "string" && linkOverrides.docs
      ? ` data-tb-docs-override="${escape(linkOverrides.docs)}"`
      : "";
  return `<header data-turboism-nav data-tb-locale="${safeLocale}"${docsSuffixAttr}${docsOverrideAttr} data-turboism-brand="${navigation.version}" class="tb-header">${skip}<div class="tb-header-row"><a class="tb-logo" href="https://turboism.dev/" aria-label="Turboism">Turboism.</a>${nav}${language}${socials}<details class="tb-menu"><summary aria-label="${escape(text.menu)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg></summary><div class="tb-menu-panel">${nav}${language}</div></details></div></header>`;
}
export const staticHeaderScript =
  `(() => {
 const BRAND_LOCALES=${JSON.stringify(BRAND_LOCALES)};
 const DEFAULT_BRAND_DOCS_HREF=${JSON.stringify(DEFAULT_BRAND_DOCS_HREF)};
 const DOCS_BASE_HREF=${JSON.stringify(docsBaseHref)};
 const THOUSAND_THRESHOLD=1000;
 const COMPACT_HUNDRED_THOUSAND=100000;
 const MILLION_THRESHOLD=1000000;
 const MILLION_ROUNDING_BOUNDARY=999950;
 const DEFAULT_GITHUB_STAR_LABELS=${JSON.stringify(DEFAULT_GITHUB_STAR_LABELS)};
 const persistLanguagePreference=${persistLanguagePreference.toString()};
 const readLanguagePreference=${readLanguagePreference.toString()};
 const attachMenu=${attachMenu.toString()};
 const normalizeBrandLocale=${normalizeBrandLocale.toString()};
 const resolveBrandDocsHref=${resolveBrandDocsHref.toString()};
 const isValidStarCount=${isValidStarCount.toString()};
 const formatGitHubStars=${formatGitHubStars.toString()};
 const formatGitHubStarCopy=${formatGitHubStarCopy.toString()};
 const applyGitHubStarsToLink=${applyGitHubStarsToLink.toString()};
 const labels=${JSON.stringify(navigation.labels)};
 const header=document.querySelector('[data-turboism-nav]'); if(!header)return;
 attachMenu(header);
 const docsSuffix=header.getAttribute('data-tb-docs-suffix')||'';
 const docsOverride=header.getAttribute('data-tb-docs-override')||'';
 const change=(locale,persist)=>{if(!labels[locale])return;header.lang=locale==='zh'?'zh-CN':locale;
  header.setAttribute('data-tb-locale',locale);
  const text=labels[locale];
  header.querySelectorAll('[data-tb-label]').forEach(link=>link.textContent=text[link.dataset.tbLabel]);
  const docsHref=docsOverride||resolveBrandDocsHref(locale,DOCS_BASE_HREF)+docsSuffix;
  header.querySelectorAll('[data-tb-label="docs"]').forEach(link=>link.setAttribute('href',docsHref));
  header.querySelectorAll('nav').forEach(nav=>nav.setAttribute('aria-label',text.nav));
  header.querySelectorAll('.tb-locale').forEach(group=>group.setAttribute('aria-label',text.language));
  header.querySelector('summary')?.setAttribute('aria-label',text.menu);
  header.querySelectorAll('[data-tb-github]').forEach(link=>{
   const labelNode=link.querySelector('[data-tb-github-label]');
   if(labelNode)labelNode.textContent=text.githubLabel;
   const rawCount=link.getAttribute('data-tb-github-stars-count');
   const parsed=rawCount!==null?Number(rawCount):NaN;
   if(isValidStarCount(parsed))applyGitHubStarsToLink(link,parsed,text,locale);
   else link.setAttribute('title',text.githubTitle);
  });
  header.querySelectorAll('[data-tb-lang]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.tbLang===locale)));
  if(persist)persistLanguagePreference(locale);
  if(typeof CustomEvent==='function'&&typeof window!=='undefined'&&typeof window.dispatchEvent==='function'){
   window.dispatchEvent(new CustomEvent('turboism:locale-change',{detail:{locale}}));
  }
 };
 const saved=readLanguagePreference();change(saved||'en',false);
 header.querySelectorAll('[data-tb-lang]').forEach(button=>button.addEventListener('click',()=>change(button.dataset.tbLang,true)));
})();` +
  qqStaticScript() +
  githubStarsStaticScript(navigation.labels);
