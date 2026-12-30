/**
 * @server-only
 * Server-side Markdown parsing and HTML sanitization pipeline.
 * Must NEVER be imported by browser / "use client" modules.
 */
import { Marked } from "marked";
import sanitizeHtml from "sanitize-html";
import type { IOptions as SanitizeHtmlOptions } from "sanitize-html";
import { selectLocalizedReadme } from "./localized-doc.mjs";

if (typeof window !== "undefined") {
  throw new Error(
    "lib/readme-renderer.ts is server-only and must not be imported in client bundles.",
  );
}

const TABLE_SCROLL_REGION_CLASSES = [
  "tb-scroll-region",
  "my-6",
  "overflow-x-auto",
  "rounded-xl",
  "border",
  "border-[var(--tb-border)]",
  "bg-white",
  "focus-visible:outline-none",
  "focus-visible:ring-2",
  "focus-visible:ring-[var(--tb-violet)]",
  "focus-visible:ring-offset-2",
  "focus-visible:ring-offset-[var(--tb-paper)]",
] as const;

const TABLE_SCROLL_REGION_CLASS_NAME = TABLE_SCROLL_REGION_CLASSES.join(" ");
const CODE_LANGUAGE_CLASS_PATTERN = /^language-[A-Za-z0-9_+-]+$/;

const README_LINK_BASE_CLASSES = [
  "text-[var(--tb-violet)]",
  "hover:text-[var(--tb-deep)]",
  "hover:underline",
  "transition-colors",
] as const;

const README_EXTERNAL_LINK_EXTRA_CLASSES = ["inline-flex", "items-center", "gap-1"] as const;

const README_LINK_BASE_CLASS_NAME = README_LINK_BASE_CLASSES.join(" ");
const README_EXTERNAL_LINK_CLASS_NAME = [
  ...README_LINK_BASE_CLASSES,
  ...README_EXTERNAL_LINK_EXTRA_CLASSES,
].join(" ");

const DEFAULT_GIT_REF = "main";
const DEFAULT_ID_PREFIX = "readme-";
const SAFE_ID_PREFIX_PATTERN = /^[A-Za-z][A-Za-z0-9_-]*$/;
const GITHUB_SEGMENT_PATTERN = /^[A-Za-z0-9_.-]+$/;
const SAFE_GIT_REF_SEGMENT_PATTERN = /^[A-Za-z0-9._+-]+$/;

export interface ReadmeRenderOptions {
  gitRef?: string;
  idPrefix?: string;
}

const ALLOWED_IMAGE_HOSTS = new Set([
  "raw.githubusercontent.com",
  "github.com",
  "turboism.dev",
  "plugin.turboism.dev",
]);

function isAllowedImageHost(hostname: string): boolean {
  if (ALLOWED_IMAGE_HOSTS.has(hostname)) return true;
  if (hostname.endsWith(".turboism.dev")) return true;
  return false;
}

function parseGitHubRepoUrl(repositoryUrl?: string): { owner: string; repo: string } | null {
  if (typeof repositoryUrl !== "string" || !repositoryUrl.trim()) return null;
  try {
    const parsed = new URL(repositoryUrl.trim());
    if (parsed.protocol !== "https:" || parsed.hostname !== "github.com") {
      return null;
    }
    const segments = parsed.pathname.split("/").filter(Boolean);
    if (segments.length < 2) return null;
    const owner = segments[0];
    const repo = segments[1].replace(/\.git$/i, "");
    if (
      !owner ||
      !repo ||
      owner === "." ||
      owner === ".." ||
      repo === "." ||
      repo === ".." ||
      !GITHUB_SEGMENT_PATTERN.test(owner) ||
      !GITHUB_SEGMENT_PATTERN.test(repo)
    ) {
      return null;
    }
    return { owner, repo };
  } catch {
    return null;
  }
}

function normalizeGitRef(gitRef?: string): string {
  if (typeof gitRef !== "string") return DEFAULT_GIT_REF;
  const trimmed = gitRef.trim();
  if (!trimmed || trimmed.includes("..") || trimmed.includes("\\")) {
    return DEFAULT_GIT_REF;
  }
  const segments = trimmed.split("/").filter(Boolean);
  if (segments.length === 0) return DEFAULT_GIT_REF;
  for (const segment of segments) {
    if (segment === "." || segment === ".." || !SAFE_GIT_REF_SEGMENT_PATTERN.test(segment)) {
      return DEFAULT_GIT_REF;
    }
  }
  return segments.join("/");
}

function encodePathSegments(path: string): string {
  return path
    .split("/")
    .filter(Boolean)
    .map((segment) => {
      try {
        return encodeURIComponent(decodeURIComponent(segment));
      } catch {
        return encodeURIComponent(segment);
      }
    })
    .join("/");
}

function normalizeIdPrefix(idPrefix?: string): string {
  if (typeof idPrefix !== "string") return DEFAULT_ID_PREFIX;
  const trimmed = idPrefix.trim();
  if (!trimmed || !SAFE_ID_PREFIX_PATTERN.test(trimmed)) {
    return DEFAULT_ID_PREFIX;
  }
  return trimmed;
}

/**
 * Generates a deterministic, GitHub-compatible slug from heading plain text.
 */
export function slugifyHeading(text: string): string {
  const normalized = text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]+/gu, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
  return normalized || "section";
}

/**
 * Derives a Git ref from a matching GitHub release tag, or falls back to the
 * verified catalog source revision and finally to "main".
 */
export function deriveGitRefFromReleaseUrl(
  repositoryUrl?: string,
  releaseUrl?: string,
  sourceRevision?: string,
): string {
  const repoInfo = parseGitHubRepoUrl(repositoryUrl);
  if (!repoInfo) {
    return DEFAULT_GIT_REF;
  }
  if (typeof releaseUrl === "string" && releaseUrl.trim()) {
    try {
      const parsed = new URL(releaseUrl.trim());
      if (parsed.protocol === "https:" && parsed.hostname === "github.com") {
        const segments = parsed.pathname.split("/").filter(Boolean);
        if (
          segments.length >= 5 &&
          segments[0].toLowerCase() === repoInfo.owner.toLowerCase() &&
          segments[1].toLowerCase() === repoInfo.repo.toLowerCase() &&
          segments[2] === "releases" &&
          segments[3] === "tag"
        ) {
          const rawTag = segments
            .slice(4)
            .map((segment) => {
              try {
                return decodeURIComponent(segment);
              } catch {
                return segment;
              }
            })
            .join("/");
          return normalizeGitRef(rawTag);
        }
      }
    } catch {
      // Fall through to the verified source revision.
    }
  }
  if (typeof sourceRevision === "string" && /^[a-f0-9]{40}$/.test(sourceRevision.trim())) {
    return sourceRevision.trim();
  }
  return DEFAULT_GIT_REF;
}

/**
 * Pre-processes markdown source by stripping YAML front matter and compatibility markers.
 */
export function sanitizeMarkdownSource(markdown: string): string {
  if (typeof markdown !== "string") return "";
  // Strip YAML front matter: leading `---` followed by lines and ending with `---`
  let cleaned = markdown.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
  // Strip compatibility comment markers: <!-- compatibility:begin --> and <!-- compatibility:end -->
  cleaned = cleaned.replace(/<!--\s*compatibility:begin\s*-->/gi, "");
  cleaned = cleaned.replace(/<!--\s*compatibility:end\s*-->/gi, "");
  // Strip any remaining HTML comments
  cleaned = cleaned.replace(/<!--[\s\S]*?-->/g, "");
  return cleaned;
}

/**
 * Resolves a relative link against a repository base URL, or neutralizes it to '#'.
 */
export function resolveLinkHref(href: string, repositoryUrl?: string, gitRef?: string): string {
  if (!href) return "#";
  const trimmed = href.trim();

  // Allow in-page anchor links
  if (trimmed.startsWith("#")) return trimmed;

  // Reject protocol-relative URLs
  if (trimmed.startsWith("//")) return "#";

  // Neutralize dangerous protocols
  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith("javascript:") ||
    lower.startsWith("vbscript:") ||
    lower.startsWith("data:") ||
    lower.startsWith("file:")
  ) {
    return "#";
  }

  // Absolute HTTPS/HTTP URLs
  if (lower.startsWith("https://") || lower.startsWith("http://")) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        return trimmed;
      }
    } catch {
      return "#";
    }
  }

  // Relative link resolution: if repositoryUrl is provided, resolve against GitHub blob/<ref>
  const repoInfo = parseGitHubRepoUrl(repositoryUrl);
  if (repoInfo) {
    // Strip leading `./` and `../`
    const cleanRelative = trimmed.replace(/^(\.\.\/|\.\/)+/, "");
    const safeRef = encodePathSegments(normalizeGitRef(gitRef));
    return `https://github.com/${repoInfo.owner}/${repoInfo.repo}/blob/${safeRef}/${cleanRelative}`;
  }

  return "#";
}

/**
 * Resolves an image source (absolute HTTPS URL on an allowed host, or relative path
 * against raw.githubusercontent.com for a valid GitHub repository URL).
 * Returns null when the source is unsafe, relative without a valid GitHub repo, or disallowed.
 */
export function resolveImageSrc(
  src: string,
  repositoryUrl?: string,
  gitRef?: string,
): string | null {
  if (typeof src !== "string") return null;
  const trimmed = src.trim();
  if (!trimmed) return null;

  // Reject protocol-relative, fragment-only, query-only, and dangerous schemes
  if (trimmed.startsWith("//") || trimmed.startsWith("#") || trimmed.startsWith("?")) {
    return null;
  }

  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith("javascript:") ||
    lower.startsWith("vbscript:") ||
    lower.startsWith("data:") ||
    lower.startsWith("file:")
  ) {
    return null;
  }

  // Absolute URL with scheme
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === "https:" && isAllowedImageHost(parsed.hostname)) {
        return parsed.toString();
      }
    } catch {
      return null;
    }
    return null;
  }

  // Relative image path: resolve against raw.githubusercontent.com/<owner>/<repo>/<ref>/<path>
  const repoInfo = parseGitHubRepoUrl(repositoryUrl);
  if (!repoInfo) return null;

  const pathWithoutQueryOrHash = trimmed.split(/[?#]/, 1)[0] ?? "";
  const rawSegments = pathWithoutQueryOrHash.split("/");
  const resolvedSegments: string[] = [];
  for (const segment of rawSegments) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      if (resolvedSegments.length > 0) {
        resolvedSegments.pop();
      }
      continue;
    }
    resolvedSegments.push(segment);
  }
  if (resolvedSegments.length === 0) return null;

  const encodedRef = encodePathSegments(normalizeGitRef(gitRef));
  const encodedPath = encodePathSegments(resolvedSegments.join("/"));
  const candidate = `https://raw.githubusercontent.com/${encodeURIComponent(repoInfo.owner)}/${encodeURIComponent(repoInfo.repo)}/${encodedRef}/${encodedPath}`;

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === "https:" && isAllowedImageHost(parsed.hostname)) {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Strips inline HTML tags and decodes basic entities to derive plain text for captions/aria-labels.
 */
function stripHtmlToPlainText(html: string): string {
  return html
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function buildTableLabel(headingText: string): string {
  const cleaned = headingText.trim();
  if (!cleaned) return "Data table";
  if (/\btable$/i.test(cleaned)) return cleaned;
  return `${cleaned} table`;
}

function buildNamespacedAnchorHref(fragmentHref: string, idPrefix: string): string {
  if (fragmentHref === "#") return "#";
  const rawFragment = fragmentHref.slice(1).trim();
  if (!rawFragment) return "#";
  let decoded = rawFragment;
  try {
    decoded = decodeURIComponent(rawFragment);
  } catch {
    decoded = rawFragment;
  }
  if (decoded.startsWith(idPrefix)) {
    const suffix = slugifyHeading(decoded.slice(idPrefix.length));
    return `#${idPrefix}${suffix}`;
  }
  return `#${idPrefix}${slugifyHeading(decoded)}`;
}

/**
 * Creates a marked instance configured for strict safe and accessible rendering:
 * - No raw HTML tags
 * - Sanitized external links with target="_blank" and rel="noreferrer noopener"
 * - Same-tab namespaced in-page #anchor links matching heading IDs
 * - Images from allowed HTTPS hosts or resolved relative GitHub repo paths; others dropped
 * - Headings demoted so <h1> becomes <h2> (capped at <h6>) with deterministic collision-safe IDs
 * - Tables wrapped in focusable scroll regions with captions and scope="col" headers
 * - Code blocks focusable with descriptive region labels
 */
export function createSafeMarkedParser(repositoryUrl?: string, options?: ReadmeRenderOptions) {
  const headingStack: Array<{ rawDepth: number; renderedLevel: number }> = [];
  const usedSlugs = new Set<string>();
  let lastHeadingText = "";
  const gitRef = normalizeGitRef(options?.gitRef);
  const idPrefix = normalizeIdPrefix(options?.idPrefix);

  const marked = new Marked({
    gfm: true,
    breaks: false,
    hooks: {
      preprocess(markdown) {
        headingStack.length = 0;
        usedSlugs.clear();
        lastHeadingText = "";
        return markdown;
      },
    },
    tokenizer: {
      html() {
        // Prevent CommonMark HTML blocks from swallowing subsequent Markdown lines;
        // inline HTML tags are still tokenized and suppressed by renderer.html()
        // and final output is sanitized by sanitizeHtml.
        return undefined;
      },
    },
    renderer: {
      html() {
        // Suppress all raw HTML tokens
        return "";
      },
      heading({ tokens, depth }) {
        const inlineHtml = this.parser.parseInline(tokens);
        lastHeadingText = stripHtmlToPlainText(inlineHtml);

        while (headingStack.length > 0 && headingStack[headingStack.length - 1].rawDepth >= depth) {
          headingStack.pop();
        }
        const level =
          headingStack.length === 0
            ? 2
            : Math.min(6, headingStack[headingStack.length - 1].renderedLevel + 1);
        headingStack.push({ rawDepth: depth, renderedLevel: level });

        const baseSlug = slugifyHeading(lastHeadingText);
        let uniqueSlug = baseSlug;
        let suffix = 1;
        while (usedSlugs.has(uniqueSlug)) {
          uniqueSlug = `${baseSlug}-${suffix}`;
          suffix += 1;
        }
        usedSlugs.add(uniqueSlug);

        const headingId = `${idPrefix}${uniqueSlug}`;
        return `<h${level} id="${escapeHtml(headingId)}">${inlineHtml}</h${level}>\n`;
      },
      tablecell(token) {
        const content = this.parser.parseInline(token.tokens);
        const tag = token.header ? "th" : "td";
        const scopeAttr = token.header ? ' scope="col"' : "";
        const alignAttr = token.align ? ` align="${escapeHtml(token.align)}"` : "";
        const cellHtml =
          token.header && stripHtmlToPlainText(content) === ""
            ? '<span class="sr-only">Column</span>'
            : content;
        return `<${tag}${scopeAttr}${alignAttr}>${cellHtml}</${tag}>\n`;
      },
      table(token) {
        let headerCells = "";
        for (let i = 0; i < token.header.length; i += 1) {
          headerCells += this.tablecell(token.header[i]);
        }
        const headerRow = this.tablerow({ text: headerCells });

        let bodyRows = "";
        for (let i = 0; i < token.rows.length; i += 1) {
          const row = token.rows[i];
          let rowCells = "";
          for (let j = 0; j < row.length; j += 1) {
            rowCells += this.tablecell(row[j]);
          }
          bodyRows += this.tablerow({ text: rowCells });
        }
        const bodySection = bodyRows ? `<tbody>\n${bodyRows}</tbody>\n` : "";
        const label = escapeHtml(buildTableLabel(lastHeadingText));

        return (
          `<div class="${TABLE_SCROLL_REGION_CLASS_NAME}" tabindex="0" role="region" aria-label="${label}">\n` +
          `<table>\n` +
          `<caption class="sr-only">${label}</caption>\n` +
          `<thead>\n${headerRow}</thead>\n` +
          `${bodySection}` +
          `</table>\n` +
          `</div>\n`
        );
      },
      code({ text, lang, escaped }) {
        const langMatch = (lang || "").trim().match(/^\S+/)?.[0] ?? "";
        const codeText = text ? `${text.replace(/\n$/, "")}\n` : "";
        const renderedCode = escaped ? codeText : escapeHtml(codeText);
        const label = escapeHtml(langMatch ? `${langMatch} code block` : "Code block");
        const langClass = langMatch ? ` class="language-${escapeHtml(langMatch)}"` : "";

        return `<pre tabindex="0" role="region" aria-label="${label}"><code${langClass}>${renderedCode}</code></pre>\n`;
      },
      link({ href, text, title, tokens }) {
        const safeHref = resolveLinkHref(href, repositoryUrl, gitRef);
        const titleAttr = title ? ` title="${escapeHtml(title)}"` : "";
        const labelHtml =
          Array.isArray(tokens) && tokens.length > 0
            ? this.parser.parseInline(tokens)
            : escapeHtml(text ?? "");
        if (safeHref.startsWith("#")) {
          const anchorHref = buildNamespacedAnchorHref(safeHref, idPrefix);
          return `<a href="${escapeHtml(anchorHref)}" class="${README_LINK_BASE_CLASS_NAME}"${titleAttr}>${labelHtml}</a>`;
        }
        return `<a href="${escapeHtml(safeHref)}" target="_blank" rel="noreferrer noopener" class="${README_EXTERNAL_LINK_CLASS_NAME}"${titleAttr}>${labelHtml}</a>`;
      },
      image({ href, text, title }) {
        if (!href) return text ? `<span>${escapeHtml(text)}</span>` : "";
        const resolvedSrc = resolveImageSrc(href, repositoryUrl, gitRef);
        if (resolvedSrc) {
          const titleAttr = title ? ` title="${escapeHtml(title)}"` : "";
          const altAttr = text ? ` alt="${escapeHtml(text)}"` : ' alt=""';
          return `<img src="${escapeHtml(resolvedSrc)}"${altAttr}${titleAttr} class="max-w-full h-auto rounded-lg my-4" />`;
        }
        return text
          ? `<span class="italic text-slate-500 text-sm">[Image: ${escapeHtml(text)}]</span>`
          : "";
      },
    },
  });

  return marked;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

const README_SANITIZE_OPTIONS: SanitizeHtmlOptions = {
  allowedTags: [
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "p",
    "blockquote",
    "pre",
    "code",
    "hr",
    "br",
    "ul",
    "ol",
    "li",
    "table",
    "caption",
    "div",
    "thead",
    "tbody",
    "tfoot",
    "tr",
    "th",
    "td",
    "strong",
    "b",
    "em",
    "i",
    "del",
    "s",
    "a",
    "img",
    "span",
  ],
  allowedAttributes: {
    h2: ["id"],
    h3: ["id"],
    h4: ["id"],
    h5: ["id"],
    h6: ["id"],
    a: ["href", "title", "target", "rel", "class"],
    img: ["src", "alt", "title", "class"],
    span: ["class"],
    div: [
      "class",
      { name: "tabindex", values: ["0"] },
      { name: "role", values: ["region"] },
      "aria-label",
    ],
    caption: ["class"],
    th: [
      { name: "scope", values: ["col", "row"] },
      { name: "align", values: ["left", "center", "right"] },
    ],
    td: [{ name: "align", values: ["left", "center", "right"] }],
    pre: [{ name: "tabindex", values: ["0"] }, { name: "role", values: ["region"] }, "aria-label"],
    code: ["class"],
  },
  allowedClasses: {
    a: [...README_LINK_BASE_CLASSES, ...README_EXTERNAL_LINK_EXTRA_CLASSES],
    span: ["italic", "text-slate-500", "text-sm", "sr-only"],
    caption: ["sr-only"],
    div: [...TABLE_SCROLL_REGION_CLASSES],
    code: [CODE_LANGUAGE_CLASS_PATTERN],
  },
  allowedSchemes: ["http", "https"],
  allowedSchemesByTag: {
    a: ["http", "https"],
    img: ["https"],
  },
  allowProtocolRelative: false,
  disallowedTagsMode: "discard",
  exclusiveFilter(frame) {
    if (frame.tag === "img") {
      const src = frame.attribs.src?.trim();
      if (!src || src.startsWith("//")) return true;
      try {
        const parsed = new URL(src);
        return !(parsed.protocol === "https:" && isAllowedImageHost(parsed.hostname));
      } catch {
        return true;
      }
    }
    return false;
  },
};

/**
 * Safely renders markdown into sanitized HTML string.
 */
export function renderSafeReadmeMarkdown(
  markdown: string,
  repositoryUrl?: string,
  options?: ReadmeRenderOptions,
): string {
  const cleaned = sanitizeMarkdownSource(markdown);
  if (!cleaned.trim()) return "";
  const parser = createSafeMarkedParser(repositoryUrl, options);
  const result = parser.parse(cleaned);
  if (typeof result !== "string") return "";
  return sanitizeHtml(result, README_SANITIZE_OPTIONS);
}

/**
 * Renders a localized map of raw Markdown documents into a localized map of
 * sanitized HTML strings on the server.
 */
export function renderLocalizedMarkdownMap(
  docs: Record<string, string> | null | undefined,
  repositoryUrl?: string,
  options?: ReadmeRenderOptions,
): Record<string, string> {
  const rendered: Record<string, string> = {};
  if (!docs || typeof docs !== "object") return rendered;
  for (const [locale, markdown] of Object.entries(docs)) {
    if (typeof markdown === "string" && markdown.trim().length > 0) {
      const html = renderSafeReadmeMarkdown(markdown, repositoryUrl, options);
      if (html) {
        rendered[locale] = html;
      }
    }
  }
  return rendered;
}

export { selectLocalizedReadme };
