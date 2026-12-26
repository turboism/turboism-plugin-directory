"use client";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import navigation from "./navigation.json";
import { formatGitHubStarCopy, loadGitHubStars } from "./github-stars.mjs";
import { attachMenu } from "./menu.mjs";
import { resolveBrandNavHref } from "./navigation.mjs";
import { attachQQ, qqMarkup } from "./qq.mjs";
export type BrandLocale = "en" | "zh" | "ja" | "ko";
export type BrandSite =
  | "home"
  | "features"
  | "docs"
  | "sdk"
  | "plugins"
  | "sponsor"
  | "thanks"
  | "download"
  | "changelog"
  | "about";
const BRAND_HOME_HREF = "https://turboism.dev/";
const CONTACT_EMAIL = "contact@turboism.dev";
const CONTACT_EMAIL_HREF = `mailto:${CONTACT_EMAIL}`;
const PRIVACY_HREF = "https://turboism.dev/privacy";
const TERMS_HREF = "https://turboism.dev/terms";
function BrandQQ({ locale }: { locale: BrandLocale }) {
  const root = useRef<HTMLSpanElement>(null);
  // React compares dangerouslySetInnerHTML by object identity and rewrites innerHTML whenever it changes, which would
  // discard the listeners attachQQ added (and re-disable the trigger) on any parent re-render. Keep it stable per locale.
  const html = useMemo(() => ({ __html: qqMarkup(locale) }), [locale]);
  useEffect(() => {
    if (root.current) return attachQQ(root.current);
  }, [locale]);
  return <span className="tb-qq-host" ref={root} dangerouslySetInnerHTML={html} />;
}
function BrandGitHubLink({
  href,
  path,
  locale,
}: {
  href: string;
  path: string;
  locale: BrandLocale;
}) {
  const [stars, setStars] = useState<number | null>(null);
  const text = navigation.labels[locale] ?? navigation.labels.en;
  useEffect(() => {
    let active = true;
    void loadGitHubStars({
      onUpdate: (count) => {
        if (active) setStars(count);
      },
    });
    return () => {
      active = false;
    };
  }, []);
  const { formatted, suffix, title } = formatGitHubStarCopy(stars, text, locale);
  return (
    <a
      className="tb-icon tb-icon-github"
      data-tb-github=""
      data-tb-github-stars-count={stars !== null ? String(stars) : undefined}
      data-stars-loaded={formatted ? "true" : undefined}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title={title}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d={path} />
      </svg>
      <span className="tb-sr-only" data-tb-github-label="">
        {text.githubLabel}
      </span>{" "}
      <span className="tb-github-stars" data-tb-github-stars="">
        {formatted}
      </span>{" "}
      <span className="tb-sr-only" data-tb-github-stars-suffix="">
        {suffix}
      </span>
    </a>
  );
}
export function BrandSocials({ locale = "en" }: { locale?: BrandLocale } = {}) {
  return (
    <div className="tb-socials">
      {navigation.socials.map((social) => (
        <Fragment key={social.name}>
          {social.name === "GitHub" ? (
            <BrandGitHubLink href={social.href} path={social.path} locale={locale} />
          ) : (
            <a
              className="tb-icon"
              href={social.href}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Turboism ${social.name}`}
              title={social.name}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d={social.path} />
              </svg>
            </a>
          )}
          {social.name === "Discord" && <BrandQQ locale={locale} />}
        </Fragment>
      ))}
    </div>
  );
}
export function BrandHeader({
  active,
  locale = "en",
  languageControl,
  skipHref = "#main-content",
}: {
  active?: BrandSite;
  locale?: BrandLocale;
  languageControl?: ReactNode;
  skipHref?: string | null;
}) {
  const text = navigation.labels[locale] ?? navigation.labels.en;
  const menu = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    document.documentElement.lang = locale === "zh" ? "zh-CN" : locale;
  }, [locale]);
  useEffect(() => {
    if (menu.current) return attachMenu(menu.current);
  }, []);
  const nav = (
    <nav className="tb-nav" aria-label={text.nav}>
      {navigation.links.map(([key, href]) => (
        <a
          key={key}
          href={resolveBrandNavHref(key, href, locale)}
          aria-current={key === active ? "page" : undefined}
        >
          {text[key as BrandSite]}
        </a>
      ))}
    </nav>
  );
  return (
    <header className="tb-header" data-turboism-brand={navigation.version}>
      {skipHref && (
        <a className="tb-skip-link" href={skipHref}>
          {text.skipToMain}
        </a>
      )}
      <div className="tb-header-row">
        <a className="tb-logo" href="https://turboism.dev/" aria-label="Turboism">
          Turboism.
        </a>
        {nav}
        {languageControl && <div className="tb-language">{languageControl}</div>}
        <BrandSocials locale={locale} />
        <details className="tb-menu" ref={menu}>
          <summary aria-label={text.menu}>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M4 7h16M4 12h16M4 17h16" />
            </svg>
          </summary>
          <div className="tb-menu-panel">
            {nav}
            {languageControl && <div className="tb-language">{languageControl}</div>}
          </div>
        </details>
      </div>
    </header>
  );
}
export function BrandFooter({
  locale = "en",
  children,
}: {
  locale?: BrandLocale;
  children?: ReactNode;
} = {}) {
  const text = navigation.labels[locale] ?? navigation.labels.en;
  return (
    <footer className="tb-footer">
      <div>
        <span>
          <a href={BRAND_HOME_HREF}>Turboism</a> © {new Date().getFullYear()}
        </span>
        <a className="tb-footer-contact" href={CONTACT_EMAIL_HREF}>
          {CONTACT_EMAIL}
        </a>
        <nav aria-label={text.legal} className="tb-footer-legal">
          <a href={PRIVACY_HREF}>{text.privacy}</a>
          <a href={TERMS_HREF}>{text.terms}</a>
        </nav>
        {children}
      </div>
    </footer>
  );
}
export function BrandLanguage({
  locale,
  onChange,
}: {
  locale: BrandLocale;
  onChange: (locale: BrandLocale) => void;
}) {
  const text = navigation.labels[locale] ?? navigation.labels.en;
  return (
    <div className="tb-locale" role="group" aria-label={text.language}>
      {(["en", "zh", "ja", "ko"] as const).map((value) => (
        <button
          key={value}
          type="button"
          lang={value === "zh" ? "zh-CN" : value}
          aria-pressed={value === locale}
          onClick={() => onChange(value)}
        >
          {{ en: "EN", zh: "中文", ja: "日本語", ko: "한국어" }[value]}
        </button>
      ))}
    </div>
  );
}
