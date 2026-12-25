import { persistLanguagePreference, readLanguagePreference } from "./language-preference.mjs";
import { githubStarsStaticScript } from "./github-stars.mjs";
import { attachMenu } from "./menu.mjs";
import { readFileSync } from "node:fs";
import { qqMarkup, qqStaticScript } from "./qq.mjs";
const navigation = JSON.parse(readFileSync(new URL("./navigation.json", import.meta.url), "utf8"));
const escape = (value) =>
  String(value)
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
export function renderStaticHeader(
  active = "sdk",
  locale = "en",
  { skipHref = "#main-content" } = {},
) {
  const text = navigation.labels[locale] ?? navigation.labels.en;
  const skip = skipHref
    ? `<a class="tb-skip-link" data-tb-label="skipToMain" href="${escape(skipHref)}">${escape(text.skipToMain)}</a>`
    : "";
  const nav = `<nav class="tb-nav" aria-label="${escape(text.nav)}">${navigation.links.map(([key, href]) => `<a href="${escape(href)}" data-tb-label="${key}"${key === active ? ' aria-current="page"' : ""}>${escape(text[key])}</a>`).join("")}</nav>`;
  const language = `<div class="tb-language"><div class="tb-locale" role="group" aria-label="Interface language">${["en", "zh", "ja", "ko"].map((value) => `<button type="button" data-tb-lang="${value}" lang="${value === "zh" ? "zh-CN" : value}" aria-pressed="${value === locale}">${{ en: "EN", zh: "中文", ja: "日本語", ko: "한국어" }[value]}</button>`).join("")}</div></div>`;
  const socials = `<div class="tb-socials">${navigation.socials.map((item) => (item.name === "GitHub" ? `<a class="tb-icon tb-icon-github" data-tb-github href="${escape(item.href)}" target="_blank" rel="noopener noreferrer" title="${item.name}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${item.path}"/></svg><span class="tb-sr-only">Turboism ${item.name}</span> <span class="tb-github-stars" data-tb-github-stars></span> <span class="tb-sr-only" data-tb-github-stars-suffix></span></a>` : `<a class="tb-icon" href="${escape(item.href)}" target="_blank" rel="noopener noreferrer" aria-label="Turboism ${item.name}" title="${item.name}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${item.path}"/></svg></a>${item.name === "Discord" ? qqMarkup(locale) : ""}`)).join("")}</div>`;
  return `<header data-turboism-nav data-turboism-brand="${navigation.version}" class="tb-header">${skip}<div class="tb-header-row"><a class="tb-logo" href="https://turboism.dev/" aria-label="Turboism">Turboism.</a>${nav}${language}${socials}<details class="tb-menu"><summary aria-label="${escape(text.menu)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg></summary><div class="tb-menu-panel">${nav}${language}</div></details></div></header>`;
}
export const staticHeaderScript =
  `(() => {
 const persistLanguagePreference=${persistLanguagePreference.toString()};
 const readLanguagePreference=${readLanguagePreference.toString()};
 const attachMenu=${attachMenu.toString()};
 const labels=${JSON.stringify(navigation.labels)};
 const header=document.querySelector('[data-turboism-nav]'); if(!header)return;
 attachMenu(header);
 const change=(locale,persist)=>{if(!labels[locale])return;header.lang=locale==='zh'?'zh-CN':locale;
  header.querySelectorAll('[data-tb-label]').forEach(link=>link.textContent=labels[locale][link.dataset.tbLabel]);
  document.querySelectorAll('[data-turboism-skip]').forEach(link=>link.textContent=labels[locale].skipToMain);
  header.querySelectorAll('nav').forEach(nav=>nav.setAttribute('aria-label',labels[locale].nav));
  header.querySelector('summary').setAttribute('aria-label',labels[locale].menu);
  header.querySelectorAll('[data-tb-lang]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.tbLang===locale)));
  if(persist)persistLanguagePreference(locale);
 };
 const saved=readLanguagePreference();change(saved||'en',false);
 header.querySelectorAll('[data-tb-lang]').forEach(button=>button.addEventListener('click',()=>change(button.dataset.tbLang,true)));
})();` +
  qqStaticScript() +
  githubStarsStaticScript();
