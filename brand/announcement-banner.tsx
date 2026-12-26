"use client";
import { useEffect, useRef, useState } from "react";

// Single source of truth: www/public/announcement.txt, served from the apex domain.
const SOURCE = process.env.NEXT_PUBLIC_ANNOUNCEMENT_URL ?? "https://turboism.dev/announcement.txt";
const MAX_LENGTH = 300;
const HEIGHT = 28;

const GAP = 48;
const SPEED = 50; // px per second

const CSS = `.tb-announcement{position:absolute;top:var(--tb-header-height,5rem);left:0;right:0;z-index:55;height:${HEIGHT}px;padding:0 16px;display:flex;align-items:center;box-sizing:border-box;background:#F1EEF9;border-bottom:1px solid #E5E1EE;color:#30294B;font:12px/${HEIGHT - 1}px -apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif;text-align:center;white-space:nowrap}.tb-announcement-viewport{flex:1;min-width:0;overflow:hidden}.tb-announcement-track{display:inline-flex}.tb-announcement-item{flex:none}.tb-announcement[data-scroll=true]{padding:0;text-align:left}.tb-announcement[data-scroll=true] .tb-announcement-item{padding-right:${GAP}px}.tb-announcement[data-scroll=true] .tb-announcement-track{animation:tb-announce var(--tb-announce-duration,20s) linear infinite}.tb-announcement[data-paused=true] .tb-announcement-track,.tb-announcement-viewport:hover .tb-announcement-track{animation-play-state:paused}.tb-announcement-toggle{flex:none;display:inline-flex;align-items:center;justify-content:center;width:32px;height:100%;padding:0;border:0;border-left:1px solid #E5E1EE;background:#F1EEF9;color:#30294B;cursor:pointer}.tb-announcement-toggle:hover{background:#E5E1EE;color:#6A5ACD}.tb-announcement[data-paused=true] .tb-announcement-toggle{color:#6A5ACD}.tb-announcement-toggle:focus-visible{outline:2px solid #6A5ACD;outline-offset:-2px}@keyframes tb-announce{to{transform:translateX(-50%)}}@media(max-width:700px){.tb-announcement{padding:0 12px}}@media(prefers-reduced-motion:reduce){.tb-announcement,.tb-announcement[data-scroll=true]{height:auto;min-height:${HEIGHT}px;padding:6px 16px;line-height:1.45;white-space:normal;overflow-wrap:anywhere}.tb-announcement-track,.tb-announcement[data-scroll=true] .tb-announcement-track{display:block;max-width:100%;animation:none}.tb-announcement-item,.tb-announcement[data-scroll=true] .tb-announcement-item{display:inline;padding-right:0}.tb-announcement[data-scroll=true] .tb-announcement-item+.tb-announcement-item{display:none}.tb-announcement-toggle{display:none}}@media(prefers-reduced-motion:reduce) and (max-width:700px){.tb-announcement,.tb-announcement[data-scroll=true]{padding:6px 12px}}body:has(.tb-announcement){padding-top:var(--tb-announcement-height,${HEIGHT}px)}`;

const LABELS: Record<string, { pause: string; resume: string }> = {
  en: { pause: "Pause announcement scrolling", resume: "Resume announcement scrolling" },
  zh: { pause: "暂停公告滚动", resume: "继续公告滚动" },
  ja: { pause: "お知らせのスクロールを一時停止", resume: "お知らせのスクロールを再開" },
  ko: { pause: "공지 스크롤 일시정지", resume: "공지 스크롤 다시 시작" },
};

// File format: one line per language, e.g. "en: Maintenance on Saturday" / "zh: 周六维护".
// Lines without a language prefix are shown to every language that has no line of its own.
const LINE = /^(en|zh|ja|ko)\s*[:：]\s*(.*)$/i;

function currentLocale() {
  const lang = (document.documentElement.lang || navigator.language || "en").toLowerCase();
  return lang.slice(0, 2);
}

function pick(raw: string, locale: string) {
  const byLocale: Record<string, string> = {};
  const plain: string[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const match = LINE.exec(line.trim());
    if (match) byLocale[match[1].toLowerCase()] = match[2].trim();
    else if (line.trim()) plain.push(line.trim());
  }
  const text =
    byLocale[locale] || plain.join(" ") || byLocale.en || Object.values(byLocale)[0] || "";
  return text.replace(/\s+/g, " ").trim().slice(0, MAX_LENGTH);
}

export function AnnouncementBanner() {
  const [raw, setRaw] = useState("");
  const [locale, setLocale] = useState("en");

  useEffect(() => {
    const controller = new AbortController();
    fetch(SOURCE, { signal: controller.signal })
      .then((res) => {
        if (res.ok && res.headers.get("content-type")?.startsWith("text/plain")) return res.text();
        // Release an unused body; otherwise the request stays open until the page is closed.
        void res.body?.cancel().catch(() => {});
        return "";
      })
      .then(setRaw)
      .catch(() => {});
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const sync = () => setLocale(currentLocale());
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });
    return () => observer.disconnect();
  }, []);

  const text = pick(raw, locale);
  const root = useRef<HTMLDivElement>(null);
  const item = useRef<HTMLSpanElement>(null);
  const [scroll, setScroll] = useState(false);
  const [paused, setPaused] = useState(false);
  const [duration, setDuration] = useState(20);

  useEffect(() => {
    const docEl = document.documentElement;
    if (!text) {
      docEl.style.removeProperty("--tb-announcement-height");
      return;
    }
    const el = root.current;
    const first = item.current;
    if (!el || !first) return;
    const motionQuery =
      typeof window !== "undefined" && typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-motion: reduce)")
        : null;
    let lastHeight = -1;
    const syncHeight = () => {
      const measured = Math.ceil(el.getBoundingClientRect().height);
      const nextHeight = measured > 0 ? measured : HEIGHT;
      if (nextHeight !== lastHeight) {
        lastHeight = nextHeight;
        docEl.style.setProperty("--tb-announcement-height", `${nextHeight}px`);
      }
    };
    const measure = () => {
      if (motionQuery?.matches) {
        setScroll(false);
        setPaused(false);
        syncHeight();
        return;
      }
      const natural = first.offsetWidth - (el.dataset.scroll === "true" ? GAP : 0);
      const available = el.clientWidth - 32;
      const nextScroll = natural > available;
      setScroll(nextScroll);
      if (!nextScroll) setPaused(false);
      setDuration(Math.max(8, (natural + GAP) / SPEED));
      syncHeight();
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    motionQuery?.addEventListener("change", measure);
    return () => {
      observer.disconnect();
      motionQuery?.removeEventListener("change", measure);
      docEl.style.removeProperty("--tb-announcement-height");
    };
  }, [text]);

  if (!text) return null;
  const labels = LABELS[locale] ?? LABELS.en;
  const toggleLabel = paused ? labels.resume : labels.pause;
  return (
    <>
      <style>{CSS}</style>
      <div
        ref={root}
        className="tb-announcement"
        data-scroll={scroll}
        data-paused={paused}
        style={{ "--tb-announce-duration": `${duration}s` } as React.CSSProperties}
      >
        <div className="tb-announcement-viewport" role="status">
          <span className="tb-announcement-track">
            <span className="tb-announcement-item" ref={item}>
              {text}
            </span>
            {scroll && (
              <span className="tb-announcement-item" aria-hidden="true">
                {text}
              </span>
            )}
          </span>
        </div>
        {scroll && (
          <button
            type="button"
            className="tb-announcement-toggle"
            aria-label={toggleLabel}
            title={toggleLabel}
            onClick={() => setPaused((value) => !value)}
          >
            {paused ? (
              <svg
                width="12"
                height="12"
                viewBox="0 0 12 12"
                fill="currentColor"
                aria-hidden="true"
              >
                <polygon points="3,2 10,6 3,10" />
              </svg>
            ) : (
              <svg
                width="12"
                height="12"
                viewBox="0 0 12 12"
                fill="currentColor"
                aria-hidden="true"
              >
                <rect x="2.5" y="2" width="2.5" height="8" rx="0.5" />
                <rect x="7" y="2" width="2.5" height="8" rx="0.5" />
              </svg>
            )}
          </button>
        )}
      </div>
    </>
  );
}
