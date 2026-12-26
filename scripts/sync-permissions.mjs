#!/usr/bin/env node
/**
 * Canonical SDK permission vocabulary sync and drift-check script.
 *
 * Default (offline CI) mode:
 *   node scripts/sync-permissions.mjs
 *   Verifies that `lib/permissions/permission-ids.txt`, `PERMISSION_TAXONOMY` in
 *   `lib/permissions/taxonomy.mjs`, and all four locale `permissionTitles` maps
 *   (ko, en, zh, ja) in `components/language-provider.tsx` are 100% aligned.
 *
 * Upstream comparison / sync mode:
 *   node scripts/sync-permissions.mjs --upstream /path/to/Turboism
 *   node scripts/sync-permissions.mjs --upstream /path/to/permission-ids.txt
 *   node scripts/sync-permissions.mjs --upstream-ref main --upstream-repo ../Turboism
 *   node scripts/sync-permissions.mjs --write --upstream ../Turboism
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { CANONICAL_PERMISSION_IDS } from "../lib/permissions/taxonomy.mjs";

export const UPSTREAM_RELATIVE_PATH =
  "sdk/src/main/resources/dev/turboism/sdk/permission/permission-ids.txt";
export const REQUIRED_LOCALES = Object.freeze(["ko", "en", "zh", "ja"]);

const RE_PERMISSION_ID = /^[a-z0-9]+(?:[.-][a-z0-9]+)+$/;

/**
 * Parses a line-based `permission-ids.txt` file (ignoring blank lines and `#` comments).
 * Fails closed on empty files, invalid IDs, or duplicate IDs.
 *
 * @param {string} text
 * @param {string} [sourceLabel]
 * @returns {string[]}
 */
export function parsePermissionIdsText(text, sourceLabel = "permission-ids.txt") {
  if (typeof text !== "string") {
    throw new Error(`${sourceLabel}: expected string content`);
  }
  const ids = [];
  const seen = new Set();
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (line.length === 0 || line.startsWith("#")) continue;
    if (!RE_PERMISSION_ID.test(line)) {
      throw new Error(`${sourceLabel}:${i + 1}: invalid permission id "${line}"`);
    }
    if (seen.has(line)) {
      throw new Error(`${sourceLabel}:${i + 1}: duplicate permission id "${line}"`);
    }
    seen.add(line);
    ids.push(line);
  }
  if (ids.length === 0) {
    throw new Error(`${sourceLabel}: vocabulary contains no permission IDs`);
  }
  return ids;
}

/**
 * Renders the canonical snapshot file content with header comments and declaration order.
 *
 * @param {readonly string[]} ids
 * @returns {string}
 */
export function renderSnapshotText(ids) {
  return [
    "# Canonical permission id vocabulary.",
    "#",
    "# One id per line, in declaration order. Synchronized from",
    `# Turboism/${UPSTREAM_RELATIVE_PATH}`,
    "# via `npm run sync:permissions -- --upstream <path>`.",
    "# Lines starting with '#' and blank lines are ignored.",
    ...ids,
    "",
  ].join("\n");
}

/**
 * Extracts per-locale `permissionTitles` maps from `components/language-provider.tsx`.
 *
 * @param {string} sourceText
 * @returns {Record<string, Map<string, string>>}
 */
export function extractLocalePermissionTitles(sourceText) {
  const result = {};
  for (const locale of REQUIRED_LOCALES) {
    const localeHeaderRe = new RegExp(`^  ${locale}:\\s*\\{`, "m");
    const localeMatch = localeHeaderRe.exec(sourceText);
    if (!localeMatch) {
      throw new Error(`language-provider.tsx: could not locate locale block "${locale}"`);
    }
    const afterLocale = sourceText.slice(localeMatch.index);
    const titlesMatch = /permissionTitles:\s*\{([\s\S]*?)\n    \},/.exec(afterLocale);
    if (!titlesMatch) {
      throw new Error(
        `language-provider.tsx: could not locate permissionTitles block for locale "${locale}"`,
      );
    }
    const body = titlesMatch[1];
    const entries = new Map();
    const entryRe = /"([^"]+)":\s*"([^"]*)"/g;
    let match;
    while ((match = entryRe.exec(body)) !== null) {
      const [, id, title] = match;
      if (entries.has(id)) {
        throw new Error(
          `language-provider.tsx: duplicate permissionTitles entry "${id}" in locale "${locale}"`,
        );
      }
      entries.set(id, title.trim());
    }
    result[locale] = entries;
  }
  return result;
}

/**
 * Computes missing and extra IDs comparing `actualIds` against `expectedIds`.
 *
 * @param {readonly string[]} expectedIds
 * @param {readonly string[]} actualIds
 * @returns {{ missing: string[], extra: string[] }}
 */
export function diffIdSets(expectedIds, actualIds) {
  const expectedSet = new Set(expectedIds);
  const actualSet = new Set(actualIds);
  const missing = expectedIds.filter((id) => !actualSet.has(id));
  const extra = actualIds.filter((id) => !expectedSet.has(id));
  return { missing, extra };
}

/**
 * Verifies exact alignment across snapshot, taxonomy, four-language titles, and optional upstream.
 *
 * @param {{
 *   snapshotIds: readonly string[],
 *   taxonomyIds: readonly string[],
 *   localeTitlesByLocale: Record<string, Map<string, string>>,
 *   upstreamIds?: readonly string[] | null,
 * }} params
 * @returns {{ ok: boolean, errors: string[] }}
 */
export function verifyPermissionContract({
  snapshotIds,
  taxonomyIds,
  localeTitlesByLocale,
  upstreamIds = null,
}) {
  const errors = [];

  if (upstreamIds) {
    const upstreamDiff = diffIdSets(upstreamIds, snapshotIds);
    if (upstreamDiff.missing.length > 0) {
      errors.push(
        `Local snapshot is missing ${upstreamDiff.missing.length} upstream SDK permission(s): ${upstreamDiff.missing.join(", ")}`,
      );
    }
    if (upstreamDiff.extra.length > 0) {
      errors.push(
        `Local snapshot has ${upstreamDiff.extra.length} extra permission(s) not in upstream SDK: ${upstreamDiff.extra.join(", ")}`,
      );
    }
  }

  const taxonomyDiff = diffIdSets(snapshotIds, taxonomyIds);
  if (taxonomyDiff.missing.length > 0) {
    errors.push(
      `PERMISSION_TAXONOMY (lib/permissions/taxonomy.mjs) is missing ${taxonomyDiff.missing.length} canonical permission(s): ${taxonomyDiff.missing.join(", ")}`,
    );
  }
  if (taxonomyDiff.extra.length > 0) {
    errors.push(
      `PERMISSION_TAXONOMY (lib/permissions/taxonomy.mjs) has ${taxonomyDiff.extra.length} extra non-canonical permission(s): ${taxonomyDiff.extra.join(", ")}`,
    );
  }

  for (const locale of REQUIRED_LOCALES) {
    const titleMap = localeTitlesByLocale[locale];
    if (!titleMap) {
      errors.push(`Missing permissionTitles map for locale "${locale}"`);
      continue;
    }
    const localeIds = [...titleMap.keys()];
    const localeDiff = diffIdSets(snapshotIds, localeIds);
    if (localeDiff.missing.length > 0) {
      errors.push(
        `components/language-provider.tsx [${locale}].permissionTitles is missing ${localeDiff.missing.length} canonical permission(s): ${localeDiff.missing.join(", ")}`,
      );
    }
    if (localeDiff.extra.length > 0) {
      errors.push(
        `components/language-provider.tsx [${locale}].permissionTitles has ${localeDiff.extra.length} extra non-canonical permission(s): ${localeDiff.extra.join(", ")}`,
      );
    }
    const emptyTitles = snapshotIds.filter((id) => titleMap.has(id) && titleMap.get(id) === "");
    if (emptyTitles.length > 0) {
      errors.push(
        `components/language-provider.tsx [${locale}].permissionTitles has empty title(s) for: ${emptyTitles.join(", ")}`,
      );
    }
  }

  return { ok: errors.length === 0, errors };
}

function readUpstreamText({ upstreamPath, upstreamRef, upstreamRepo }) {
  if (upstreamRef) {
    const repoDir = path.resolve(upstreamRepo || "../Turboism");
    return {
      label: `${repoDir}@${upstreamRef}:${UPSTREAM_RELATIVE_PATH}`,
      text: execFileSync(
        "git",
        ["-C", repoDir, "show", `${upstreamRef}:${UPSTREAM_RELATIVE_PATH}`],
        {
          encoding: "utf8",
        },
      ),
    };
  }
  if (!upstreamPath) return null;
  const resolved = path.resolve(upstreamPath);
  if (!existsSync(resolved)) {
    throw new Error(`Upstream path does not exist: ${resolved}`);
  }
  const filePath = statSync(resolved).isDirectory()
    ? path.join(resolved, UPSTREAM_RELATIVE_PATH)
    : resolved;
  if (!existsSync(filePath)) {
    throw new Error(`Upstream permission-ids.txt not found at: ${filePath}`);
  }
  return {
    label: filePath,
    text: readFileSync(filePath, "utf8"),
  };
}

function parseCliArgs(argv) {
  const opts = {
    write: false,
    upstreamPath: null,
    upstreamRef: null,
    upstreamRepo: null,
    snapshotPath: null,
    languageProviderPath: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--check") {
      opts.write = false;
    } else if (arg === "--write") {
      opts.write = true;
    } else if (arg === "--upstream" && argv[i + 1]) {
      opts.upstreamPath = argv[++i];
    } else if (arg === "--upstream-ref" && argv[i + 1]) {
      opts.upstreamRef = argv[++i];
    } else if (arg === "--upstream-repo" && argv[i + 1]) {
      opts.upstreamRepo = argv[++i];
    } else if (arg === "--snapshot" && argv[i + 1]) {
      opts.snapshotPath = argv[++i];
    } else if (arg === "--language-provider" && argv[i + 1]) {
      opts.languageProviderPath = argv[++i];
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        [
          "Usage: node scripts/sync-permissions.mjs [options]",
          "",
          "Options:",
          "  --check                       Verify snapshot, taxonomy, and 4 locales match (default)",
          "  --write                       Update local snapshot from upstream, then run checks",
          "  --upstream <path>             Path to Turboism repo or permission-ids.txt",
          "  --upstream-ref <git-ref>      Git ref in upstream Turboism repo",
          "  --upstream-repo <path>        Upstream Turboism repo directory (default: ../Turboism)",
          "  --snapshot <path>             Override local permission-ids.txt snapshot path",
          "  --language-provider <path>    Override components/language-provider.tsx path",
        ].join("\n"),
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown or incomplete argument: ${arg}`);
    }
  }
  return opts;
}

function main() {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(scriptDir, "..");
  const opts = parseCliArgs(process.argv.slice(2));
  const snapshotPath = path.resolve(
    opts.snapshotPath || path.join(repoRoot, "lib/permissions/permission-ids.txt"),
  );
  const languageProviderPath = path.resolve(
    opts.languageProviderPath || path.join(repoRoot, "components/language-provider.tsx"),
  );

  let upstreamIds = null;
  const upstream = readUpstreamText(opts);
  if (upstream) {
    upstreamIds = parsePermissionIdsText(upstream.text, upstream.label);
  }

  if (opts.write) {
    if (!upstreamIds) {
      throw new Error("--write requires --upstream <path> or --upstream-ref <git-ref>");
    }
    writeFileSync(snapshotPath, renderSnapshotText(upstreamIds), "utf8");
    console.log(`Updated ${snapshotPath} with ${upstreamIds.length} canonical permission IDs.`);
  }

  const snapshotIds = parsePermissionIdsText(readFileSync(snapshotPath, "utf8"), snapshotPath);
  const localeTitlesByLocale = extractLocalePermissionTitles(
    readFileSync(languageProviderPath, "utf8"),
  );

  const report = verifyPermissionContract({
    snapshotIds,
    taxonomyIds: CANONICAL_PERMISSION_IDS,
    localeTitlesByLocale,
    upstreamIds,
  });

  if (!report.ok) {
    console.error("Permission contract drift detected:");
    for (const error of report.errors) {
      console.error(`  - ${error}`);
    }
    process.exit(1);
  }

  const scope = upstreamIds
    ? "upstream SDK, snapshot, taxonomy, and 4 locales"
    : "snapshot, taxonomy, and 4 locales";
  console.log(`OK: ${snapshotIds.length} canonical permissions verified across ${scope}.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    main();
  } catch (error) {
    console.error(
      `sync-permissions failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  }
}
