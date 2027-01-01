#!/usr/bin/env node
/**
 * Dual-end Python AST scanner parity verification script.
 *
 * Validates `lib/submissions/python-ast-scan.mjs` against the shared regression
 * corpus (`tests/submissions/python-ast-parity-corpus.json`) covering Python 3.12
 * PEP 701 f-strings and `open` unpacking edge cases.
 *
 * Default (offline CI) mode:
 *   node scripts/check-python-ast-parity.mjs
 *   Verifies local JS `scanPythonSource` against every corpus expectation.
 *
 * Live dual-end comparison mode (when Turboism repo is available):
 *   node scripts/check-python-ast-parity.mjs --upstream /path/to/Turboism
 *   Executes both JS `scanPythonSource` and `Turboism`'s Python CLI
 *   `_scan_python_source_ast` on every corpus sample and fails on any mismatch.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { scanPythonSource } from "../lib/submissions/python-ast-scan.mjs";

export const CORPUS_RELATIVE_PATH = "tests/submissions/python-ast-parity-corpus.json";
export const UPSTREAM_AUDIT_RELATIVE_PATH = "scripts/python_sdk_template/_plugin_cli_ast_audit.py";

const PYTHON_PARITY_RUNNER = `
import json
import sys
from python_sdk_template._plugin_cli_ast_audit import _scan_python_source_ast

payload = json.loads(sys.stdin.read())
results = []
for case in payload["cases"]:
    findings, depth_err, syn_err, timeout_err = _scan_python_source_ast(
        case["source"],
        "main.py",
        frozenset(case.get("declaredPermissions", [])),
    )
    undeclared = sorted({
        f["category"]
        for f in findings
        if not f.get("declaredPermissionMatched", False)
    })
    results.append({
        "id": case["id"],
        "undeclaredCategories": undeclared,
        "findings": [
            {
                "category": f["category"],
                "symbol": f["symbol"],
                "declaredPermissionMatched": bool(f["declaredPermissionMatched"]),
            }
            for f in findings
        ],
        "depthError": depth_err,
        "syntaxError": syn_err,
        "timeoutError": timeout_err,
    })
sys.stdout.write(json.dumps({
    "pythonVersion": [sys.version_info.major, sys.version_info.minor],
    "results": results,
}))
`;

/**
 * Loads and validates the parity corpus JSON file.
 *
 * @param {string} corpusPath
 */
export function loadParityCorpus(corpusPath) {
  const parsed = JSON.parse(readFileSync(corpusPath, "utf8"));
  if (!parsed || !Array.isArray(parsed.cases) || parsed.cases.length === 0) {
    throw new Error(`Invalid or empty parity corpus at ${corpusPath}`);
  }
  return parsed;
}

/**
 * Runs the JS `scanPythonSource` against all cases in the parity corpus and
 * checks each case against its declared expectations.
 *
 * @param {{ cases: Array<Record<string, any>> }} corpus
 */
export function verifyJsCorpus(corpus) {
  const errors = [];
  const results = [];

  for (const tc of corpus.cases) {
    const res = scanPythonSource(tc.source, "main.py", tc.declaredPermissions ?? []);
    const undeclaredCategories = [
      ...new Set(res.findings.filter((f) => !f.declaredPermissionMatched).map((f) => f.category)),
    ].sort();

    results.push({
      id: tc.id,
      undeclaredCategories,
      findings: res.findings.map((f) => ({
        category: f.category,
        symbol: f.symbol,
        declaredPermissionMatched: f.declaredPermissionMatched,
      })),
    });

    const expectedUndeclared = [...(tc.expectedUndeclaredCategories ?? [])].sort();
    if (JSON.stringify(undeclaredCategories) !== JSON.stringify(expectedUndeclared)) {
      errors.push(
        `[JS] ${tc.id}: undeclaredCategories mismatch (expected ${JSON.stringify(expectedUndeclared)}, got ${JSON.stringify(undeclaredCategories)})`,
      );
    }

    for (const expected of tc.expectedFindings ?? []) {
      const matched = res.findings.some(
        (f) =>
          f.category === expected.category &&
          f.symbol === expected.symbol &&
          f.declaredPermissionMatched === expected.declaredPermissionMatched,
      );
      if (!matched) {
        errors.push(
          `[JS] ${tc.id}: missing expected finding ${JSON.stringify(expected)} in ${JSON.stringify(res.findings)}`,
        );
      }
    }

    if (
      Array.isArray(tc.expectedFindings) &&
      tc.expectedFindings.length === 0 &&
      res.findings.length > 0
    ) {
      errors.push(
        `[JS] ${tc.id}: expected 0 findings for benign sample, got ${JSON.stringify(res.findings)}`,
      );
    }
  }

  return { ok: errors.length === 0, errors, results };
}

function isPythonVersionAtLeast(actual, required) {
  if (!Array.isArray(actual) || actual.length < 2) return false;
  if (!Array.isArray(required) || required.length < 2) return true;
  if (actual[0] !== required[0]) return actual[0] > required[0];
  return actual[1] >= required[1];
}

/**
 * Runs the upstream Turboism Python CLI AST scanner on the same corpus via python3
 * and compares every case against the JS scanner results.
 *
 * @param {{ cases: Array<Record<string, any>> }} corpus
 * @param {Array<{ id: string, undeclaredCategories: string[], findings: Array<{ category: string, symbol: string, declaredPermissionMatched: boolean }> }>} jsResults
 * @param {string} upstreamRepoDir
 * @param {string} [pythonBin]
 */
export function verifyUpstreamPythonParity(
  corpus,
  jsResults,
  upstreamRepoDir,
  pythonBin = "python3",
) {
  const resolvedRepo = path.resolve(upstreamRepoDir);
  const auditPath = path.join(resolvedRepo, UPSTREAM_AUDIT_RELATIVE_PATH);
  if (!existsSync(auditPath)) {
    throw new Error(`Upstream Turboism AST audit script not found at ${auditPath}`);
  }

  const scriptsDir = path.join(resolvedRepo, "scripts");
  const existingPythonPath = process.env.PYTHONPATH || "";
  const pythonPath = existingPythonPath
    ? `${scriptsDir}${path.delimiter}${existingPythonPath}`
    : scriptsDir;

  const stdout = execFileSync(pythonBin, ["-c", PYTHON_PARITY_RUNNER], {
    input: JSON.stringify({ cases: corpus.cases }),
    encoding: "utf8",
    env: {
      ...process.env,
      PYTHONPATH: pythonPath,
    },
  });

  const parsed = JSON.parse(stdout);
  const pythonVersion = Array.isArray(parsed.pythonVersion) ? parsed.pythonVersion : null;
  const caseById = new Map(corpus.cases.map((tc) => [tc.id, tc]));
  const pyById = new Map(parsed.results.map((item) => [item.id, item]));
  const errors = [];

  for (const jsRes of jsResults) {
    const tc = caseById.get(jsRes.id);
    const pyRes = pyById.get(jsRes.id);
    if (!pyRes) {
      errors.push(`[Parity] ${jsRes.id}: missing Python CLI result`);
      continue;
    }

    const requiresNewerPython =
      Array.isArray(tc?.minPythonVersion) &&
      !isPythonVersionAtLeast(pythonVersion, tc.minPythonVersion);

    if (requiresNewerPython) {
      // On Python versions below the case's minimum grammar version (e.g. Python < 3.14 for
      // PEP 750 t-strings), verify the Python CLI fails closed with ast-parse-error while the
      // JS scanner detects undeclared high-risk capabilities on malicious samples.
      const hasFailClosedParseError =
        Boolean(pyRes.syntaxError) &&
        pyRes.findings.some(
          (f) =>
            typeof f.symbol === "string" &&
            f.symbol.startsWith("ast-parse-error") &&
            f.declaredPermissionMatched === false,
        ) &&
        pyRes.undeclaredCategories.length > 0;
      if (!hasFailClosedParseError) {
        errors.push(
          `[Parity] ${jsRes.id}: expected Python CLI fail-closed ast-parse-error on Python ${JSON.stringify(pythonVersion)} < ${JSON.stringify(tc.minPythonVersion)}, got syntaxError=${JSON.stringify(pyRes.syntaxError)} findings=${JSON.stringify(pyRes.findings)}`,
        );
      }
      const expectsUndeclared = (tc?.expectedUndeclaredCategories ?? []).length > 0;
      if (expectsUndeclared && jsRes.undeclaredCategories.length === 0) {
        errors.push(
          `[Parity] ${jsRes.id}: JS scanner failed to flag undeclared capabilities for minPythonVersion ${JSON.stringify(tc.minPythonVersion)} sample`,
        );
      }
      continue;
    }

    if (pyRes.syntaxError) {
      errors.push(`[Python] ${jsRes.id}: unexpected syntaxError: ${pyRes.syntaxError}`);
    }
    if (JSON.stringify(jsRes.undeclaredCategories) !== JSON.stringify(pyRes.undeclaredCategories)) {
      errors.push(
        `[Parity] ${jsRes.id}: undeclaredCategories drift (JS=${JSON.stringify(jsRes.undeclaredCategories)}, Python=${JSON.stringify(pyRes.undeclaredCategories)})`,
      );
    }

    const jsKeys = [
      ...new Set(
        jsRes.findings.map((f) => `${f.category}|${f.symbol}|${f.declaredPermissionMatched}`),
      ),
    ].sort();
    const pyKeys = [
      ...new Set(
        pyRes.findings.map((f) => `${f.category}|${f.symbol}|${f.declaredPermissionMatched}`),
      ),
    ].sort();
    if (JSON.stringify(jsKeys) !== JSON.stringify(pyKeys)) {
      errors.push(
        `[Parity] ${jsRes.id}: findings drift (JS=${JSON.stringify(jsKeys)}, Python=${JSON.stringify(pyKeys)})`,
      );
    }
  }

  return { ok: errors.length === 0, errors, pyResults: parsed.results, pythonVersion };
}

function parseCliArgs(argv) {
  const opts = {
    upstreamPath: null,
    corpusPath: null,
    pythonBin: "python3",
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--upstream" && argv[i + 1]) {
      opts.upstreamPath = argv[++i];
    } else if (arg === "--corpus" && argv[i + 1]) {
      opts.corpusPath = argv[++i];
    } else if (arg === "--python" && argv[i + 1]) {
      opts.pythonBin = argv[++i];
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        [
          "Usage: node scripts/check-python-ast-parity.mjs [options]",
          "",
          "Options:",
          "  --upstream <path>   Path to Turboism repository for live JS vs Python CLI parity",
          "  --corpus <path>     Override parity corpus JSON path",
          "  --python <bin>      Python 3.12+ executable (default: python3)",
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
  const corpusPath = path.resolve(opts.corpusPath || path.join(repoRoot, CORPUS_RELATIVE_PATH));
  const corpus = loadParityCorpus(corpusPath);

  const jsCheck = verifyJsCorpus(corpus);
  if (!jsCheck.ok) {
    console.error("JS Python AST parity corpus check failed:");
    for (const err of jsCheck.errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  if (opts.upstreamPath) {
    const parityCheck = verifyUpstreamPythonParity(
      corpus,
      jsCheck.results,
      opts.upstreamPath,
      opts.pythonBin,
    );
    if (!parityCheck.ok) {
      console.error("Dual-end JS vs Turboism Python CLI parity check failed:");
      for (const err of parityCheck.errors) {
        console.error(`  - ${err}`);
      }
      process.exit(1);
    }
    console.log(
      `OK: ${corpus.cases.length} Python AST parity corpus cases matched between JS scanner and ${path.resolve(opts.upstreamPath)}.`,
    );
    return;
  }

  console.log(
    `OK: ${corpus.cases.length} Python AST parity corpus cases validated against JS scanner.`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    main();
  } catch (error) {
    console.error(
      `check-python-ast-parity failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  }
}
