/**
 * Zero-dependency shared CLI infrastructure for upstream sync scripts.
 *
 * Uses only Node built-in modules so CI workflows can run sync scripts directly
 * under Node 22 without `npm ci`.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

/**
 * Writes UTF-8 text to `filePath`, creating parent directories as needed.
 *
 * @param {string} filePath
 * @param {string} content
 */
export function writeTextEnsuringDir(filePath, content) {
  const resolved = path.resolve(filePath);
  mkdirSync(path.dirname(resolved), { recursive: true });
  writeFileSync(resolved, content, "utf8");
}

/**
 * Reads an upstream file from either a local path/directory or a Git ref via `git show`.
 *
 * @param {{
 *   upstreamPath?: string | null,
 *   upstreamRef?: string | null,
 *   upstreamRepo?: string | null,
 *   upstreamRelativePath: string,
 *   missingFileLabel?: string,
 * }} params
 * @returns {{ label: string, text: string } | null}
 */
export function readUpstreamText({
  upstreamPath,
  upstreamRef,
  upstreamRepo,
  upstreamRelativePath,
  missingFileLabel = path.basename(upstreamRelativePath),
}) {
  if (upstreamRef) {
    const repoDir = path.resolve(upstreamRepo || "../Turboism");
    return {
      label: `${repoDir}@${upstreamRef}:${upstreamRelativePath}`,
      text: execFileSync("git", ["-C", repoDir, "show", `${upstreamRef}:${upstreamRelativePath}`], {
        encoding: "utf8",
      }),
    };
  }
  if (!upstreamPath) return null;
  const resolved = path.resolve(upstreamPath);
  if (!existsSync(resolved)) {
    throw new Error(`Upstream path does not exist: ${resolved}`);
  }
  const filePath = statSync(resolved).isDirectory()
    ? path.join(resolved, upstreamRelativePath)
    : resolved;
  if (!existsSync(filePath)) {
    throw new Error(`Upstream ${missingFileLabel} not found at: ${filePath}`);
  }
  return {
    label: filePath,
    text: readFileSync(filePath, "utf8"),
  };
}

/**
 * Parses shared upstream-sync CLI flags along with optional script-specific value flags.
 *
 * @param {readonly string[]} argv
 * @param {{
 *   extraValueFlags?: Record<string, string>,
 *   helpLines?: readonly string[],
 *   onHelp?: ((helpText: string) => void) | null,
 * }} [config]
 * @returns {Record<string, boolean | string | null>}
 */
export function parseSyncCliArgs(
  argv,
  { extraValueFlags = {}, helpLines = [], onHelp = null } = {},
) {
  const opts = {
    write: false,
    upstreamPath: null,
    upstreamRef: null,
    upstreamRepo: null,
    summaryJsonPath: null,
    summaryMdPath: null,
  };
  for (const key of Object.values(extraValueFlags)) {
    opts[key] = null;
  }

  const valueFlags = {
    "--upstream": "upstreamPath",
    "--upstream-ref": "upstreamRef",
    "--upstream-repo": "upstreamRepo",
    "--summary-json": "summaryJsonPath",
    "--summary-md": "summaryMdPath",
    ...extraValueFlags,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--check") {
      opts.write = false;
    } else if (arg === "--write") {
      opts.write = true;
    } else if (Object.prototype.hasOwnProperty.call(valueFlags, arg) && argv[i + 1]) {
      opts[valueFlags[arg]] = argv[++i];
    } else if (arg === "--help" || arg === "-h") {
      const helpText = helpLines.join("\n");
      if (typeof onHelp === "function") {
        onHelp(helpText);
        return opts;
      }
      console.log(helpText);
      process.exit(0);
    } else {
      throw new Error(`Unknown or incomplete argument: ${arg}`);
    }
  }
  return opts;
}

/**
 * Runs `main` only when the calling module is executed directly as the CLI entrypoint.
 *
 * @param {{
 *   metaUrl: string,
 *   scriptName: string,
 *   main: () => void,
 *   argv1?: string,
 * }} params
 * @returns {boolean}
 */
export function runSyncCliIfMain({ metaUrl, scriptName, main, argv1 = process.argv[1] }) {
  if (!argv1 || metaUrl !== pathToFileURL(path.resolve(argv1)).href) {
    return false;
  }
  try {
    main();
  } catch (error) {
    console.error(
      `${scriptName} failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  }
  return true;
}
