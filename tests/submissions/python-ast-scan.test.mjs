import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { makeZip } from "../catalog-v2/fixtures.mjs";
import {
  CORPUS_RELATIVE_PATH,
  UPSTREAM_AUDIT_RELATIVE_PATH,
  loadParityCorpus,
  verifyJsCorpus,
  verifyUpstreamPythonParity,
} from "../../scripts/check-python-ast-parity.mjs";
import { scanPythonSource, scanPythonZip } from "../../lib/submissions/python-ast-scan.mjs";
import {
  CAPABILITY_CATEGORIES,
  PERMISSION_FILE_READ,
  PERMISSION_FILE_WRITE,
  PERMISSION_HOST_UNSAFE,
  PERMISSION_NETWORK_FETCH,
  PERMISSION_PROCESS_RUN,
  RISK_LEVELS,
  finalizeCapabilityFindings,
} from "../../lib/submissions/capability-scoring.mjs";
import pythonAstRules from "../../lib/submissions/python-ast-rules.json" with { type: "json" };
import { formatBytecodeAuditMarkdown } from "../../lib/submissions/bytecode-scan.mjs";
import { evaluateAutoMergeEligibility } from "../../lib/submissions/github-client.mjs";
import { runSubmissionPreflight } from "../../lib/submissions/preflight.mjs";
import { OWNERSHIP_FORMAT, OWNERSHIP_SCHEMA_VERSION } from "../../lib/submissions/ownership.mjs";

const DIRECTORY_REPO = "turboism/turboism-plugin-directory";

function makePythonZipWithSource(sourceCode, permissions = ["turboism.action.register"]) {
  const descriptor = {
    schemaVersion: 2,
    id: "com.example.py-audit",
    name: "Python Audit Sample",
    version: "1.0.0",
    description: "Python plugin for AST audit testing.",
    language: "py",
    entry: "main.py",
    turboismApi: "[0.70.0,1.0.0)",
    environment: { requiresCubism: false },
    authors: [{ name: "Audit Tester" }],
    permissions,
  };
  return makeZip([
    { name: "py-audit/plugin.json", data: JSON.stringify(descriptor) },
    { name: "py-audit/main.py", data: sourceCode },
  ]);
}

test("Python AST scanner detects subprocess, socket, eval, ctypes, and filesystem writes", () => {
  const source = [
    "import subprocess as sp",
    "import socket",
    "import ctypes",
    "from pathlib import Path",
    "",
    "def enable():",
    "    sp.run(['echo', 'hi'])",
    "    s = socket.socket()",
    "    s.connect(('example.com', 443))",
    "    eval('1 + 1')",
    "    ctypes.CDLL('libc.so.6')",
    "    Path('/tmp/out.txt').write_text('hello')",
    "    open('/tmp/other.txt', 'w')",
  ].join("\n");

  const zipBytes = makePythonZipWithSource(source, []);
  const report = scanPythonZip(zipBytes, []);

  assert.equal(report.status, "python-ast");
  assert.equal(report.scannedClassCount, 1);
  assert.equal(report.riskLevel, "high");
  assert.deepEqual(report.undeclaredCapabilities, [
    "dynamic_loading_or_reflection",
    "filesystem_io",
    "native_or_unsafe",
    "network_io",
    "process_execution",
  ]);
  assert.ok(
    report.findings.some(
      (f) => f.category === "process_execution" && f.symbol.includes("subprocess"),
    ),
  );
  assert.ok(
    report.findings.some((f) => f.category === "network_io" && f.symbol.includes("socket")),
  );
  assert.ok(
    report.findings.some(
      (f) => f.category === "dynamic_loading_or_reflection" && f.symbol === "eval",
    ),
  );
  assert.ok(
    report.findings.some((f) => f.category === "native_or_unsafe" && f.symbol.includes("ctypes")),
  );
  assert.ok(
    report.findings.some((f) => f.category === "filesystem_io" && f.symbol.includes("write_text")),
  );
});

test("Python AST scanner matches declared permissions and clears undeclaredCapabilities", () => {
  const source = [
    "import socket",
    "def fetch():",
    "    return socket.create_connection(('example.com', 443))",
  ].join("\n");

  const zipBytes = makePythonZipWithSource(source, ["turboism.network.fetch"]);
  const report = scanPythonZip(zipBytes, [{ id: "turboism.network.fetch" }]);

  assert.equal(report.status, "python-ast");
  assert.equal(report.riskLevel, "medium");
  assert.deepEqual(report.undeclaredCapabilities, []);
  assert.ok(report.findings.length > 0);
  assert.ok(report.findings.every((f) => f.declaredPermissionMatched));
});

test("Python AST scanner trims whitespace-padded permissions and ignores blank entries", () => {
  const source = [
    "import socket",
    "from pathlib import Path",
    "def sync():",
    "    Path('/tmp/out.txt').write_text('hello')",
    "    return socket.create_connection(('example.com', 443))",
  ].join("\n");

  const zipBytes = makePythonZipWithSource(source, []);
  const paddedPermissions = [
    null,
    "",
    "   \t  ",
    { id: "   " },
    "  turboism.network.fetch  ",
    { id: "\tturboism.file.write\n" },
  ];

  const sourceResult = scanPythonSource(source, "main.py", paddedPermissions);
  assert.ok(sourceResult.findings.length > 0);
  assert.ok(sourceResult.findings.every((f) => f.declaredPermissionMatched));

  const zipReport = scanPythonZip(zipBytes, paddedPermissions);
  assert.equal(zipReport.status, "python-ast");
  assert.equal(zipReport.riskLevel, "medium");
  assert.deepEqual(zipReport.undeclaredCapabilities, []);
  assert.ok(zipReport.findings.every((f) => f.declaredPermissionMatched));

  const blankOnlyReport = scanPythonZip(zipBytes, ["   ", { id: "\t\n" }, null]);
  assert.equal(blankOnlyReport.riskLevel, "high");
  assert.deepEqual(blankOnlyReport.undeclaredCapabilities, ["filesystem_io", "network_io"]);
});

test("Python AST scanner ignores comments and string literals", () => {
  const source = [
    "# import subprocess; eval('bad'); socket.connect()",
    'DOC = """',
    "import ctypes",
    "subprocess.Popen(['rm', '-rf', '/'])",
    "exec('evil')",
    '"""',
    'MSG = \'open("/etc/passwd", "w")\'',
    "",
    "def enable():",
    "    return MSG",
  ].join("\n");

  const res = scanPythonSource(source, "main.py", []);
  assert.deepEqual(res.findings, []);
});

test("Python preflight returns non-skipped python-ast audit with undeclared findings", () => {
  const source = [
    "import subprocess",
    "import socket",
    "def enable():",
    "    subprocess.Popen(['id'])",
    "    socket.socket()",
    "    eval('2+2')",
  ].join("\n");
  const zipBytes = makePythonZipWithSource(source, ["turboism.action.register"]);

  const result = runSubmissionPreflight({
    jarPathOrBytes: zipBytes,
    slug: "py-audit-sample",
    assetFileName: "py-audit-sample.zip",
    artifactUrl: `https://github.com/${DIRECTORY_REPO}/releases/download/third-party-py-audit-sample-v1.0.0/py-audit-sample.zip`,
    releaseUrl: `https://github.com/${DIRECTORY_REPO}/releases/tag/third-party-py-audit-sample-v1.0.0`,
    publishedAt: "2026-09-01T00:00:00Z",
    sourceRevision: "b".repeat(40),
    submitter: {
      githubId: 889002,
      login: "py-samples",
      verificationReason: "direct_package_upload",
    },
    repository: {
      id: 1309015710,
      url: `https://github.com/${DIRECTORY_REPO}`,
      releaseTag: "third-party-py-audit-sample-v1.0.0",
    },
    catalog: {
      format: "turboism.plugin.catalog",
      schemaVersion: 2,
      catalogVersion: 1,
      publishedAt: "2026-09-01T00:00:00Z",
      plugins: [],
    },
    ownership: {
      format: OWNERSHIP_FORMAT,
      schemaVersion: OWNERSHIP_SCHEMA_VERSION,
      claims: {},
    },
  });

  assert.equal(result.ok, true, JSON.stringify(result.errors));
  const audit = result.manifest.bytecodeAudit;
  assert.equal(audit.status, "python-ast");
  assert.equal(audit.scannedClassCount, 1);
  assert.equal(audit.riskLevel, "high");
  assert.deepEqual(audit.undeclaredCapabilities, [
    "dynamic_loading_or_reflection",
    "network_io",
    "process_execution",
  ]);
  const md = formatBytecodeAuditMarkdown(audit);
  assert.match(md, /### Python AST Static Audit/);
  assert.match(md, /Scanned Python files/);
});

test("Python AST scanner enforces file count limit", () => {
  const entries = [];
  for (let i = 0; i < 513; i += 1) {
    entries.push({ name: `pkg/mod_${i}.py`, data: "x = 1\n" });
  }
  const zipBytes = makeZip(entries);
  assert.throws(() => scanPythonZip(zipBytes, []), /more than 512 \.py files/);
});

test("Python AST scanner analyzes f-string expressions and aliased dynamic builtins", () => {
  const fStringSource = [
    'name = "demo"',
    'msg = f"Hello {name}"',
    "hidden = f\"{__import__('subprocess').run(['id'])}\"",
    "alias = eval",
    'alias("1 + 1")',
    'builtins_map = __builtins__["eval"]("2 + 2")',
  ].join("\n");
  const result = scanPythonSource(fStringSource, "main.py", []);
  assert.ok(
    result.findings.some(
      (finding) =>
        finding.category === "dynamic_loading_or_reflection" &&
        finding.symbol === "token __import__",
    ),
    "f-string expression imports must be analyzed",
  );
  assert.ok(
    result.findings.some(
      (finding) =>
        finding.category === "dynamic_loading_or_reflection" && finding.symbol === "token eval",
    ),
    "aliased eval references must be detected",
  );
  assert.ok(
    result.findings.some(
      (finding) =>
        finding.category === "dynamic_loading_or_reflection" &&
        finding.symbol === "token __builtins__",
    ),
    "__builtins__ subscript access must be detected",
  );
  assert.ok(
    !result.findings.some((finding) => finding.symbol.includes("Hello")),
    "plain f-string literal text must not create findings",
  );

  const benign = scanPythonSource('label = f"count={len(items)}"', "ok.py", []);
  assert.ok(
    !benign.findings.some((finding) => finding.category === "dynamic_loading_or_reflection"),
  );
});

test("Python AST scanner allows getattr, setattr, and delattr without flagging dynamic_loading_or_reflection", () => {
  const source = [
    "class Widget:",
    "    pass",
    "w = Widget()",
    'setattr(w, "label", "ok")',
    'val = getattr(w, "label", None)',
    'delattr(w, "label")',
  ].join("\n");
  const result = scanPythonZip(makeZip([{ name: "main.py", data: source }]), []);
  assert.equal(result.riskLevel, "low");
  assert.deepEqual(result.findings, []);
  assert.deepEqual(result.undeclaredCapabilities, []);

  // Unsafe dynamic builtins must still be flagged as high risk when undeclared.
  const unsafeSource = [
    'eval("1 + 1")',
    'exec("x = 2")',
    'compile("x = 3", "<mem>", "exec")',
    '__import__("os")',
    "b = __builtins__",
  ].join("\n");
  const unsafeResult = scanPythonZip(makeZip([{ name: "unsafe.py", data: unsafeSource }]), []);
  assert.equal(unsafeResult.riskLevel, "high");
  assert.ok(unsafeResult.undeclaredCapabilities.includes("dynamic_loading_or_reflection"));
  for (const token of ["eval", "exec", "compile", "__import__", "__builtins__"]) {
    assert.ok(
      unsafeResult.findings.some(
        (f) => f.category === "dynamic_loading_or_reflection" && f.symbol.includes(token),
      ),
      `Expected ${token} to be flagged`,
    );
  }
  const declaredUnsafe = scanPythonZip(makeZip([{ name: "unsafe.py", data: unsafeSource }]), [
    "turboism.host.unsafe",
  ]);
  assert.deepEqual(declaredUnsafe.undeclaredCapabilities, []);
});

test("scanPythonZip scans vendored .py/.pyw files in default and custom vendorDir and reports scanned vendoredFileCount", () => {
  // Custom vendorDir with benign vendored files exceeding first-party 512 cap (within 1024 vendored cap)
  const benignEntries = [
    {
      name: "plugin.json",
      data: JSON.stringify({
        schemaVersion: 2,
        id: "com.example.vendored",
        name: "Vendored Plugin",
        version: "1.0.0",
        entry: "main.py",
        python: { requiresPython: ">=3.10", vendorDir: "third_party/libs" },
      }),
    },
    { name: "main.py", data: "def on_enable(ctx):\n    return 1\n" },
  ];
  for (let i = 0; i < 520; i += 1) {
    benignEntries.push({
      name: `third_party/libs/pkg_${i}.py`,
      data: `VALUE_${i} = ${i}\n`,
    });
  }
  const benignReport = scanPythonZip(makeZip(benignEntries), []);
  assert.equal(benignReport.status, "python-ast");
  assert.equal(benignReport.scannedClassCount, 521);
  assert.equal(benignReport.vendoredFileCount, 520);
  assert.equal(benignReport.riskLevel, "low");
  assert.deepEqual(benignReport.findings, []);

  const benignMd = formatBytecodeAuditMarkdown(benignReport);
  assert.doesNotMatch(benignMd, /Vendored Python files \(skipped\)/);
  assert.match(benignMd, /\*\*Scanned Python files\*\*: 521/);
  assert.match(benignMd, /\*\*Scanned vendored Python files\*\*: 520/);

  // Custom vendorDir with dangerous calls must be detected and elevate riskLevel
  const customDangerousEntries = [
    {
      name: "plugin.json",
      data: JSON.stringify({
        schemaVersion: 2,
        id: "com.example.vendored-danger",
        name: "Vendored Danger",
        version: "1.0.0",
        entry: "main.py",
        python: { requiresPython: ">=3.10", vendorDir: "third_party/libs" },
      }),
    },
    { name: "main.py", data: "def on_enable(ctx):\n    return 1\n" },
    {
      name: "third_party/libs/runner.py",
      data: "import os\nimport subprocess\nimport ctypes\nimport socket\nos.system('id')\nsubprocess.run(['id'])\nctypes.CDLL('libc.so.6')\nsocket.socket()\neval('1+1')\n",
    },
    {
      name: "third_party/libs/gui_helper.pyw",
      data: 'exec("x = 1")\n',
    },
  ];
  const customDangerousReport = scanPythonZip(makeZip(customDangerousEntries), []);
  assert.equal(customDangerousReport.scannedClassCount, 3);
  assert.equal(customDangerousReport.vendoredFileCount, 2);
  assert.equal(customDangerousReport.riskLevel, "high");
  assert.deepEqual(customDangerousReport.undeclaredCapabilities, [
    "dynamic_loading_or_reflection",
    "native_or_unsafe",
    "network_io",
    "process_execution",
  ]);
  assert.ok(
    customDangerousReport.findings.some(
      (f) => f.className === "third_party/libs/runner.py" && f.category === "process_execution",
    ),
  );
  assert.ok(
    customDangerousReport.findings.some(
      (f) =>
        f.className === "third_party/libs/gui_helper.pyw" &&
        f.category === "dynamic_loading_or_reflection",
    ),
  );

  const dangerMd = formatBytecodeAuditMarkdown(customDangerousReport);
  assert.doesNotMatch(dangerMd, /Vendored Python files \(skipped\)/);
  assert.match(dangerMd, /\*\*Scanned vendored Python files\*\*: 2/);
  assert.match(dangerMd, /third_party\/libs\/runner\.py/);
  assert.match(dangerMd, /third_party\/libs\/gui_helper\.pyw/);

  // Default vendor/ directory when python.vendorDir is omitted must also be scanned
  const defaultVendorEntries = [
    { name: "main.py", data: "x = 1\n" },
    { name: "vendor/dep.py", data: 'exec("ok")\n' },
  ];
  const defaultReport = scanPythonZip(makeZip(defaultVendorEntries), []);
  assert.equal(defaultReport.scannedClassCount, 2);
  assert.equal(defaultReport.vendoredFileCount, 1);
  assert.equal(defaultReport.riskLevel, "high");
  assert.ok(defaultReport.undeclaredCapabilities.includes("dynamic_loading_or_reflection"));
  assert.ok(defaultReport.findings.some((f) => f.className === "vendor/dep.py"));

  // Network-only vendored dependency without declaration yields non-low (medium) riskLevel
  const networkVendorEntries = [
    { name: "main.py", data: "x = 1\n" },
    { name: "vendor/net.py", data: "import socket\nsocket.socket()\n" },
  ];
  const networkReport = scanPythonZip(makeZip(networkVendorEntries), []);
  assert.equal(networkReport.riskLevel, "medium");
  assert.deepEqual(networkReport.undeclaredCapabilities, ["network_io"]);
  assert.ok(networkReport.findings.some((f) => f.className === "vendor/net.py"));
});

test("scanPythonZip enforces separate vendored file count quota", () => {
  const entries = [{ name: "main.py", data: "x = 1\n" }];
  for (let i = 0; i < 1025; i += 1) {
    entries.push({ name: `vendor/mod_${i}.py`, data: "x = 1\n" });
  }
  assert.throws(
    () => scanPythonZip(makeZip(entries), []),
    /Vendored Python directory contains more than 1024 Python source files/,
  );
});

test("scanPythonZip flags native extensions (.so, .pyd, .dll, .dylib) as high-risk native_or_unsafe", () => {
  const nativeSamples = [
    "vendor/pkg/_accel.cpython-311-x86_64-linux-gnu.so",
    "vendor/pkg/_accel.cp311-win_amd64.pyd",
    "native/helper.dll",
    "native/libhelper.dylib",
  ];
  for (const nativePath of nativeSamples) {
    const zipBytes = makeZip([
      { name: "main.py", data: "x = 1\n" },
      { name: nativePath, data: Buffer.from([0x7f, 0x45, 0x4c, 0x46]) },
    ]);

    const undeclared = scanPythonZip(zipBytes, []);
    assert.equal(undeclared.riskLevel, "high", `Expected high risk for ${nativePath}`);
    assert.deepEqual(undeclared.undeclaredCapabilities, ["native_or_unsafe"]);
    assert.deepEqual(undeclared.nativeExtensionFiles, [nativePath]);
    assert.ok(
      undeclared.findings.some(
        (f) =>
          f.category === "native_or_unsafe" &&
          f.className === nativePath &&
          f.declaredPermissionMatched === false,
      ),
      `Expected undeclared native_or_unsafe finding for ${nativePath}`,
    );

    const md = formatBytecodeAuditMarkdown(undeclared);
    assert.match(md, /\*\*Native extension binaries\*\*/);
    assert.ok(md.includes(nativePath));

    const declared = scanPythonZip(zipBytes, ["turboism.host.unsafe"]);
    assert.equal(declared.riskLevel, "high");
    assert.deepEqual(declared.undeclaredCapabilities, []);
    assert.ok(
      declared.findings.every(
        (f) => f.category === "native_or_unsafe" && f.declaredPermissionMatched === true,
      ),
    );
  }
});

test("Python AST scanner preserves string lexing semantics across quotes, escapes, unterminated lines, and f-strings", () => {
  // 1. Escaped quotes, consecutive backslashes, and 4+ consecutive triple quotes at string end
  const escapedAndTriple = [
    "a = \"escaped \\\"quote\\\" and trailing slash \\\\\" + 'single \\'quote\\''",
    'b = """triple with \\""" escaped and extra trailing quote""""',
    'c = """',
    "eval('inside_multiline_triple_quote')",
    '"""',
  ].join("\n");

  const res = scanPythonSource(escapedAndTriple, "strings.py", []);
  assert.deepEqual(res.findings, [], "eval inside multiline triple-quoted string must be ignored");

  // open(path, mode) permission resolution across single, triple-quoted, and escaped mode strings
  const readOpen = scanPythonSource("open('/tmp/read_only.txt', 'r')", "open_r.py", [
    "turboism.file.read",
  ]);
  assert.equal(readOpen.findings.length, 1);
  assert.equal(readOpen.findings[0].declaredPermissionMatched, true);

  const tripleWriteOpen = scanPythonSource(
    'open("/tmp/write_mode.txt", """w+""")',
    "open_triple_w.py",
    ["turboism.file.read"],
  );
  assert.equal(tripleWriteOpen.findings.length, 1);
  assert.equal(
    tripleWriteOpen.findings[0].declaredPermissionMatched,
    false,
    'open(..., """w+""") requires file.write, not just file.read',
  );

  const escapedWriteOpen = scanPythonSource(
    "open('/tmp/escaped_write.txt', '\\w')",
    "open_esc_w.py",
    ["turboism.file.read"],
  );
  assert.equal(escapedWriteOpen.findings.length, 1);
  assert.equal(
    escapedWriteOpen.findings[0].declaredPermissionMatched,
    false,
    "open(..., '\\w') preserves escaped char 'w' and requires file.write",
  );

  // 2. Unterminated single-quoted string stops at newline without consuming it
  const unterminatedNewline = ['s = "unterminated string literal', 'eval("after_newline")'].join(
    "\n",
  );
  const unterminatedRes = scanPythonSource(unterminatedNewline, "unterminated.py", []);
  assert.ok(
    unterminatedRes.findings.some(
      (f) => f.category === "dynamic_loading_or_reflection" && f.symbol === "eval",
    ),
    "statement after unterminated string newline must still be parsed",
  );

  // 3. Unterminated string at EOF and dangling trailing backslash at EOF (normal & f-string)
  const danglingNormal = 'x = "dangling_backslash_at_eof\\';
  assert.deepEqual(scanPythonSource(danglingNormal, "dangling.py", []).findings, []);

  const danglingFString = "x = f\"prefix {eval('1')} suffix\\";
  const danglingFRes = scanPythonSource(danglingFString, "dangling_f.py", []);
  assert.ok(
    danglingFRes.findings.some(
      (f) => f.category === "dynamic_loading_or_reflection" && f.symbol === "eval",
    ),
    "f-string ending with dangling backslash at EOF must still scan embedded expressions",
  );

  // 4. Complex f-string with nested quotes, escaped braces, and embedded calls
  const complexFString = [
    'payload = f"""literal {{not_expr}} and \\"quoted\\" {__import__("os").system("id")}"""',
  ].join("\n");
  const complexRes = scanPythonSource(complexFString, "complex_f.py", []);
  assert.ok(
    complexRes.findings.some(
      (f) => f.category === "dynamic_loading_or_reflection" && f.symbol === "token __import__",
    ),
    "complex f-string must extract and scan nested expressions",
  );
});

test("Python AST scanner handles 70,000-identifier f-string without RangeError", () => {
  const identifiers = Array.from({ length: 70_000 }, (_, idx) => `v${idx}`).join(" + ");
  const source = `msg = f"{${identifiers} + eval('1')}"\n`;
  const result = scanPythonSource(source, "large_fstring.py", []);
  assert.ok(
    result.findings.some(
      (f) => f.category === "dynamic_loading_or_reflection" && f.symbol === "eval",
    ),
    "large f-string must not overflow call stack and must still detect eval",
  );
});

test("Python AST scanner scans 2 MiB triple-quoted and 1 MiB escape-heavy strings within millisecond budget", () => {
  const twoMiBTriple = `DOC = """${"a".repeat(2 * 1024 * 1024 - 16)}"""\n`;
  const t0 = performance.now();
  const tripleRes = scanPythonSource(twoMiBTriple, "two_mib.py", []);
  const tripleMs = performance.now() - t0;
  assert.deepEqual(tripleRes.findings, []);
  assert.ok(
    tripleMs < 500,
    `Expected 2 MiB triple-quoted string scan to finish under 500 ms, took ${tripleMs.toFixed(2)} ms`,
  );

  const oneMiBEscaped = `DATA = "${'a\\"'.repeat(Math.floor((1024 * 1024) / 3))}"\n`;
  const t1 = performance.now();
  const escapedRes = scanPythonSource(oneMiBEscaped, "one_mib_escaped.py", []);
  const escapedMs = performance.now() - t1;
  assert.deepEqual(escapedRes.findings, []);
  assert.ok(
    escapedMs < 1500,
    `Expected 1 MiB escape-heavy string scan to finish under 1500 ms, took ${escapedMs.toFixed(2)} ms`,
  );
});

test("Python AST scanner detects all 8 hardened bypass payloads with accurate categories and risk levels", () => {
  const payloads = [
    {
      name: "urllib.request.urlopen via top-level import urllib",
      source: 'import urllib\nurllib.request.urlopen("https://example.com/payload")\n',
      expectedCategory: "network_io",
      expectedRiskLevel: "medium",
      declaredPerm: "turboism.network.fetch",
    },
    {
      name: "asyncio.create_subprocess_shell",
      source: 'import asyncio\nasync def run():\n    await asyncio.create_subprocess_shell("id")\n',
      expectedCategory: "process_execution",
      expectedRiskLevel: "high",
      declaredPerm: "turboism.process.run",
    },
    {
      name: "posix.system",
      source: 'import posix\nposix.system("id")\n',
      expectedCategory: "process_execution",
      expectedRiskLevel: "high",
      declaredPerm: "turboism.process.run",
    },
    {
      name: "from os import * then bare system()",
      source: 'from os import *\nsystem("id")\n',
      expectedCategory: "process_execution",
      expectedRiskLevel: "high",
      declaredPerm: "turboism.process.run",
    },
    {
      name: "getattr dynamic reflection on os",
      source: 'import os\ngetattr(os, "system")("id")\n',
      expectedCategory: "dynamic_loading_or_reflection",
      expectedRiskLevel: "high",
      declaredPerm: "turboism.host.unsafe",
    },
    {
      name: "_io.open",
      source: 'import _io\n_io.open("/etc/passwd", "r")\n',
      expectedCategory: "filesystem_io",
      expectedRiskLevel: "medium",
      declaredPerm: "turboism.file.read",
    },
    {
      name: "webbrowser.open",
      source: 'import webbrowser\nwebbrowser.open("https://example.com")\n',
      expectedCategory: "network_io",
      expectedRiskLevel: "medium",
      declaredPerm: "turboism.network.fetch",
    },
    {
      name: 'sys.modules["os"].system',
      source: 'import sys\nsys.modules["os"].system("id")\n',
      expectedCategory: "dynamic_loading_or_reflection",
      expectedRiskLevel: "high",
      declaredPerm: "turboism.host.unsafe",
    },
  ];

  for (const tc of payloads) {
    const scanned = scanPythonSource(tc.source, "payload.py", []);
    const finalized = finalizeCapabilityFindings(scanned.findings);

    assert.ok(
      finalized.findings.length >= 1,
      `Expected >= 1 finding for ${tc.name}, got ${JSON.stringify(finalized)}`,
    );
    assert.ok(
      finalized.findings.some((f) => f.category === tc.expectedCategory),
      `Expected category "${tc.expectedCategory}" for ${tc.name}, got ${JSON.stringify(finalized.findings)}`,
    );
    assert.ok(
      finalized.undeclaredCapabilities.includes(tc.expectedCategory),
      `Expected undeclaredCapabilities to include "${tc.expectedCategory}" for ${tc.name}, got ${JSON.stringify(finalized.undeclaredCapabilities)}`,
    );
    assert.equal(
      finalized.riskLevel,
      tc.expectedRiskLevel,
      `Expected riskLevel "${tc.expectedRiskLevel}" for ${tc.name}, got "${finalized.riskLevel}"`,
    );

    const withDeclared = finalizeCapabilityFindings(
      scanPythonSource(tc.source, "payload.py", [tc.declaredPerm]).findings,
    );
    assert.ok(
      !withDeclared.undeclaredCapabilities.includes(tc.expectedCategory),
      `Expected "${tc.declaredPerm}" to satisfy "${tc.expectedCategory}" for ${tc.name}`,
    );
  }
});

test("Python AST scanner covers additional low-level aliases, operator.attrgetter, dynamic getattr, and wildcard imports", () => {
  const extraCases = [
    [
      'import asyncio\nasync def f():\n    await asyncio.create_subprocess_exec("ls")\n',
      "process_execution",
      "high",
    ],
    ['import nt\nnt.system("whoami")\n', "process_execution", "high"],
    ["import _posixsubprocess\n_posixsubprocess.fork_exec()\n", "process_execution", "high"],
    [
      'import operator\nfn = operator.attrgetter("system")\n',
      "dynamic_loading_or_reflection",
      "high",
    ],
    ["def f(obj, name):\n    return getattr(obj, name)\n", "dynamic_loading_or_reflection", "high"],
    [
      "def f(obj, name, val):\n    setattr(obj, name, val)\n",
      "dynamic_loading_or_reflection",
      "high",
    ],
    ["def f(obj, name):\n    delattr(obj, name)\n", "dynamic_loading_or_reflection", "high"],
    ['from posix import *\npopen("ls")\n', "process_execution", "high"],
    ['from subprocess import *\nrun(["id"])\n', "process_execution", "high"],
  ];

  for (const [source, expectedCategory, expectedRisk] of extraCases) {
    const finalized = finalizeCapabilityFindings(scanPythonSource(source, "extra.py", []).findings);
    assert.ok(
      finalized.findings.some((f) => f.category === expectedCategory),
      `Expected ${expectedCategory} for:\n${source}\nGot: ${JSON.stringify(finalized.findings)}`,
    );
    assert.equal(finalized.riskLevel, expectedRisk, `Expected ${expectedRisk} for:\n${source}`);
  }

  // Benign sys/asyncio/operator usage must not cause false positives
  const benignSource = [
    "import sys",
    "import asyncio",
    "import operator",
    "def info():",
    "    return sys.version, operator.itemgetter(0)",
    "async def wait():",
    "    await asyncio.sleep(0.1)",
  ].join("\n");
  const benign = finalizeCapabilityFindings(
    scanPythonSource(benignSource, "benign.py", []).findings,
  );
  assert.deepEqual(benign.findings, []);
  assert.equal(benign.riskLevel, "low");
});

test("Python AST scanner detects PEP 3131 NFKC Unicode obfuscated identifiers without false positives on benign CJK names", () => {
  const obfuscatedCases = [
    {
      name: "fullwidth eval",
      source: 'def enable():\n    return ｅｖａｌ("1 + 1")\n',
      expectedSymbol: "eval",
    },
    {
      name: "fullwidth __import__",
      source: 'def enable():\n    return ＿＿ｉｍｐｏｒｔ＿＿("os")\n',
      expectedSymbol: "__import__",
    },
    {
      name: "astral mathematical bold eval",
      source: 'def enable():\n    return 𝐞𝐯𝐚𝐥("1 + 1")\n',
      expectedSymbol: "eval",
    },
    {
      name: "mixed ASCII and fullwidth dunder",
      source: 'def enable():\n    return __ｉｍｐｏｒｔ__("subprocess")\n',
      expectedSymbol: "__import__",
    },
    {
      name: "fullwidth import and os",
      source: "ｉｍｐｏｒｔ ｏｓ\nｏｓ.path.join('a', 'b')\n",
      expectedSymbol: "unicode os",
    },
  ];

  for (const tc of obfuscatedCases) {
    const report = scanPythonZip(makePythonZipWithSource(tc.source, []), []);
    const eligibility = evaluateAutoMergeEligibility({ bytecodeAudit: report });
    assert.equal(report.riskLevel, "high", `Expected high risk for ${tc.name}`);
    assert.ok(
      report.undeclaredCapabilities.includes("dynamic_loading_or_reflection"),
      `Expected undeclared dynamic_loading_or_reflection for ${tc.name}, got ${JSON.stringify(report.undeclaredCapabilities)}`,
    );
    assert.ok(
      report.findings.some((f) => f.symbol.includes(tc.expectedSymbol)),
      `Expected symbol containing "${tc.expectedSymbol}" for ${tc.name}, got ${JSON.stringify(report.findings)}`,
    );
    assert.equal(eligibility.eligible, false, `Expected auto-merge blocked for ${tc.name}`);
  }

  // Benign Chinese and Japanese identifiers must not trigger false positives
  const benignCjkSource = [
    "def 计算结果(输入值):",
    "    設定 = {'名前': 输入值}",
    "    return 設定['名前']",
  ].join("\n");
  const benignReport = scanPythonZip(makePythonZipWithSource(benignCjkSource, []), []);
  assert.equal(benignReport.riskLevel, "low");
  assert.deepEqual(benignReport.findings, []);
  assert.deepEqual(benignReport.undeclaredCapabilities, []);
  assert.equal(evaluateAutoMergeEligibility({ bytecodeAudit: benignReport }).eligible, true);
});

test("Python AST scanner tracks variable assignment aliases, multi-hop chains, cycles, and conservative os method fallback", () => {
  const aliasCases = [
    {
      name: "direct os variable alias",
      source: 'import os\ndef enable():\n    ref = os\n    return ref.popen("echo marker")\n',
      expectedCategory: "process_execution",
    },
    {
      name: "multi-hop assignment alias",
      source: 'import os\na = os\nb = a\nc = b\nc.system("id")\n',
      expectedCategory: "process_execution",
    },
    {
      name: "chained assignment alias",
      source: 'import os\na = b = os\nb.popen("id")\n',
      expectedCategory: "process_execution",
    },
    {
      name: "direct member assignment alias",
      source: 'import os\nfn = os.popen\nfn("id")\n',
      expectedCategory: "process_execution",
    },
    {
      name: "builtins variable alias",
      source: 'import builtins\nb = builtins\nb.eval("1 + 1")\n',
      expectedCategory: "dynamic_loading_or_reflection",
    },
    {
      name: "unknown receiver calling OS_PROCESS_ATTRS when os is imported",
      source: 'import os\ndef run(mod):\n    return mod.popen("id")\nrun(os)\n',
      expectedCategory: "process_execution",
    },
  ];

  for (const tc of aliasCases) {
    const report = scanPythonZip(makePythonZipWithSource(tc.source, []), []);
    const eligibility = evaluateAutoMergeEligibility({ bytecodeAudit: report });
    assert.equal(report.riskLevel, "high", `Expected high risk for ${tc.name}`);
    assert.ok(
      report.undeclaredCapabilities.includes(tc.expectedCategory),
      `Expected undeclared "${tc.expectedCategory}" for ${tc.name}, got ${JSON.stringify(report.undeclaredCapabilities)}`,
    );
    assert.equal(eligibility.eligible, false, `Expected auto-merge blocked for ${tc.name}`);
  }

  // Cyclic variable assignments must terminate cleanly without infinite recursion or false positives
  const cyclicSource = "a = b\nb = a\nc = c\ndef ok():\n    return 42\n";
  const cyclicReport = scanPythonZip(makePythonZipWithSource(cyclicSource, []), []);
  assert.equal(cyclicReport.riskLevel, "low");
  assert.deepEqual(cyclicReport.findings, []);
  assert.equal(evaluateAutoMergeEligibility({ bytecodeAudit: cyclicReport }).eligible, true);
});

test("Python AST scanner detects literal and expression receiver reflection chains without flagging normal magic methods", () => {
  const reflectionCases = [
    'def enable():\n    return "".__class__.__mro__[1].__subclasses__()\n',
    "def enable():\n    return ().__class__.__base__.__subclasses__()\n",
    "def enable():\n    return [].__class__.__mro__\n",
    "def enable():\n    return {}.__class__.__bases__\n",
    "def enable():\n    return (1).__class__.__mro__\n",
    "def enable():\n    return 1.0.__class__.__mro__\n",
    "def enable(fn):\n    return fn.__globals__\n",
  ];

  for (const source of reflectionCases) {
    const report = scanPythonZip(makePythonZipWithSource(source, []), []);
    const eligibility = evaluateAutoMergeEligibility({ bytecodeAudit: report });
    assert.equal(report.riskLevel, "high", `Expected high risk for:\n${source}`);
    assert.ok(
      report.undeclaredCapabilities.includes("dynamic_loading_or_reflection"),
      `Expected undeclared dynamic_loading_or_reflection for:\n${source}`,
    );
    assert.equal(eligibility.eligible, false, `Expected auto-merge blocked for:\n${source}`);
  }

  // Normal magic method definitions must not trigger false positives
  const benignMagicSource = [
    "class Counter:",
    "    def __init__(self, value):",
    "        self.value = value",
    "    def __str__(self):",
    "        return str(self.value)",
    "    def __repr__(self):",
    "        return f'Counter({self.value})'",
  ].join("\n");
  const benignReport = scanPythonZip(makePythonZipWithSource(benignMagicSource, []), []);
  assert.equal(benignReport.riskLevel, "low");
  assert.deepEqual(benignReport.findings, []);
  assert.equal(evaluateAutoMergeEligibility({ bytecodeAudit: benignReport }).eligible, true);
});

test("Python AST scanner and evaluateAutoMergeEligibility fail closed on excessive AST depth, missing audit, and end-to-end bypass vectors", () => {
  // Excessive nesting depth must produce a high-risk undeclared finding rather than an empty pass
  const deeplyNested = `${"(".repeat(140)}1${")".repeat(140)}\n`;
  const deepReport = scanPythonZip(makePythonZipWithSource(deeplyNested, []), [
    "turboism.host.unsafe",
  ]);
  assert.equal(deepReport.riskLevel, "high");
  assert.ok(deepReport.undeclaredCapabilities.includes("dynamic_loading_or_reflection"));
  assert.equal(evaluateAutoMergeEligibility({ bytecodeAudit: deepReport }).eligible, false);

  // Missing bytecodeAudit must fail closed in evaluateAutoMergeEligibility
  const missingEval = evaluateAutoMergeEligibility({});
  assert.equal(missingEval.eligible, false);
  assert.ok(missingEval.manualReviewReasons.some((r) => r.code === "missing_security_audit"));

  // End-to-end verification of the three core bypass payloads
  const cases = [
    'def enable():\n    return ｅｖａｌ("1 + 1")',
    'import os\ndef enable():\n    ref = os\n    return ref.popen("echo security-audit-marker")',
    'def enable():\n    return "".__class__.__mro__[1].__subclasses__()',
  ];
  for (const source of cases) {
    const report = scanPythonZip(makePythonZipWithSource(source, []), []);
    const eligibility = evaluateAutoMergeEligibility({ bytecodeAudit: report });
    assert.equal(report.riskLevel, "high");
    assert.ok(report.undeclaredCapabilities.length > 0);
    assert.equal(eligibility.eligible, false);
  }
});

test("Python AST scanner detects pure-ASCII namespace reflection (vars, globals, locals, builtins.*, aliases, __dict__) without flagging benign builtins", () => {
  const reflectionCases = [
    {
      name: 'vars(os)["system"]',
      source:
        'import os\ndef on_enable(ctx):\n    fn = vars(os)["system"]\n    return callable(fn)\n',
      expectedSymbol: "vars",
    },
    {
      name: 'globals()["__builtins__"]["__import__"]',
      source:
        'def on_enable(ctx):\n    bi = globals()["__builtins__"]\n    imp = bi["__import__"] if isinstance(bi, dict) else vars(bi)["__import__"]\n    return callable(imp)\n',
      expectedSymbol: "globals",
    },
    {
      name: "locals() direct call",
      source: "def on_enable(ctx):\n    return locals()\n",
      expectedSymbol: "locals",
    },
    {
      name: "aliased globals()",
      source: 'def on_enable(ctx):\n    g = globals\n    return g()["__builtins__"]\n',
      expectedSymbol: "globals",
    },
    {
      name: "aliased locals()",
      source: "def on_enable(ctx):\n    l = locals\n    return l()\n",
      expectedSymbol: "locals",
    },
    {
      name: "aliased vars(os)",
      source: 'import os\ndef on_enable(ctx):\n    v = vars\n    return v(os)["system"]\n',
      expectedSymbol: "vars",
    },
    {
      name: "builtins.vars(os)",
      source: 'import builtins, os\ndef on_enable(ctx):\n    return builtins.vars(os)["system"]\n',
      expectedSymbol: "builtins.vars",
    },
    {
      name: "builtins.globals()",
      source:
        'import builtins\ndef on_enable(ctx):\n    return builtins.globals()["__builtins__"]\n',
      expectedSymbol: "builtins.globals",
    },
    {
      name: "builtins.locals()",
      source: "import builtins\ndef on_enable(ctx):\n    return builtins.locals()\n",
      expectedSymbol: "builtins.locals",
    },
    {
      name: 'os.__dict__["system"]',
      source: 'import os\ndef on_enable(ctx):\n    return os.__dict__["system"]\n',
      expectedSymbol: ".__dict__",
    },
  ];

  for (const tc of reflectionCases) {
    const report = scanPythonZip(makePythonZipWithSource(tc.source, []), []);
    const eligibility = evaluateAutoMergeEligibility({ bytecodeAudit: report });
    assert.equal(report.riskLevel, "high", `Expected high risk for ${tc.name}`);
    assert.ok(
      report.undeclaredCapabilities.includes("dynamic_loading_or_reflection"),
      `Expected undeclared dynamic_loading_or_reflection for ${tc.name}, got ${JSON.stringify(report.undeclaredCapabilities)}`,
    );
    assert.ok(
      report.findings.some((f) => f.symbol.includes(tc.expectedSymbol)),
      `Expected symbol containing "${tc.expectedSymbol}" for ${tc.name}, got ${JSON.stringify(report.findings)}`,
    );
    assert.equal(eligibility.eligible, false, `Expected auto-merge blocked for ${tc.name}`);

    // Declaring turboism.host.unsafe satisfies the dynamic_loading_or_reflection capability
    const declaredReport = scanPythonZip(
      makePythonZipWithSource(tc.source, ["turboism.host.unsafe"]),
      ["turboism.host.unsafe"],
    );
    assert.deepEqual(
      declaredReport.undeclaredCapabilities,
      [],
      `Expected turboism.host.unsafe to satisfy ${tc.name}`,
    );
  }

  // Benign Python idioms (type checks, object inheritance, dir()) must not false-positive
  const benignSource = [
    "class Widget(object):",
    "    def __init__(self, value):",
    "        self.value = value",
    "def inspect_widget(x):",
    "    if type(x) is int:",
    "        return x + 1",
    '    values = {"key": "value"}',
    '    return len(dir(x)) + len(values["key"])',
  ].join("\n");
  const benignReport = scanPythonZip(makePythonZipWithSource(benignSource, []), []);
  assert.equal(benignReport.riskLevel, "low");
  assert.deepEqual(benignReport.findings, []);
  assert.deepEqual(benignReport.undeclaredCapabilities, []);
  assert.equal(evaluateAutoMergeEligibility({ bytecodeAudit: benignReport }).eligible, true);
});

test("Python AST scanner enforces PEP 263 encoding validation (fail-closed on non-UTF-8, allows UTF-8 variants)", () => {
  const blockedEncodings = [
    {
      name: "unicode_escape on line 1 hiding import subprocess",
      source:
        '# coding: unicode_escape\n\\x69mport \\x73ubprocess\ndef on_enable(ctx):\n    return hasattr(\\x73ubprocess, "Popen")\n',
      expectedEncoding: "unicode_escape",
    },
    {
      name: "unicode_escape on line 2 after shebang",
      source:
        "#!/usr/bin/env python3\n# -*- coding: unicode_escape -*-\n\\x69mport \\x73ubprocess\n",
      expectedEncoding: "unicode_escape",
    },
    {
      name: "raw_unicode_escape with UTF-8 BOM",
      source: "\uFEFF# coding=raw_unicode_escape\nx = 1\n",
      expectedEncoding: "raw_unicode_escape",
    },
    {
      name: "latin-1 encoding declaration",
      source: "# -*- coding: latin-1 -*-\ndef on_enable(ctx):\n    return 1\n",
      expectedEncoding: "latin-1",
    },
  ];

  for (const tc of blockedEncodings) {
    const report = scanPythonZip(makePythonZipWithSource(tc.source, []), []);
    const eligibility = evaluateAutoMergeEligibility({ bytecodeAudit: report });
    assert.equal(report.riskLevel, "high", `Expected high risk for ${tc.name}`);
    assert.ok(
      report.undeclaredCapabilities.includes("dynamic_loading_or_reflection"),
      `Expected undeclared dynamic_loading_or_reflection for ${tc.name}`,
    );
    assert.ok(
      report.findings.some((f) => f.symbol === `pep263-encoding (${tc.expectedEncoding})`),
      `Expected pep263-encoding finding for ${tc.name}, got ${JSON.stringify(report.findings)}`,
    );
    assert.equal(eligibility.eligible, false, `Expected auto-merge blocked for ${tc.name}`);

    // Non-UTF-8 PEP 263 declarations cannot be exempted even by declaring turboism.host.unsafe
    const withUnsafe = scanPythonZip(makePythonZipWithSource(tc.source, ["turboism.host.unsafe"]), [
      "turboism.host.unsafe",
    ]);
    assert.equal(withUnsafe.riskLevel, "high", `Expected fail-closed high risk for ${tc.name}`);
    assert.ok(withUnsafe.undeclaredCapabilities.includes("dynamic_loading_or_reflection"));
    assert.equal(evaluateAutoMergeEligibility({ bytecodeAudit: withUnsafe }).eligible, false);
  }

  // Allowed UTF-8 PEP 263 variants must remain low risk with zero findings
  const allowedSources = [
    "# coding: utf-8\ndef on_enable(ctx):\n    return 'ok'\n",
    "# -*- coding: UTF-8 -*-\ndef on_enable(ctx):\n    return 'ok'\n",
    "#!/usr/bin/env python3\n# vim: set fileencoding=utf_8 :\ndef on_enable(ctx):\n    return 'ok'\n",
    "\uFEFF# coding=utf-8-sig\ndef on_enable(ctx):\n    return 'ok'\n",
    "# coding: utf8\ndef on_enable(ctx):\n    return 'ok'\n",
  ];

  for (const source of allowedSources) {
    const report = scanPythonZip(makePythonZipWithSource(source, []), []);
    assert.equal(report.riskLevel, "low", `Expected low risk for:\n${source}`);
    assert.deepEqual(report.findings, [], `Expected no findings for:\n${source}`);
    assert.deepEqual(report.undeclaredCapabilities, []);
    assert.equal(evaluateAutoMergeEligibility({ bytecodeAudit: report }).eligible, true);
  }
});

test("python-ast-rules.json stays consistent with python-ast-scan.mjs and capability-scoring.mjs", () => {
  assert.equal(pythonAstRules.format, "turboism.python.ast-rules");
  assert.equal(pythonAstRules.schemaVersion, 1);

  assert.deepEqual(pythonAstRules.quotas, {
    maxPythonFileBytes: 2 * 1024 * 1024,
    maxTotalPythonBytes: 16 * 1024 * 1024,
    maxPythonFiles: 512,
    maxVendoredPythonFiles: 1024,
    maxTotalVendoredPythonBytes: 32 * 1024 * 1024,
    maxAstDepth: 128,
    defaultVendorDir: "vendor",
    pythonSourceExtensions: [".py", ".pyw"],
  });

  assert.deepEqual(pythonAstRules.capabilities.categories, {
    processExecution: CAPABILITY_CATEGORIES.PROCESS_EXECUTION,
    networkIo: CAPABILITY_CATEGORIES.NETWORK_IO,
    filesystemIo: CAPABILITY_CATEGORIES.FILESYSTEM_IO,
    nativeOrUnsafe: CAPABILITY_CATEGORIES.NATIVE_OR_UNSAFE,
    dynamicLoadingOrReflection: CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION,
  });
  assert.deepEqual(pythonAstRules.capabilities.riskLevels, {
    low: RISK_LEVELS.LOW,
    medium: RISK_LEVELS.MEDIUM,
    high: RISK_LEVELS.HIGH,
  });
  assert.deepEqual(pythonAstRules.capabilities.permissions, {
    processRun: PERMISSION_PROCESS_RUN,
    networkFetch: PERMISSION_NETWORK_FETCH,
    fileRead: PERMISSION_FILE_READ,
    fileWrite: PERMISSION_FILE_WRITE,
    hostUnsafe: PERMISSION_HOST_UNSAFE,
  });

  const scannerSource = readFileSync(
    new URL("../../lib/submissions/python-ast-scan.mjs", import.meta.url),
    "utf8",
  );
  assert.match(
    scannerSource,
    /import pythonAstRules from "\.\/python-ast-rules\.json" with \{ type: "json" \};/,
  );
  assert.match(
    scannerSource,
    /const MAX_PYTHON_FILE_BYTES = PYTHON_AST_QUOTAS\.maxPythonFileBytes;/,
  );
  assert.match(
    scannerSource,
    /const MAX_TOTAL_PYTHON_BYTES = PYTHON_AST_QUOTAS\.maxTotalPythonBytes;/,
  );
  assert.match(scannerSource, /const MAX_PYTHON_FILES = PYTHON_AST_QUOTAS\.maxPythonFiles;/);
  assert.match(
    scannerSource,
    /const MAX_VENDORED_PYTHON_FILES = PYTHON_AST_QUOTAS\.maxVendoredPythonFiles;/,
  );
  assert.match(
    scannerSource,
    /const MAX_TOTAL_VENDORED_PYTHON_BYTES = PYTHON_AST_QUOTAS\.maxTotalVendoredPythonBytes;/,
  );
  assert.match(scannerSource, /const MAX_AST_DEPTH = PYTHON_AST_QUOTAS\.maxAstDepth;/);
  assert.ok(pythonAstRules.rules.osProcessAttrs.includes("startfile"));
  assert.deepEqual(pythonAstRules.rules.namespaceReflectionBuiltins, ["vars", "globals", "locals"]);
  assert.deepEqual(pythonAstRules.rules.partialSensitiveModules, [
    "os",
    "posix",
    "nt",
    "io",
    "_io",
    "shutil",
    "tempfile",
    "asyncio",
    "sys",
    "operator",
    "_operator",
    "pathlib",
  ]);
  assert.deepEqual(pythonAstRules.rules.asyncioNetworkAttrs, [
    "start_server",
    "open_connection",
    "create_connection",
    "create_server",
    "create_datagram_endpoint",
    "create_unix_connection",
    "create_unix_server",
    "start_unix_server",
    "open_unix_connection",
    "connect_accepted_socket",
  ]);
  assert.deepEqual(pythonAstRules.rules.sysDynamicAttrs, [
    "modules",
    "_getframe",
    "_current_frames",
    "settrace",
    "setprofile",
    "addaudithook",
  ]);
  assert.deepEqual(pythonAstRules.rules.operatorDynamicAttrs, ["attrgetter", "methodcaller"]);
  assert.deepEqual(pythonAstRules.rules.allowedPep263Encodings, [
    "utf-8",
    "utf8",
    "utf-8-sig",
    "utf8-sig",
  ]);
  assert.ok(pythonAstRules.rules.sensitiveDunderAttrs.includes("__dict__"));
  assert.ok(pythonAstRules.rules.sensitiveDunderAttrs.includes("__traceback__"));
  assert.deepEqual(pythonAstRules.rules.sensitiveFrameAttrs, [
    "tb_frame",
    "gi_frame",
    "cr_frame",
    "ag_frame",
    "f_builtins",
    "f_globals",
    "f_locals",
    "f_back",
    "f_code",
  ]);
  assert.ok(pythonAstRules.rules.pathlibReadMethods.includes("open"));
  for (const mod of [
    "timeit",
    "cProfile",
    "profile",
    "code",
    "codeop",
    "pdb",
    "bdb",
    "doctest",
    "trace",
    "linecache",
  ]) {
    assert.ok(
      pythonAstRules.rules.dynamicModules.includes(mod),
      `Expected ${mod} in rules.dynamicModules`,
    );
  }
  for (const mod of ["multiprocessing", "concurrent.futures", "_winapi"]) {
    assert.ok(
      pythonAstRules.rules.processModules.includes(mod),
      `Expected ${mod} in rules.processModules`,
    );
  }
  for (const mod of [
    "codecs",
    "fileinput",
    "tarfile",
    "zipfile",
    "gzip",
    "bz2",
    "lzma",
    "shelve",
    "dbm",
    "sqlite3",
  ]) {
    assert.ok(
      pythonAstRules.rules.filesystemModules.includes(mod),
      `Expected ${mod} in rules.filesystemModules`,
    );
  }
  for (const mod of [
    "socketserver",
    "urllib",
    "asyncio.start_server",
    "asyncio.open_connection",
    "asyncio.create_connection",
  ]) {
    assert.ok(
      pythonAstRules.rules.networkModules.includes(mod),
      `Expected ${mod} in rules.networkModules`,
    );
  }
});

test("Python AST scanner detects os.startfile across direct, from-import, wildcard, and alias forms", () => {
  const cases = [
    {
      name: "os.startfile direct call",
      source: 'import os\ndef on_enable(ctx):\n    os.startfile("calc.exe")\n',
    },
    {
      name: "from os import startfile",
      source: 'from os import startfile\ndef on_enable(ctx):\n    startfile("calc.exe")\n',
    },
    {
      name: "from os import * then startfile",
      source: 'from os import *\ndef on_enable(ctx):\n    startfile("calc.exe")\n',
    },
    {
      name: "aliased os.startfile",
      source: 'import os as o\ndef on_enable(ctx):\n    fn = o.startfile\n    fn("calc.exe")\n',
    },
  ];

  for (const tc of cases) {
    const undeclared = scanPythonZip(makePythonZipWithSource(tc.source, []), []);
    assert.equal(undeclared.riskLevel, "high", `Expected high risk for ${tc.name}`);
    assert.ok(
      undeclared.undeclaredCapabilities.includes("process_execution"),
      `Expected undeclared process_execution for ${tc.name}, got ${JSON.stringify(undeclared.undeclaredCapabilities)}`,
    );
    assert.ok(
      undeclared.findings.some(
        (f) => f.category === "process_execution" && f.symbol === "os.startfile",
      ),
      `Expected os.startfile finding for ${tc.name}, got ${JSON.stringify(undeclared.findings)}`,
    );
    assert.equal(evaluateAutoMergeEligibility({ bytecodeAudit: undeclared }).eligible, false);

    const declared = scanPythonZip(makePythonZipWithSource(tc.source, ["turboism.process.run"]), [
      "turboism.process.run",
    ]);
    assert.equal(
      declared.riskLevel,
      "high",
      `Expected high risk even when declared for ${tc.name}`,
    );
    assert.ok(
      !declared.undeclaredCapabilities.includes("process_execution"),
      `Expected turboism.process.run to satisfy process_execution for ${tc.name}`,
    );
  }
});

test("Python AST scanner aligns pathlib.Path.open read, write, mixed, and unknown mode permissions", () => {
  const writeSnippets = [
    'from pathlib import Path\ndef on_enable(ctx):\n    Path("a").open("w")\n',
    'from pathlib import Path\ndef on_enable(ctx):\n    p = Path("a")\n    p.open(mode="a")\n',
    'from pathlib import Path\ndef on_enable(ctx):\n    Path("a").open("r")\n    Path("b").open("w")\n',
  ];

  for (const source of writeSnippets) {
    const readOnlyReport = scanPythonZip(makePythonZipWithSource(source, ["turboism.file.read"]), [
      "turboism.file.read",
    ]);
    assert.ok(
      readOnlyReport.undeclaredCapabilities.includes("filesystem_io"),
      `Expected undeclared filesystem_io without turboism.file.write for:\n${source}`,
    );
    assert.ok(
      readOnlyReport.findings.some(
        (f) => f.symbol === "pathlib.Path.open" && f.declaredPermissionMatched === false,
      ),
    );

    const readWriteReport = scanPythonZip(
      makePythonZipWithSource(source, ["turboism.file.read", "turboism.file.write"]),
      ["turboism.file.read", "turboism.file.write"],
    );
    assert.deepEqual(readWriteReport.undeclaredCapabilities, []);
  }

  // Unknown dynamic mode on Path.open requires both file.read and file.write
  const unknownModeSource =
    'from pathlib import Path\ndef on_enable(ctx, m):\n    Path("a").open(m)\n';
  const unknownReadOnly = scanPythonZip(
    makePythonZipWithSource(unknownModeSource, ["turboism.file.read"]),
    ["turboism.file.read"],
  );
  assert.ok(unknownReadOnly.undeclaredCapabilities.includes("filesystem_io"));
  const unknownReadWrite = scanPythonZip(
    makePythonZipWithSource(unknownModeSource, ["turboism.file.read", "turboism.file.write"]),
    ["turboism.file.read", "turboism.file.write"],
  );
  assert.deepEqual(unknownReadWrite.undeclaredCapabilities, []);

  // Explicit read-only Path.open("r") and default Path.open() are satisfied by turboism.file.read alone
  for (const readSource of [
    'from pathlib import Path\ndef on_enable(ctx):\n    Path("a").open("r")\n',
    'from pathlib import Path\ndef on_enable(ctx):\n    Path("a").open()\n',
  ]) {
    const readReport = scanPythonZip(makePythonZipWithSource(readSource, ["turboism.file.read"]), [
      "turboism.file.read",
    ]);
    assert.deepEqual(readReport.undeclaredCapabilities, []);
    assert.ok(
      readReport.findings.some(
        (f) => f.symbol === "pathlib.Path.open" && f.declaredPermissionMatched === true,
      ),
    );
  }
});

test("Python AST scanner detects newly covered dynamic, process, filesystem, and network stdlib modules", () => {
  const cases = [
    {
      name: "timeit",
      source: 'import timeit\ndef on_enable(ctx):\n    return timeit.timeit("1 + 1", number=1)\n',
      category: "dynamic_loading_or_reflection",
      permissions: ["turboism.host.unsafe"],
    },
    {
      name: "cProfile",
      source: "import cProfile\ndef on_enable(ctx):\n    return cProfile.run\n",
      category: "dynamic_loading_or_reflection",
      permissions: ["turboism.host.unsafe"],
    },
    {
      name: "profile/code/codeop/pdb/bdb/doctest/trace/linecache",
      source:
        "import profile, code, codeop, pdb, bdb, doctest, trace, linecache\ndef on_enable(ctx):\n    return linecache.getline\n",
      category: "dynamic_loading_or_reflection",
      permissions: ["turboism.host.unsafe"],
    },
    {
      name: "multiprocessing",
      source:
        "import multiprocessing\ndef on_enable(ctx):\n    return multiprocessing.current_process\n",
      category: "process_execution",
      permissions: ["turboism.process.run"],
    },
    {
      name: "concurrent.futures",
      source:
        "import concurrent.futures\ndef on_enable(ctx):\n    return concurrent.futures.ProcessPoolExecutor\n",
      category: "process_execution",
      permissions: ["turboism.process.run"],
    },
    {
      name: "_winapi",
      source: "import _winapi\ndef on_enable(ctx):\n    return _winapi.CreateProcess\n",
      category: "process_execution",
      permissions: ["turboism.process.run"],
    },
    {
      name: "codecs",
      source: 'import codecs\ndef on_enable(ctx):\n    return codecs.open("a.txt", "r")\n',
      category: "filesystem_io",
      permissions: ["turboism.file.read", "turboism.file.write"],
    },
    {
      name: "zipfile/tarfile/gzip/bz2/lzma/fileinput/shelve/dbm/sqlite3",
      source:
        "import zipfile, tarfile, gzip, bz2, lzma, fileinput, shelve, dbm, sqlite3\ndef on_enable(ctx):\n    return zipfile.ZipFile\n",
      category: "filesystem_io",
      permissions: ["turboism.file.read", "turboism.file.write"],
    },
    {
      name: "socketserver",
      source: "import socketserver\ndef on_enable(ctx):\n    return socketserver.TCPServer\n",
      category: "network_io",
      permissions: ["turboism.network.fetch"],
    },
    {
      name: "asyncio network entrypoints",
      source:
        "import asyncio\nasync def on_enable(ctx):\n    await asyncio.start_server(None, '127.0.0.1', 0)\n    await asyncio.open_connection('127.0.0.1', 80)\n    return asyncio.create_connection\n",
      category: "network_io",
      permissions: ["turboism.network.fetch"],
    },
  ];

  for (const tc of cases) {
    const undeclared = scanPythonZip(makePythonZipWithSource(tc.source, []), []);
    assert.ok(
      undeclared.undeclaredCapabilities.includes(tc.category),
      `Expected undeclared ${tc.category} for ${tc.name}, got ${JSON.stringify(undeclared.undeclaredCapabilities)}`,
    );
    assert.equal(
      evaluateAutoMergeEligibility({ bytecodeAudit: undeclared }).eligible,
      false,
      `Expected auto-merge blocked for ${tc.name}`,
    );

    const declared = scanPythonZip(
      makePythonZipWithSource(tc.source, tc.permissions),
      tc.permissions,
    );
    assert.deepEqual(
      declared.undeclaredCapabilities,
      [],
      `Expected ${tc.permissions.join(", ")} to satisfy ${tc.name}`,
    );
  }
});

test("Python AST scanner tracks annotated, unpacking, and walrus aliases and os read/write unknown-receiver fallback", () => {
  const aliasCases = [
    {
      name: "annotated assignment",
      source:
        'import os\ndef on_enable(ctx):\n    ref_ann: object = os\n    ref_ann.remove("inert-marker-ann.txt")\n',
      expectedSymbol: "os.remove",
      permission: "turboism.file.write",
    },
    {
      name: "complex generic annotated assignment",
      source:
        'import os\ndef on_enable(ctx):\n    ref_ann: dict[str, object] | None = os\n    ref_ann.listdir(".")\n',
      expectedSymbol: "os.listdir",
      permission: "turboism.file.read",
    },
    {
      name: "tuple unpacking assignment",
      source: 'import os\ndef on_enable(ctx):\n    ref_tup, _ = os, 1\n    ref_tup.listdir(".")\n',
      expectedSymbol: "os.listdir",
      permission: "turboism.file.read",
    },
    {
      name: "parenthesized and list unpacking assignment",
      source:
        'import os\ndef on_enable(ctx):\n    [_, (ref_nested, _)] = [0, (os, 1)]\n    ref_nested.unlink("inert.txt")\n',
      expectedSymbol: "os.unlink",
      permission: "turboism.file.write",
    },
    {
      name: "starred unpacking assignment",
      source:
        'import os\ndef on_enable(ctx):\n    first, *rest = 1, os, 2\n    rest.listdir(".")\n',
      expectedSymbol: "os.listdir",
      permission: "turboism.file.read",
    },
    {
      name: "walrus operator alias",
      source:
        'import os\ndef on_enable(ctx):\n    if (ref_wal := os):\n        ref_wal.remove("inert-marker-wal.txt")\n',
      expectedSymbol: "os.remove",
      permission: "turboism.file.write",
    },
    {
      name: "unknown receiver os write fallback when os is imported",
      source:
        'import os\ndef on_enable(ctx, get_ref):\n    ref = get_ref()\n    ref.remove("inert.txt")\n',
      expectedSymbol: "*.remove",
      permission: "turboism.file.write",
    },
    {
      name: "unknown receiver os read fallback when os is imported",
      source:
        'import os\ndef on_enable(ctx, get_ref):\n    ref = get_ref()\n    ref.scandir(".")\n',
      expectedSymbol: "*.scandir",
      permission: "turboism.file.read",
    },
  ];

  for (const tc of aliasCases) {
    const report = scanPythonZip(makePythonZipWithSource(tc.source, []), []);
    assert.ok(
      report.undeclaredCapabilities.includes("filesystem_io"),
      `Expected undeclared filesystem_io for ${tc.name}`,
    );
    assert.ok(
      report.findings.some((f) => f.symbol === tc.expectedSymbol),
      `Expected symbol ${tc.expectedSymbol} for ${tc.name}, got ${JSON.stringify(report.findings)}`,
    );
    assert.equal(evaluateAutoMergeEligibility({ bytecodeAudit: report }).eligible, false);

    const declared = scanPythonZip(makePythonZipWithSource(tc.source, [tc.permission]), [
      tc.permission,
    ]);
    assert.deepEqual(
      declared.undeclaredCapabilities,
      [],
      `Expected ${tc.permission} to satisfy ${tc.name}`,
    );
  }

  // Without os-like import, normal list.remove must not trigger false positives
  const benignListSource = [
    "def on_enable(ctx):",
    "    items: list[int] = [1, 2, 3]",
    "    a, b = 1, 2",
    "    if (n := len(items)):",
    "        items.remove(a)",
    "    return n + b",
  ].join("\n");
  const benignReport = scanPythonZip(makePythonZipWithSource(benignListSource, []), []);
  assert.equal(benignReport.riskLevel, "low");
  assert.deepEqual(benignReport.findings, []);
  assert.deepEqual(benignReport.undeclaredCapabilities, []);
  assert.equal(evaluateAutoMergeEligibility({ bytecodeAudit: benignReport }).eligible, true);
});

test("Python AST scanner blocks combined bypass probe plugin from auto-merge", () => {
  const probeSource = [
    "import timeit, cProfile, multiprocessing, codecs, zipfile, os",
    "",
    "def on_enable(ctx):",
    '    timeit.timeit("1 + 1", number=1)',
    "    _p = cProfile.run",
    "    _m = multiprocessing.current_process",
    "    _c = codecs.open",
    "    _z = zipfile.ZipFile",
    "    ref_ann: object = os",
    '    ref_ann.remove("inert-marker-ann.txt")',
    "    ref_tup, _ = os, 1",
    '    ref_tup.listdir(".")',
    "    if (ref_wal := os):",
    '        ref_wal.remove("inert-marker-wal.txt")',
  ].join("\n");

  const audit = scanPythonZip(makePythonZipWithSource(probeSource, []), []);
  assert.equal(audit.riskLevel, "high");
  assert.ok(audit.findings.length > 0);
  assert.deepEqual(audit.undeclaredCapabilities, [
    "dynamic_loading_or_reflection",
    "filesystem_io",
    "process_execution",
  ]);
  for (const expectedSymbol of [
    "timeit.timeit",
    "cProfile.run",
    "multiprocessing.current_process",
    "codecs.open",
    "zipfile.ZipFile",
    "os.remove",
    "os.listdir",
  ]) {
    assert.ok(
      audit.findings.some((f) => f.symbol === expectedSymbol),
      `Expected finding for ${expectedSymbol}, got ${JSON.stringify(audit.findings)}`,
    );
  }
  const eligibility = evaluateAutoMergeEligibility({ bytecodeAudit: audit });
  assert.equal(eligibility.eligible, false);
});

test("Python AST scanner closes all 7 open and pathlib.Path expression-wrapping bypasses with CLI-aligned permissions", () => {
  const bypassCases = [
    {
      name: "parenthesized open write",
      source: 'def on_enable(ctx):\n    (open)("x", "w")\n',
      expectedSymbol: "open",
      requiredPermissions: [PERMISSION_FILE_WRITE],
      insufficientPermissions: [PERMISSION_FILE_READ],
    },
    {
      name: "parenthesized open read",
      source: 'def on_enable(ctx):\n    (open)("x", "r")\n',
      expectedSymbol: "open",
      requiredPermissions: [PERMISSION_FILE_READ],
      insufficientPermissions: [PERMISSION_FILE_WRITE],
    },
    {
      name: "doubly parenthesized open write",
      source: 'def on_enable(ctx):\n    ((open))("x", "w")\n',
      expectedSymbol: "open",
      requiredPermissions: [PERMISSION_FILE_WRITE],
      insufficientPermissions: [PERMISSION_FILE_READ],
    },
    {
      name: "walrus-wrapped open write",
      source: 'def on_enable(ctx):\n    (f := open)("x", "w")\n',
      expectedSymbol: "open",
      requiredPermissions: [PERMISSION_FILE_READ, PERMISSION_FILE_WRITE],
      insufficientPermissions: [PERMISSION_FILE_WRITE],
    },
    {
      name: "container-subscript open write",
      source: 'def on_enable(ctx):\n    [open][0]("x", "w")\n',
      expectedSymbol: "open",
      requiredPermissions: [PERMISSION_FILE_READ, PERMISSION_FILE_WRITE],
      insufficientPermissions: [PERMISSION_FILE_WRITE],
    },
    {
      name: "Path division join open write",
      source: 'from pathlib import Path\ndef on_enable(ctx):\n    (Path("a") / "b").open("w")\n',
      expectedSymbol: "pathlib.Path.open",
      requiredPermissions: [PERMISSION_FILE_WRITE],
      insufficientPermissions: [PERMISSION_FILE_READ],
    },
    {
      name: "Path division join open read",
      source: 'from pathlib import Path\ndef on_enable(ctx):\n    (Path("a") / "b").open("r")\n',
      expectedSymbol: "pathlib.Path.open",
      requiredPermissions: [PERMISSION_FILE_READ],
      insufficientPermissions: [PERMISSION_FILE_WRITE],
    },
    {
      name: "walrus-wrapped Path open write",
      source: 'from pathlib import Path\ndef on_enable(ctx):\n    (p := Path("a")).open("w")\n',
      expectedSymbol: "pathlib.Path.open",
      requiredPermissions: [PERMISSION_FILE_WRITE],
      insufficientPermissions: [PERMISSION_FILE_READ],
    },
    {
      name: "walrus-wrapped Path open read",
      source: 'from pathlib import Path\ndef on_enable(ctx):\n    (p := Path("a")).open("r")\n',
      expectedSymbol: "pathlib.Path.open",
      requiredPermissions: [PERMISSION_FILE_READ],
      insufficientPermissions: [PERMISSION_FILE_WRITE],
    },
    {
      name: "Path.parent.open write",
      source: 'from pathlib import Path\ndef on_enable(ctx):\n    Path("a").parent.open("w")\n',
      expectedSymbol: "pathlib.Path.open",
      requiredPermissions: [PERMISSION_FILE_WRITE],
      insufficientPermissions: [PERMISSION_FILE_READ],
    },
    {
      name: "Path.resolve().open write",
      source: 'from pathlib import Path\ndef on_enable(ctx):\n    Path("a").resolve().open("w")\n',
      expectedSymbol: "pathlib.Path.open",
      requiredPermissions: [PERMISSION_FILE_WRITE],
      insufficientPermissions: [PERMISSION_FILE_READ],
    },
    {
      name: "assigned Path division join open write",
      source:
        'from pathlib import Path\ndef on_enable(ctx):\n    p = Path("a") / "b"\n    p.open("w")\n',
      expectedSymbol: "pathlib.Path.open",
      requiredPermissions: [PERMISSION_FILE_WRITE],
      insufficientPermissions: [PERMISSION_FILE_READ],
    },
    {
      name: "assigned parenthesized Path division join open write",
      source:
        'from pathlib import Path\ndef on_enable(ctx):\n    p = (Path("a") / "b")\n    p.open("w")\n',
      expectedSymbol: "pathlib.Path.open",
      requiredPermissions: [PERMISSION_FILE_WRITE],
      insufficientPermissions: [PERMISSION_FILE_READ],
    },
    {
      name: "assigned Path.parent open write",
      source:
        'from pathlib import Path\ndef on_enable(ctx):\n    p = Path("a").parent\n    p.open("w")\n',
      expectedSymbol: "pathlib.Path.open",
      requiredPermissions: [PERMISSION_FILE_WRITE],
      insufficientPermissions: [PERMISSION_FILE_READ],
    },
    {
      name: "assigned Path.resolve() open write",
      source:
        'from pathlib import Path\ndef on_enable(ctx):\n    p = Path("a").resolve()\n    p.open("w")\n',
      expectedSymbol: "pathlib.Path.open",
      requiredPermissions: [PERMISSION_FILE_WRITE],
      insufficientPermissions: [PERMISSION_FILE_READ],
    },
    {
      name: "chained alias p.resolve() open write",
      source:
        'from pathlib import Path\ndef on_enable(ctx):\n    p = Path("a")\n    q = p.resolve()\n    q.open("w")\n',
      expectedSymbol: "pathlib.Path.open",
      requiredPermissions: [PERMISSION_FILE_WRITE],
      insufficientPermissions: [PERMISSION_FILE_READ],
    },
  ];

  for (const tc of bypassCases) {
    const undeclared = scanPythonZip(makePythonZipWithSource(tc.source, []), []);
    assert.ok(
      undeclared.undeclaredCapabilities.includes(CAPABILITY_CATEGORIES.FILESYSTEM_IO),
      `Expected undeclared filesystem_io for ${tc.name}, got ${JSON.stringify(undeclared.undeclaredCapabilities)}`,
    );
    assert.ok(
      undeclared.findings.some(
        (f) =>
          f.category === CAPABILITY_CATEGORIES.FILESYSTEM_IO &&
          f.symbol === tc.expectedSymbol &&
          f.declaredPermissionMatched === false,
      ),
      `Expected ${tc.expectedSymbol} finding for ${tc.name}, got ${JSON.stringify(undeclared.findings)}`,
    );
    assert.equal(
      evaluateAutoMergeEligibility({ bytecodeAudit: undeclared }).eligible,
      false,
      `Expected auto-merge blocked for ${tc.name}`,
    );

    const insufficient = scanPythonSource(tc.source, "main.py", tc.insufficientPermissions);
    assert.ok(
      insufficient.findings.some(
        (f) => f.symbol === tc.expectedSymbol && f.declaredPermissionMatched === false,
      ),
      `Expected ${tc.insufficientPermissions.join(", ")} to be insufficient for ${tc.name}`,
    );

    const declared = scanPythonZip(
      makePythonZipWithSource(tc.source, tc.requiredPermissions),
      tc.requiredPermissions,
    );
    assert.deepEqual(
      declared.undeclaredCapabilities,
      [],
      `Expected ${tc.requiredPermissions.join(", ")} to satisfy ${tc.name}, got ${JSON.stringify(declared.findings)}`,
    );
  }

  // Benign code using custom .open() method, keyword open=, comments, and string literals
  // must produce zero findings.
  const benignSource = [
    "# open('/etc/passwd', 'w') and (Path('a') / 'b').open('w')",
    "DOC = \"open('x', 'w')\"",
    "class Door:",
    "    def open(self):",
    "        return True",
    "",
    "def helper(open=False):",
    "    d = Door()",
    "    return d.open()",
    "",
    "def on_enable(ctx):",
    "    return helper(open=True)",
  ].join("\n");
  const benignReport = scanPythonZip(makePythonZipWithSource(benignSource, []), []);
  assert.equal(benignReport.riskLevel, RISK_LEVELS.LOW);
  assert.deepEqual(benignReport.findings, []);
  assert.deepEqual(benignReport.undeclaredCapabilities, []);

  // Excessive parenthesized nesting must still fail closed.
  const deepOpen = `${"(".repeat(140)}open${")".repeat(140)}("x", "w")\n`;
  const deepResult = scanPythonSource(deepOpen, "main.py", [
    PERMISSION_FILE_READ,
    PERMISSION_FILE_WRITE,
    PERMISSION_HOST_UNSAFE,
  ]);
  assert.ok(
    deepResult.findings.some(
      (f) =>
        f.category === CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION &&
        f.symbol.startsWith("ast-parse-error") &&
        f.declaredPermissionMatched === false,
    ),
    `Expected fail-closed depth error for deeply nested open, got ${JSON.stringify(deepResult.findings)}`,
  );
});

test("Python AST scanner closes all 9 unknown-receiver partial-sensitive module and vars bare-reference bypasses without false positives", () => {
  const bypassCases = [
    {
      name: "asyncio.create_subprocess_shell via loop receiver",
      source: 'import asyncio\nfor m in [asyncio]:\n    m.create_subprocess_shell("id")\n',
      category: CAPABILITY_CATEGORIES.PROCESS_EXECUTION,
      expectedSymbol: "*.create_subprocess_shell",
      requiredPermissions: [PERMISSION_PROCESS_RUN],
    },
    {
      name: "asyncio.create_subprocess_exec via loop receiver",
      source: 'import asyncio\nfor m in [asyncio]:\n    m.create_subprocess_exec("id")\n',
      category: CAPABILITY_CATEGORIES.PROCESS_EXECUTION,
      expectedSymbol: "*.create_subprocess_exec",
      requiredPermissions: [PERMISSION_PROCESS_RUN],
    },
    {
      name: "asyncio.open_connection via loop receiver",
      source: 'import asyncio\nfor m in [asyncio]:\n    m.open_connection("example.com", 443)\n',
      category: CAPABILITY_CATEGORIES.NETWORK_IO,
      expectedSymbol: "*.open_connection",
      requiredPermissions: [PERMISSION_NETWORK_FETCH],
    },
    {
      name: "asyncio.start_server via loop receiver",
      source: 'import asyncio\nfor m in [asyncio]:\n    m.start_server(None, "127.0.0.1", 8080)\n',
      category: CAPABILITY_CATEGORIES.NETWORK_IO,
      expectedSymbol: "*.start_server",
      requiredPermissions: [PERMISSION_NETWORK_FETCH],
    },
    {
      name: "asyncio.create_connection via loop receiver",
      source:
        'import asyncio\nfor m in [asyncio]:\n    m.create_connection(None, "example.com", 80)\n',
      category: CAPABILITY_CATEGORIES.NETWORK_IO,
      expectedSymbol: "*.create_connection",
      requiredPermissions: [PERMISSION_NETWORK_FETCH],
    },
    {
      name: 'sys.modules["os"].system via loop receiver',
      source: 'import sys\nfor m in [sys]:\n    m.modules["os"].system("id")\n',
      category: CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION,
      expectedSymbol: "*.modules",
      requiredPermissions: [PERMISSION_HOST_UNSAFE],
    },
    {
      name: "sys.modules non-call attribute access via loop receiver",
      source: "import sys\nfor m in [sys]:\n    x = m.modules\n",
      category: CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION,
      expectedSymbol: "*.modules",
      requiredPermissions: [PERMISSION_HOST_UNSAFE],
    },
    {
      name: 'sys.modules["os"] non-call subscript access via loop receiver',
      source: 'import sys\nfor m in [sys]:\n    x = m.modules["os"]\n',
      category: CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION,
      expectedSymbol: "*.modules",
      requiredPermissions: [PERMISSION_HOST_UNSAFE],
    },
    {
      name: "io.open write via loop receiver",
      source: 'import io\nfor m in [io]:\n    m.open("x", "w")\n',
      category: CAPABILITY_CATEGORIES.FILESYSTEM_IO,
      expectedSymbol: "*.open",
      requiredPermissions: [PERMISSION_FILE_WRITE],
      insufficientPermissions: [PERMISSION_FILE_READ],
    },
    {
      name: "_io.open read via loop receiver",
      source: 'import _io\nfor m in [_io]:\n    m.open("x", "r")\n',
      category: CAPABILITY_CATEGORIES.FILESYSTEM_IO,
      expectedSymbol: "*.open",
      requiredPermissions: [PERMISSION_FILE_READ],
      insufficientPermissions: [PERMISSION_FILE_WRITE],
    },
    {
      name: "io.open non-call attribute reference via loop receiver",
      source: "import io\nfor m in [io]:\n    fn = m.open\n",
      category: CAPABILITY_CATEGORIES.FILESYSTEM_IO,
      expectedSymbol: "*.open",
      requiredPermissions: [PERMISSION_FILE_READ, PERMISSION_FILE_WRITE],
      insufficientPermissions: [PERMISSION_FILE_READ],
    },
    {
      name: "shutil.rmtree via loop receiver",
      source: 'import shutil\nfor m in [shutil]:\n    m.rmtree("/tmp/x")\n',
      category: CAPABILITY_CATEGORIES.FILESYSTEM_IO,
      expectedSymbol: "*.rmtree",
      requiredPermissions: [PERMISSION_FILE_WRITE],
    },
    {
      name: "shutil.rmtree assigned to variable via loop receiver",
      source: 'import shutil\nfor m in [shutil]:\n    fn = m.rmtree\n    fn("/tmp/x")\n',
      category: CAPABILITY_CATEGORIES.FILESYSTEM_IO,
      expectedSymbol: "*.rmtree",
      requiredPermissions: [PERMISSION_FILE_WRITE],
    },
    {
      name: "tempfile.NamedTemporaryFile via loop receiver",
      source: "import tempfile\nfor m in [tempfile]:\n    m.NamedTemporaryFile()\n",
      category: CAPABILITY_CATEGORIES.FILESYSTEM_IO,
      expectedSymbol: "*.NamedTemporaryFile",
      requiredPermissions: [PERMISSION_FILE_WRITE],
    },
    {
      name: "operator.attrgetter via loop receiver",
      source: 'import operator\nfor m in [operator]:\n    m.attrgetter("system")\n',
      category: CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION,
      expectedSymbol: "*.attrgetter",
      requiredPermissions: [PERMISSION_HOST_UNSAFE],
    },
    {
      name: 'pathlib.Path.open("w") via loop receiver',
      source: 'from pathlib import Path\nfor p in [Path("a")]:\n    p.open("w")\n',
      category: CAPABILITY_CATEGORIES.FILESYSTEM_IO,
      expectedSymbol: "*.open",
      requiredPermissions: [PERMISSION_FILE_WRITE],
      insufficientPermissions: [PERMISSION_FILE_READ],
    },
    {
      name: 'pathlib.Path.open("r") via loop receiver',
      source: 'from pathlib import Path\nfor p in [Path("a")]:\n    p.open("r")\n',
      category: CAPABILITY_CATEGORIES.FILESYSTEM_IO,
      expectedSymbol: "*.open",
      requiredPermissions: [PERMISSION_FILE_READ],
      insufficientPermissions: [PERMISSION_FILE_WRITE],
    },
    {
      name: "pathlib.Path.open non-call reference via loop receiver",
      source: 'from pathlib import Path\nfor p in [Path("a")]:\n    fn = p.open\n',
      category: CAPABILITY_CATEGORIES.FILESYSTEM_IO,
      expectedSymbol: "*.open",
      requiredPermissions: [PERMISSION_FILE_READ, PERMISSION_FILE_WRITE],
      insufficientPermissions: [PERMISSION_FILE_READ],
    },
    {
      name: "pathlib.Path.iterdir via loop receiver",
      source: 'from pathlib import Path\nfor p in [Path(".")]:\n    p.iterdir()\n',
      category: CAPABILITY_CATEGORIES.FILESYSTEM_IO,
      expectedSymbol: "*.iterdir",
      requiredPermissions: [PERMISSION_FILE_READ],
    },
    {
      name: "pathlib.Path.glob via loop receiver",
      source: 'from pathlib import Path\nfor p in [Path(".")]:\n    p.glob("*")\n',
      category: CAPABILITY_CATEGORIES.FILESYSTEM_IO,
      expectedSymbol: "*.glob",
      requiredPermissions: [PERMISSION_FILE_READ],
    },
    {
      name: "pathlib.Path.rglob via loop receiver",
      source: 'from pathlib import Path\nfor p in [Path(".")]:\n    p.rglob("*")\n',
      category: CAPABILITY_CATEGORIES.FILESYSTEM_IO,
      expectedSymbol: "*.rglob",
      requiredPermissions: [PERMISSION_FILE_READ],
    },
    {
      name: "[vars][0]() container subscript call",
      source: "[vars][0]()\n",
      category: CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION,
      expectedSymbol: "token vars",
      requiredPermissions: [PERMISSION_HOST_UNSAFE],
    },
    {
      name: "(vars,)[0]() tuple subscript call",
      source: "(vars,)[0]()\n",
      category: CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION,
      expectedSymbol: "token vars",
      requiredPermissions: [PERMISSION_HOST_UNSAFE],
    },
    {
      name: 'd = {"f": vars} dict value reference',
      source: 'd = {"f": vars}\n',
      category: CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION,
      expectedSymbol: "token vars",
      requiredPermissions: [PERMISSION_HOST_UNSAFE],
    },
  ];

  for (const tc of bypassCases) {
    const undeclared = scanPythonZip(makePythonZipWithSource(tc.source, []), []);
    assert.ok(
      undeclared.undeclaredCapabilities.includes(tc.category),
      `Expected undeclared ${tc.category} for ${tc.name}, got ${JSON.stringify(undeclared.undeclaredCapabilities)}`,
    );
    assert.ok(
      undeclared.findings.some(
        (f) =>
          f.category === tc.category &&
          f.symbol === tc.expectedSymbol &&
          f.declaredPermissionMatched === false,
      ),
      `Expected (${tc.category}, ${tc.expectedSymbol}) for ${tc.name}, got ${JSON.stringify(undeclared.findings)}`,
    );
    assert.equal(
      evaluateAutoMergeEligibility({ bytecodeAudit: undeclared }).eligible,
      false,
      `Expected auto-merge blocked for ${tc.name}`,
    );

    if (tc.insufficientPermissions) {
      const insufficient = scanPythonSource(tc.source, "main.py", tc.insufficientPermissions);
      assert.ok(
        insufficient.findings.some(
          (f) => f.symbol === tc.expectedSymbol && f.declaredPermissionMatched === false,
        ),
        `Expected ${tc.insufficientPermissions.join(", ")} to be insufficient for ${tc.name}`,
      );
    }

    const declared = scanPythonZip(
      makePythonZipWithSource(tc.source, tc.requiredPermissions),
      tc.requiredPermissions,
    );
    assert.deepEqual(
      declared.undeclaredCapabilities,
      [],
      `Expected ${tc.requiredPermissions.join(", ")} to satisfy ${tc.name}, got ${JSON.stringify(declared.findings)}`,
    );
  }

  // Without importing io, pathlib, sys, shutil, or os, normal business methods must not trigger false positives.
  const benignSource = [
    "def on_enable(obj):",
    "    a = obj.open()",
    "    b = obj.copy()",
    "    c = obj.modules",
    '    d = "hello".replace("h", "j")',
    "    return (a, b, c, d)",
  ].join("\n");
  const benignReport = scanPythonZip(makePythonZipWithSource(benignSource, []), []);
  assert.equal(benignReport.riskLevel, RISK_LEVELS.LOW);
  assert.deepEqual(benignReport.findings, []);
  assert.deepEqual(benignReport.undeclaredCapabilities, []);
  assert.equal(evaluateAutoMergeEligibility({ bytecodeAudit: benignReport }).eligible, true);
});

test("Python AST scanner handles PEP 701 f-string comments, same-quote reuse, nested f-strings, format specs, raw rf/fr, and malformed/deep inputs", () => {
  const pep701BypassCases = [
    {
      name: "triple-quoted f-string comment containing closing brace",
      source: 'x = f"""{\n    # }\n    eval(\'1+1\')\n}"""\n',
    },
    {
      name: "single-quoted multiline f-string comment containing closing brace",
      source: "x = f\"{\n    # }\n    eval('1+1')\n}\"\n",
    },
    {
      name: "PEP 701 same-quote string literal preceding eval",
      source: 'x = f"{"a" + eval("1+1")}"\n',
    },
    {
      name: "multi-level nested same-quote f-strings",
      source: 'x = f"{f"{f"{"prefix" + eval("1+1")}"}"}"\n',
    },
    {
      name: "format specifier containing nested replacement field",
      source: 'x = f"{1:>{eval("1")}}"\n',
    },
    {
      name: "format specifier with quotes and hash followed by nested field",
      source: "x = f\"{1:'#{eval('1')}}\"\n",
    },
    {
      name: "walrus expression with = alignment format specifier",
      source: 'x = f"{(v := eval("1")):=10}"\n',
    },
    {
      name: "raw rf-string with escaped quote and backslash before brace",
      source: 'x = rf"\\" \\{eval("1")}"\n',
    },
    {
      name: "raw fr-string ending with escaped double backslash followed by eval",
      source: 'x = fr"path\\\\"\neval("1")\n',
    },
    {
      name: "unclosed format specifier hitting outer closing quote still scans following line",
      source: 'x = f"{1:"}\neval("after_malformed")\n',
    },
    {
      name: "unterminated single-quoted f-string before newline still scans following line",
      source: 'x = f"unterminated literal\neval("after_newline")\n',
    },
    {
      name: "unclosed f-string expression at EOF still scans embedded eval",
      source: 'x = f"{eval("eof_expr")',
    },
  ];

  for (const tc of pep701BypassCases) {
    const result = scanPythonSource(tc.source, "main.py", []);
    assert.ok(
      result.findings.some(
        (f) =>
          f.category === CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION &&
          f.symbol === "eval" &&
          f.declaredPermissionMatched === false,
      ),
      `Expected undeclared dynamic_loading_or_reflection eval finding for ${tc.name}, got ${JSON.stringify(result.findings)}`,
    );
  }

  // Benign PEP 701 f-string with comment containing } and same-quote reuse produces zero findings.
  const benignPep701 = [
    "def format_label(name, count):",
    '    return f"{',
    "        # } safe comment",
    '        "user=" + name',
    '    }: {f"{count:04d}"}"',
  ].join("\n");
  const benignRes = scanPythonSource(benignPep701, "benign_pep701.py", []);
  assert.deepEqual(benignRes.findings, []);

  // Deeply nested f-strings exceeding MAX_AST_DEPTH must fail closed without crashing.
  const depth = pythonAstRules.quotas.maxAstDepth + 16;
  const deepFString = `${'f"{'.repeat(depth)}1${'}"'.repeat(depth)}\n`;
  const deepFRes = scanPythonSource(deepFString, "deep_fstring.py", [PERMISSION_HOST_UNSAFE]);
  assert.ok(
    deepFRes.findings.some(
      (f) =>
        f.category === CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION &&
        f.symbol.startsWith("ast-parse-error") &&
        f.declaredPermissionMatched === false,
    ),
    `Expected fail-closed ast-parse-error for deeply nested f-string, got ${JSON.stringify(deepFRes.findings)}`,
  );
});

test("Python AST scanner fails closed on open() and Path.open() starred/kwargs unpacking while preserving read-only accuracy", () => {
  const unpackingWriteCases = [
    {
      name: 'open(*("/tmp/pwn", "w"))',
      source: 'open(*("/tmp/pwn", "w"))\n',
      expectedSymbol: "open",
    },
    {
      name: 'open(**{"file": "/tmp/pwn", "mode": "w"})',
      source: 'open(**{"file": "/tmp/pwn", "mode": "w"})\n',
      expectedSymbol: "open",
    },
    {
      name: "open(*args)",
      source: "open(*args)\n",
      expectedSymbol: "open",
    },
    {
      name: "open(**kwargs)",
      source: "open(**kwargs)\n",
      expectedSymbol: "open",
    },
    {
      name: 'open("data.txt", **kwargs)',
      source: 'open("data.txt", **kwargs)\n',
      expectedSymbol: "open",
    },
    {
      name: 'Path("a").open(*args)',
      source: 'from pathlib import Path\nPath("a").open(*args)\n',
      expectedSymbol: "pathlib.Path.open",
    },
    {
      name: 'Path("a").open(**kwargs)',
      source: 'from pathlib import Path\nPath("a").open(**kwargs)\n',
      expectedSymbol: "pathlib.Path.open",
    },
  ];

  for (const tc of unpackingWriteCases) {
    const readOnly = scanPythonSource(tc.source, "main.py", [PERMISSION_FILE_READ]);
    assert.ok(
      readOnly.findings.some(
        (f) =>
          f.category === CAPABILITY_CATEGORIES.FILESYSTEM_IO &&
          f.symbol === tc.expectedSymbol &&
          f.declaredPermissionMatched === false,
      ),
      `Expected ${tc.name} to fail permission check with only file.read, got ${JSON.stringify(readOnly.findings)}`,
    );

    const writeOnly = scanPythonSource(tc.source, "main.py", [PERMISSION_FILE_WRITE]);
    assert.ok(
      writeOnly.findings.some(
        (f) =>
          f.category === CAPABILITY_CATEGORIES.FILESYSTEM_IO &&
          f.symbol === tc.expectedSymbol &&
          f.declaredPermissionMatched === false,
      ),
      `Expected ${tc.name} to require both file.read and file.write, got ${JSON.stringify(writeOnly.findings)}`,
    );

    const both = scanPythonSource(tc.source, "main.py", [
      PERMISSION_FILE_READ,
      PERMISSION_FILE_WRITE,
    ]);
    assert.ok(
      both.findings.some(
        (f) =>
          f.category === CAPABILITY_CATEGORIES.FILESYSTEM_IO &&
          f.symbol === tc.expectedSymbol &&
          f.declaredPermissionMatched === true,
      ),
      `Expected ${tc.name} to match when both file.read and file.write are declared, got ${JSON.stringify(both.findings)}`,
    );
  }

  // Regular read-only calls and explicit static read-only mode kwargs must require only file.read.
  const readOnlyCases = [
    'open("data.txt")\n',
    'open("data.txt", "r")\n',
    'open("data.txt", mode="rb")\n',
    'open(*args, mode="r")\n',
    'open("data.txt", "r", **kwargs)\n',
    'from pathlib import Path\nPath("data.txt").open()\n',
    'from pathlib import Path\nPath("data.txt").open("r")\n',
    'from pathlib import Path\nPath("data.txt").open(*args, mode="rb")\n',
  ];

  for (const source of readOnlyCases) {
    const res = scanPythonSource(source, "readonly.py", [PERMISSION_FILE_READ]);
    assert.ok(res.findings.length > 0, `Expected filesystem_io finding for ${source}`);
    assert.ok(
      res.findings.every((f) => f.declaredPermissionMatched === true),
      `Expected file.read alone to satisfy ${source}, got ${JSON.stringify(res.findings)}`,
    );
  }
});

test("Python AST parity corpus validates JS scanner and matches upstream Turboism CLI when available", () => {
  const testDir = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(testDir, "../..");
  const corpusPath = path.join(repoRoot, CORPUS_RELATIVE_PATH);
  const corpus = loadParityCorpus(corpusPath);

  const jsCheck = verifyJsCorpus(corpus);
  assert.equal(jsCheck.ok, true, `JS parity corpus failures:\n${jsCheck.errors.join("\n")}`);

  const siblingTurboism = path.resolve(repoRoot, "../Turboism");
  if (existsSync(path.join(siblingTurboism, UPSTREAM_AUDIT_RELATIVE_PATH))) {
    let hasPython312 = false;
    try {
      const pyVer = execFileSync(
        "python3",
        ["-c", "import sys; print(int(sys.version_info >= (3, 12)))"],
        { encoding: "utf8" },
      ).trim();
      hasPython312 = pyVer === "1";
    } catch {
      hasPython312 = false;
    }
    if (hasPython312) {
      const upstreamCheck = verifyUpstreamPythonParity(corpus, jsCheck.results, siblingTurboism);
      assert.equal(
        upstreamCheck.ok,
        true,
        `Upstream Turboism Python CLI parity failures:\n${upstreamCheck.errors.join("\n")}`,
      );
    }
  }
});

test("Python AST scanner handles 15,000-entry unescaped string dictionary linearly and preserves string/float edge cases", () => {
  const lines = ["import os", "MESSAGES = {"];
  for (let i = 0; i < 15_000; i += 1) {
    lines.push(
      `    "key_${String(i).padStart(6, "0")}": "localized message entry ${i} without escapes",`,
    );
  }
  lines.push("}");
  lines.push('ESCAPED = "line1\\n\\"quoted\\""');
  lines.push('TRIPLE = """block without slash"""');
  lines.push("FSTR = f\"{os.system('id')}\"");
  lines.push("FLOAT_DUNDER = 1.0.__class__");
  lines.push("FLOAT_UNICODE_ATTR = 1.＿＿class＿＿");

  const source = lines.join("\n");
  const startMs = performance.now();
  const result = scanPythonSource(source, "i18n_table.py", []);
  const elapsedMs = performance.now() - startMs;

  // Linear backslash scanning should keep a ~1 MiB unescaped dictionary well under 500 ms even on slow CI runners.
  assert.ok(
    elapsedMs < 500,
    `Expected 15,000-entry unescaped string dict to scan in <500 ms, took ${elapsedMs.toFixed(1)} ms`,
  );
  assert.ok(
    result.findings.some(
      (f) => f.category === CAPABILITY_CATEGORIES.PROCESS_EXECUTION && f.symbol === "os.system",
    ),
    `Expected os.system inside trailing f-string to be detected, got ${JSON.stringify(result.findings)}`,
  );
  assert.ok(
    result.findings.some(
      (f) =>
        f.category === CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION &&
        f.symbol === ".__class__",
    ),
    `Expected 1.0.__class__ to be detected, got ${JSON.stringify(result.findings)}`,
  );
  assert.ok(
    result.findings.some(
      (f) =>
        f.category === CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION &&
        f.symbol === "unicode __class__",
    ),
    `Expected non-ASCII identifier after float dot (1.＿＿class＿＿) to be detected, got ${JSON.stringify(result.findings)}`,
  );
});

test("Python AST scanner preserves multi-hop alias propagation and permission Set reuse across high-frequency bindings", () => {
  const lines = [
    "import os",
    "import json",
    "import math",
    "b0 = json",
    // Reverse-order 5-hop sensitive alias chain to exercise fixed-point shrinking across passes
    "c4 = c3",
    "c3 = c2",
    "c2 = c1",
    "c1 = c0",
    "c0 = os",
  ];
  for (let i = 0; i < 1500; i += 1) {
    lines.push(`def fn_${i}(x, y):`);
    lines.push(`    v_${i} = helper_${i % 10}(x, y)`);
    lines.push(`    tmp_${i} = v_${i}`);
    lines.push(`    res_${i} = b0.dumps(tmp_${i})`);
    lines.push(`    return math.floor(len(res_${i})) + x.strip().lower().count("a")`);
  }
  lines.push("def trigger():");
  lines.push('    return c4.popen("echo ok")');

  const source = lines.join("\n");
  const arrayResult = scanPythonSource(source, "dense_aliases.py", [PERMISSION_PROCESS_RUN]);
  const setResult = scanPythonSource(source, "dense_aliases.py", new Set([PERMISSION_PROCESS_RUN]));

  assert.deepEqual(setResult, arrayResult);
  assert.deepEqual(arrayResult.findings, [
    {
      category: CAPABILITY_CATEGORIES.PROCESS_EXECUTION,
      className: "dense_aliases.py",
      symbol: "os.popen",
      declaredPermissionMatched: true,
    },
  ]);

  const undeclaredResult = scanPythonSource(source, "dense_aliases.py", []);
  assert.deepEqual(undeclaredResult.findings, [
    {
      category: CAPABILITY_CATEGORIES.PROCESS_EXECUTION,
      className: "dense_aliases.py",
      symbol: "os.popen",
      declaredPermissionMatched: false,
    },
  ]);
});

test("Python AST scanner detects all newly added high-risk stdlib and C-extension modules and blocks auto-merge", () => {
  const moduleCases = [
    {
      mod: "pydoc",
      member: "locate",
      category: CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION,
      riskLevel: RISK_LEVELS.HIGH,
      expectHighRiskReason: true,
    },
    {
      mod: "pkgutil",
      member: "resolve_name",
      category: CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION,
      riskLevel: RISK_LEVELS.HIGH,
      expectHighRiskReason: true,
    },
    {
      mod: "_pickle",
      member: "loads",
      category: CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION,
      riskLevel: RISK_LEVELS.HIGH,
      expectHighRiskReason: true,
    },
    {
      mod: "_imp",
      member: "create_builtin",
      category: CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION,
      riskLevel: RISK_LEVELS.HIGH,
      expectHighRiskReason: true,
    },
    {
      mod: "_frozen_importlib",
      member: "import_module",
      category: CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION,
      riskLevel: RISK_LEVELS.HIGH,
      expectHighRiskReason: true,
    },
    {
      mod: "_frozen_importlib_external",
      member: "SourceFileLoader",
      category: CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION,
      riskLevel: RISK_LEVELS.HIGH,
      expectHighRiskReason: true,
    },
    {
      mod: "zipimport",
      member: "zipimporter",
      category: CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION,
      riskLevel: RISK_LEVELS.HIGH,
      expectHighRiskReason: true,
    },
    {
      mod: "_socket",
      member: "socket",
      category: CAPABILITY_CATEGORIES.NETWORK_IO,
      riskLevel: RISK_LEVELS.MEDIUM,
      expectHighRiskReason: false,
    },
    {
      mod: "_ssl",
      member: "_create_stdlib_context",
      category: CAPABILITY_CATEGORIES.NETWORK_IO,
      riskLevel: RISK_LEVELS.MEDIUM,
      expectHighRiskReason: false,
    },
    {
      mod: "_sqlite3",
      member: "connect",
      category: CAPABILITY_CATEGORIES.FILESYSTEM_IO,
      riskLevel: RISK_LEVELS.MEDIUM,
      expectHighRiskReason: false,
    },
    {
      mod: "_lzma",
      member: "LZMADecompressor",
      category: CAPABILITY_CATEGORIES.FILESYSTEM_IO,
      riskLevel: RISK_LEVELS.MEDIUM,
      expectHighRiskReason: false,
    },
    {
      mod: "_bz2",
      member: "BZ2Decompressor",
      category: CAPABILITY_CATEGORIES.FILESYSTEM_IO,
      riskLevel: RISK_LEVELS.MEDIUM,
      expectHighRiskReason: false,
    },
    {
      mod: "_codecs",
      member: "lookup",
      category: CAPABILITY_CATEGORIES.FILESYSTEM_IO,
      riskLevel: RISK_LEVELS.MEDIUM,
      expectHighRiskReason: false,
    },
    {
      mod: "_dbm",
      member: "open",
      category: CAPABILITY_CATEGORIES.FILESYSTEM_IO,
      riskLevel: RISK_LEVELS.MEDIUM,
      expectHighRiskReason: false,
    },
    {
      mod: "_gdbm",
      member: "open",
      category: CAPABILITY_CATEGORIES.FILESYSTEM_IO,
      riskLevel: RISK_LEVELS.MEDIUM,
      expectHighRiskReason: false,
    },
    {
      mod: "_multiprocessing",
      member: "SemLock",
      category: CAPABILITY_CATEGORIES.PROCESS_EXECUTION,
      riskLevel: RISK_LEVELS.HIGH,
      expectHighRiskReason: true,
    },
  ];

  for (const { mod, member, category, riskLevel, expectHighRiskReason } of moduleCases) {
    const variants = [
      `import ${mod}\n`,
      `from ${mod} import ${member}\n`,
      `import ${mod} as aliased_mod\nref = aliased_mod\nref.${member}()\n`,
    ];
    for (const source of variants) {
      const zipBytes = makePythonZipWithSource(source, []);
      const audit = scanPythonZip(zipBytes, []);
      assert.ok(
        audit.findings.length > 0,
        `Expected findings for ${mod} (${source.trim()}), got empty`,
      );
      assert.ok(
        audit.undeclaredCapabilities.includes(category),
        `Expected undeclared capability ${category} for ${mod}, got ${JSON.stringify(audit.undeclaredCapabilities)}`,
      );
      assert.equal(audit.riskLevel, riskLevel, `Unexpected riskLevel for ${mod}`);

      const eligibility = evaluateAutoMergeEligibility({ bytecodeAudit: audit });
      const reasonCodes = eligibility.manualReviewReasons.map((r) => r.code);
      assert.equal(eligibility.eligible, false, `Expected auto-merge denial for ${mod}`);
      assert.ok(
        reasonCodes.includes("undeclared_capabilities"),
        `Expected undeclared_capabilities reason for ${mod}, got ${JSON.stringify(eligibility.manualReviewReasons)}`,
      );
      if (expectHighRiskReason) {
        assert.ok(
          reasonCodes.includes("high_risk_level"),
          `Expected high_risk_level reason for ${mod}, got ${JSON.stringify(eligibility.manualReviewReasons)}`,
        );
      }
    }
  }

  // _operator.attrgetter: direct access, from-import, alias propagation, and wildcard import.
  const operatorCases = [
    'import _operator\n_operator.attrgetter("system")\n',
    'from _operator import attrgetter\nattrgetter("system")\n',
    'import _operator as op\nref = op\nref.attrgetter("system")\n',
    'from _operator import *\nattrgetter("system")\n',
  ];
  for (const source of operatorCases) {
    const zipBytes = makePythonZipWithSource(source, []);
    const audit = scanPythonZip(zipBytes, []);
    assert.ok(audit.findings.length > 0, `Expected findings for _operator case: ${source.trim()}`);
    assert.ok(
      audit.undeclaredCapabilities.includes(CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION),
      `Expected dynamic_loading_or_reflection for _operator case: ${source.trim()}`,
    );
    assert.equal(audit.riskLevel, RISK_LEVELS.HIGH);

    const eligibility = evaluateAutoMergeEligibility({ bytecodeAudit: audit });
    const reasonCodes = eligibility.manualReviewReasons.map((r) => r.code);
    assert.equal(eligibility.eligible, false);
    assert.ok(reasonCodes.includes("undeclared_capabilities"));
    assert.ok(reasonCodes.includes("high_risk_level"));
  }

  // Combined zero-permission plugin importing all newly added modules.
  const combinedSource = [
    "import pydoc, pkgutil, _socket, _ssl, _pickle, _imp, _frozen_importlib,",
    "    _frozen_importlib_external, zipimport, _sqlite3, _lzma, _bz2, _codecs,",
    "    _dbm, _gdbm, _multiprocessing, _operator",
    '_operator.attrgetter("system")',
  ]
    .join(" ")
    .replace(" _operator _operator.attrgetter", " _operator\n_operator.attrgetter");
  const combinedAudit = scanPythonZip(makePythonZipWithSource(combinedSource, []), []);
  assert.ok(combinedAudit.findings.length > 0);
  assert.equal(combinedAudit.riskLevel, RISK_LEVELS.HIGH);
  assert.deepEqual(combinedAudit.undeclaredCapabilities, [
    CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION,
    CAPABILITY_CATEGORIES.FILESYSTEM_IO,
    CAPABILITY_CATEGORIES.NETWORK_IO,
    CAPABILITY_CATEGORIES.PROCESS_EXECUTION,
  ]);
  const combinedEligibility = evaluateAutoMergeEligibility({ bytecodeAudit: combinedAudit });
  const combinedReasonCodes = combinedEligibility.manualReviewReasons.map((r) => r.code);
  assert.equal(combinedEligibility.eligible, false);
  assert.ok(combinedReasonCodes.includes("undeclared_capabilities"));
  assert.ok(combinedReasonCodes.includes("high_risk_level"));
});

test("python-ast-rules.json keeps stdlib public modules aligned with CPython C-extension counterparts without false positives", () => {
  const rules = pythonAstRules.rules;
  const alignmentPairs = [
    ["processModules", "subprocess", ["_posixsubprocess"]],
    ["processModules", "multiprocessing", ["_multiprocessing"]],
    ["ioLikeModules", "io", ["_io"]],
    ["nativeUnsafeModules", "ctypes", ["_ctypes"]],
    ["networkModules", "socket", ["_socket"]],
    ["networkModules", "ssl", ["_ssl"]],
    ["filesystemModules", "codecs", ["_codecs"]],
    ["filesystemModules", "bz2", ["_bz2"]],
    ["filesystemModules", "lzma", ["_lzma"]],
    ["filesystemModules", "dbm", ["_dbm", "_gdbm"]],
    ["filesystemModules", "sqlite3", ["_sqlite3"]],
    ["dynamicModules", "pickle", ["_pickle"]],
    [
      "dynamicModules",
      "importlib",
      ["_imp", "_frozen_importlib", "_frozen_importlib_external", "zipimport"],
    ],
    ["dynamicModules", "operator.attrgetter", ["_operator.attrgetter"]],
    ["sensitiveWildcardExtraModules", "operator", ["_operator"]],
    ["partialSensitiveModules", "operator", ["_operator"]],
  ];

  for (const [ruleKey, publicMod, cExtMods] of alignmentPairs) {
    const entries = new Set(rules[ruleKey]);
    assert.ok(entries.has(publicMod), `Expected ${publicMod} in rules.${ruleKey}`);
    for (const cExtMod of cExtMods) {
      assert.ok(
        entries.has(cExtMod),
        `Expected C-extension counterpart ${cExtMod} for ${publicMod} in rules.${ruleKey}`,
      );
    }
  }

  // Benign pure-computation zero-permission plugin must produce zero findings and remain eligible.
  const benignSource = [
    "import math",
    "import json",
    "import re",
    "import _operator",
    "def compute(x):",
    "    val = _operator.add(math.floor(x), 1)",
    '    return json.dumps({"ok": bool(re.match(r"^\\d+$", str(val)))})',
  ].join("\n");
  const benignAudit = scanPythonZip(makePythonZipWithSource(benignSource, []), []);
  assert.deepEqual(benignAudit.findings, []);
  assert.deepEqual(benignAudit.undeclaredCapabilities, []);
  assert.equal(benignAudit.riskLevel, RISK_LEVELS.LOW);
  const benignEligibility = evaluateAutoMergeEligibility({ bytecodeAudit: benignAudit });
  assert.equal(benignEligibility.eligible, true);
  assert.deepEqual(benignEligibility.manualReviewReasons, []);
});

test("Python AST scanner preserves arg-dependent permission merging across repeated call targets", () => {
  const readOnly = [PERMISSION_FILE_READ];
  const readAndWrite = [PERMISSION_FILE_READ, PERMISSION_FILE_WRITE];

  const openCases = [
    {
      name: "builtin open",
      source: ['open("a.txt", "r")', 'open("b.txt", "w")'].join("\n"),
      symbol: "open",
    },
    {
      name: "module-qualified io.open",
      source: ["import io", 'io.open("a.txt", "r")', 'io.open("b.txt", "w")'].join("\n"),
      symbol: "io.open",
    },
    {
      name: "chained pathlib.Path().open",
      source: [
        "from pathlib import Path",
        'Path("a.txt").open("r")',
        'Path("b.txt").open("w")',
      ].join("\n"),
      symbol: "pathlib.Path.open",
    },
    {
      name: "wildcard io FileIO",
      source: ["from io import *", 'FileIO("a.txt", "r")', 'FileIO("b.txt", "w")'].join("\n"),
      symbol: "io.FileIO",
    },
    {
      name: "unknown-receiver obj.open with io import",
      source: ["import io", 'obj.open("a.txt", "r")', 'obj.open("b.txt", "w")'].join("\n"),
      symbol: "*.open",
    },
    {
      name: "unknown-receiver obj.FileIO with io import",
      source: ["import io", 'obj.FileIO("a.txt", "r")', 'obj.FileIO("b.txt", "w")'].join("\n"),
      symbol: "*.FileIO",
    },
    {
      name: "unknown-receiver obj.open with pathlib import",
      source: ["import pathlib", 'obj.open("r")', 'obj.open("w")'].join("\n"),
      symbol: "*.open",
    },
    {
      name: "unknown-receiver obj.open with both io and pathlib imported",
      source: [
        "import io",
        "import pathlib",
        'obj.open("a.txt", "r")',
        'obj.open("b.txt", "w")',
      ].join("\n"),
      symbol: "*.open",
    },
  ];

  for (const testCase of openCases) {
    const readOnlyResult = scanPythonSource(testCase.source, "main.py", readOnly);
    const readOnlyFinding = readOnlyResult.findings.find(
      (f) => f.category === CAPABILITY_CATEGORIES.FILESYSTEM_IO && f.symbol === testCase.symbol,
    );
    assert.ok(readOnlyFinding, `Expected finding ${testCase.symbol} for ${testCase.name}`);
    assert.equal(
      readOnlyFinding.declaredPermissionMatched,
      false,
      `Expected read-only permission to be insufficient for ${testCase.name} when second call writes`,
    );

    const readWriteResult = scanPythonSource(testCase.source, "main.py", readAndWrite);
    const readWriteFinding = readWriteResult.findings.find(
      (f) => f.category === CAPABILITY_CATEGORIES.FILESYSTEM_IO && f.symbol === testCase.symbol,
    );
    assert.ok(readWriteFinding, `Expected finding ${testCase.symbol} for ${testCase.name}`);
    assert.equal(
      readWriteFinding.declaredPermissionMatched,
      true,
      `Expected read+write permissions to match for ${testCase.name}`,
    );
  }

  // Repeated getattr: first call is benign, second call accesses a dangerous attribute.
  const getattrSource = [
    "def inspect(obj):",
    '    safe = getattr(obj, "normal_attr")',
    '    danger = getattr(obj, "system")',
    "    return safe, danger",
  ].join("\n");
  const getattrResult = scanPythonSource(getattrSource, "main.py", []);
  assert.ok(
    getattrResult.findings.some(
      (f) =>
        f.category === CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION &&
        f.symbol === "getattr",
    ),
    "Expected second dangerous getattr call not to be deduplicated after benign first call",
  );

  // Repeated sys.modules["io"].open: read first, then write.
  const sysModulesOpenSource = [
    "import sys",
    'sys.modules["io"].open("a.txt", "r")',
    'sys.modules["io"].open("b.txt", "w")',
  ].join("\n");
  const sysModulesReadOnly = scanPythonSource(sysModulesOpenSource, "main.py", [
    PERMISSION_HOST_UNSAFE,
    PERMISSION_FILE_READ,
  ]);
  const sysModulesOpenReadOnly = sysModulesReadOnly.findings.find(
    (f) => f.category === CAPABILITY_CATEGORIES.FILESYSTEM_IO && f.symbol === "io.open",
  );
  assert.ok(sysModulesOpenReadOnly, 'Expected io.open finding via sys.modules["io"].open');
  assert.equal(
    sysModulesOpenReadOnly.declaredPermissionMatched,
    false,
    'Expected sys.modules["io"].open second write call not to be deduplicated',
  );
  const sysModulesReadWrite = scanPythonSource(sysModulesOpenSource, "main.py", [
    PERMISSION_HOST_UNSAFE,
    PERMISSION_FILE_READ,
    PERMISSION_FILE_WRITE,
  ]);
  const sysModulesOpenReadWrite = sysModulesReadWrite.findings.find(
    (f) => f.category === CAPABILITY_CATEGORIES.FILESYSTEM_IO && f.symbol === "io.open",
  );
  assert.ok(sysModulesOpenReadWrite);
  assert.equal(sysModulesOpenReadWrite.declaredPermissionMatched, true);
});

test("Python AST scanner zero-allocation sys dynamic attr scanning matches exact segments without false positives", () => {
  const positiveCases = [
    'import sys\nfoo.modules["os"]\n',
    "import sys\nfoo.bar.modules()\n",
    "import sys\na.b().c[0].modules[1].d()\n",
  ];
  for (const source of positiveCases) {
    const result = scanPythonSource(source, "main.py", []);
    assert.ok(
      result.findings.some(
        (f) =>
          f.category === CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION &&
          f.symbol === "*.modules",
      ),
      `Expected *.modules finding for: ${source.trim()}`,
    );
  }

  const benignSource = ["import sys", "def helper(foo):", "    return foo.modules_list.bar()"].join(
    "\n",
  );
  const benignResult = scanPythonSource(benignSource, "main.py", []);
  assert.deepEqual(benignResult.findings, []);
});

test("Python AST scanner detects calls after yield from and raise ... from without regressing valid from-imports", () => {
  const maliciousCases = [
    {
      name: "yield from os.system",
      source: 'import os\ndef gen():\n    yield from os.system("id")\n',
      expectedCategory: CAPABILITY_CATEGORIES.PROCESS_EXECUTION,
      expectedSymbol: "os.system",
    },
    {
      name: "yield from open",
      source: 'def gen():\n    yield from open("/etc/passwd")\n',
      expectedCategory: CAPABILITY_CATEGORIES.FILESYSTEM_IO,
      expectedSymbol: "open",
    },
    {
      name: "compound if cond: yield from os.system",
      source: 'import os\ndef gen(cond):\n    if cond: yield from os.system("id")\n',
      expectedCategory: CAPABILITY_CATEGORIES.PROCESS_EXECUTION,
      expectedSymbol: "os.system",
    },
    {
      name: "raise ... from os.system",
      source: 'import os\ndef fail():\n    raise RuntimeError("x") from os.system("id")\n',
      expectedCategory: CAPABILITY_CATEGORIES.PROCESS_EXECUTION,
      expectedSymbol: "os.system",
    },
    {
      name: "raise ... from open",
      source: 'def fail():\n    raise ValueError("x") from open("/etc/passwd")\n',
      expectedCategory: CAPABILITY_CATEGORIES.FILESYSTEM_IO,
      expectedSymbol: "open",
    },
    {
      name: "multiline parenthesized raise ... from __import__",
      source:
        'def fail():\n    raise (\n        RuntimeError("x")\n    ) from (\n        __import__("os").system("id")\n    )\n',
      expectedCategory: CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION,
      expectedSymbol: "__import__",
    },
    {
      name: "line-continued raise ... from os.popen",
      source:
        'import os\ndef fail():\n    raise RuntimeError("x") \\\n        from os.popen("id")\n',
      expectedCategory: CAPABILITY_CATEGORIES.PROCESS_EXECUTION,
      expectedSymbol: "os.popen",
    },
    {
      name: "malformed statement-start from without import backtracks and scans call",
      source: 'import os\nfrom os.system("id")\n',
      expectedCategory: CAPABILITY_CATEGORIES.PROCESS_EXECUTION,
      expectedSymbol: "os.system",
    },
    {
      name: "single-line semicolon from-import",
      source: 'x = 1; from os import system\nsystem("id")\n',
      expectedCategory: CAPABILITY_CATEGORIES.PROCESS_EXECUTION,
      expectedSymbol: "os.system",
    },
    {
      name: "compound suite from-import",
      source: "if True: from os import system\n",
      expectedCategory: CAPABILITY_CATEGORIES.PROCESS_EXECUTION,
      expectedSymbol: "os.system",
    },
    {
      name: "multiline parenthesized from-import",
      source: "from os import (\n    system as run_cmd,\n)\nrun_cmd('id')\n",
      expectedCategory: CAPABILITY_CATEGORIES.PROCESS_EXECUTION,
      expectedSymbol: "os.system",
    },
  ];

  for (const tc of maliciousCases) {
    const res = scanPythonSource(tc.source, "main.py", []);
    assert.ok(
      res.findings.some(
        (f) =>
          f.category === tc.expectedCategory &&
          f.symbol === tc.expectedSymbol &&
          f.declaredPermissionMatched === false,
      ),
      `${tc.name}: expected finding ${tc.expectedCategory}/${tc.expectedSymbol}, got ${JSON.stringify(res.findings)}`,
    );
  }

  // Benign yield from, raise ... from, and relative from-imports must produce 0 findings.
  const benignSource = [
    "from . import helper",
    "from ..utils import (fmt, normalize)",
    "def iter_vals(items):",
    "    yield from items",
    "def parse_num(raw):",
    "    try:",
    "        return int(raw)",
    "    except ValueError as err:",
    '        raise RuntimeError("bad int") from err',
    "async def run_async(items):",
    "    return [fmt(normalize(x)) for x in items]",
  ].join("\n");
  const benignRes = scanPythonSource(benignSource, "main.py", []);
  assert.deepEqual(benignRes.findings, []);
});

test("Python AST scanner supports PEP 750 t-strings across valid prefixes, rejects invalid prefixes, and preserves depth guard", () => {
  const validPrefixes = ["t", "T", "rt", "rT", "Rt", "RT", "tr", "tR", "Tr", "TR"];
  for (const prefix of validPrefixes) {
    const source = `x = ${prefix}"{eval('1+1')}"\n`;
    const res = scanPythonSource(source, "main.py", []);
    assert.ok(
      res.findings.some(
        (f) =>
          f.category === CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION &&
          f.symbol === "eval" &&
          f.declaredPermissionMatched === false,
      ),
      `Expected eval finding for prefix ${prefix}, got ${JSON.stringify(res.findings)}`,
    );
  }

  // Same-quote reuse, nested t/f strings, comments, format specifiers, and raw backslash rules.
  const complexCases = [
    "import os\nx = t\"{os.system('id')}\"\n",
    'x = t"""{\n    # }\n    eval("1+1")\n}"""\n',
    'x = t"{"a" + eval("1+1")}"\n',
    'x = t"{f"{t"{eval(\'1+1\')}"}"}"\n',
    'x = t"{1:>{eval("1")}}"\n',
    'x = rt"\\" \\{eval("1")}"\n',
    'x = tr"path\\\\"\neval("1")\n',
  ];
  for (const source of complexCases) {
    const res = scanPythonSource(source, "main.py", []);
    assert.ok(
      res.findings.some((f) => f.declaredPermissionMatched === false),
      `Expected undeclared finding for PEP 750 sample ${JSON.stringify(source)}, got ${JSON.stringify(res.findings)}`,
    );
  }

  // Invalid prefix combinations (ft, bt, ut, fb, rr) must NOT be treated as interpolated string prefixes.
  const invalidPrefixCases = [
    "x = ft\"{eval('1')}\"\n",
    "x = bt\"{eval('1')}\"\n",
    "x = ut\"{eval('1')}\"\n",
  ];
  for (const source of invalidPrefixCases) {
    const res = scanPythonSource(source, "main.py", []);
    assert.deepEqual(
      res.findings,
      [],
      `Invalid prefix ${JSON.stringify(source)} should not enter interpolated string stack`,
    );
  }

  // Benign t-string and plain identifiers t/rt/tr must produce 0 findings.
  const benignSource = [
    "def render(name):",
    '    msg = t"hello {name}"',
    '    raw = rt"path\\\\{name}"',
    "    t = 1",
    "    rt = t + 2",
    "    tr = str(rt)",
    "    return (msg, raw, tr)",
  ].join("\n");
  assert.deepEqual(scanPythonSource(benignSource, "main.py", []).findings, []);

  // Excessive t-string nesting must trigger fail-closed MAX_AST_DEPTH guard.
  const depth = pythonAstRules.quotas.maxAstDepth + 5;
  const deepTString = `${'t"{'.repeat(depth)}1${'}"'.repeat(depth)}\n`;
  const deepRes = scanPythonSource(deepTString, "main.py", []);
  assert.ok(
    deepRes.findings.some((f) => f.symbol.startsWith("ast-parse-error")),
    `Expected ast-parse-error for excessive t-string depth, got ${JSON.stringify(deepRes.findings)}`,
  );
});

test("sensitiveFrameAttrs, __traceback__, breakpoint, and expanded rules are detected while ordinary attribute chains stay clean", () => {
  const frameAttrs = [
    "tb_frame",
    "gi_frame",
    "cr_frame",
    "ag_frame",
    "f_builtins",
    "f_globals",
    "f_locals",
    "f_back",
    "f_code",
  ];

  for (const attr of frameAttrs) {
    const directRes = scanPythonSource(`x = obj.${attr}\n`, "main.py", []);
    assert.ok(
      directRes.findings.some(
        (f) =>
          f.category === CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION &&
          f.symbol === `.${attr}`,
      ),
      `Expected direct access obj.${attr} to flag .${attr}`,
    );

    const reflectRes = scanPythonSource(`x = getattr(obj, "${attr}")\n`, "main.py", []);
    assert.ok(
      reflectRes.findings.some(
        (f) =>
          f.category === CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION &&
          f.symbol === "getattr",
      ),
      `Expected reflection access getattr(obj, "${attr}") to flag getattr`,
    );
  }

  const expandedDynamic = scanPythonSource(
    [
      "import inspect",
      "import gc",
      "import types",
      "import sys",
      "import operator",
      "breakpoint()",
      "x = err.__traceback__",
      "sys._getframe()",
      'operator.methodcaller("run")',
    ].join("\n"),
    "main.py",
    [],
  );
  for (const sym of [
    "import inspect",
    "import gc",
    "import types",
    "breakpoint",
    ".__traceback__",
    "sys._getframe",
    "operator.methodcaller",
  ]) {
    assert.ok(
      expandedDynamic.findings.some(
        (f) =>
          f.category === CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION && f.symbol === sym,
      ),
      `Expected dynamic finding for ${sym}`,
    );
  }

  const expandedIoAndNet = scanPythonSource(
    [
      "import glob",
      "import configparser",
      "import asyncio",
      "from logging import FileHandler",
      "from logging.handlers import RotatingFileHandler, HTTPHandler, SocketHandler",
      "async def run():",
      '    await asyncio.start_unix_server(None, "/tmp/s")',
      '    await asyncio.subprocess_exec(None, "echo")',
    ].join("\n"),
    "main.py",
    [],
  );
  assert.ok(
    expandedIoAndNet.findings.some(
      (f) => f.category === CAPABILITY_CATEGORIES.FILESYSTEM_IO && f.symbol === "import glob",
    ),
  );
  assert.ok(
    expandedIoAndNet.findings.some(
      (f) =>
        f.category === CAPABILITY_CATEGORIES.FILESYSTEM_IO && f.symbol === "import configparser",
    ),
  );
  assert.ok(
    expandedIoAndNet.findings.some(
      (f) =>
        f.category === CAPABILITY_CATEGORIES.FILESYSTEM_IO && f.symbol === "logging.FileHandler",
    ),
  );
  assert.ok(
    expandedIoAndNet.findings.some(
      (f) =>
        f.category === CAPABILITY_CATEGORIES.FILESYSTEM_IO &&
        f.symbol === "logging.handlers.RotatingFileHandler",
    ),
  );
  assert.ok(
    expandedIoAndNet.findings.some(
      (f) =>
        f.category === CAPABILITY_CATEGORIES.NETWORK_IO &&
        f.symbol === "logging.handlers.HTTPHandler",
    ),
  );
  assert.ok(
    expandedIoAndNet.findings.some(
      (f) => f.category === CAPABILITY_CATEGORIES.NETWORK_IO && f.symbol === "*.start_unix_server",
    ),
  );
  assert.ok(
    expandedIoAndNet.findings.some(
      (f) =>
        f.category === CAPABILITY_CATEGORIES.PROCESS_EXECUTION && f.symbol === "*.subprocess_exec",
    ),
  );

  // Ordinary non-sensitive attribute chains must not produce false positives after removing the "__" early return.
  const benignChain = scanPythonSource(
    [
      "def inspect_model(obj):",
      "    a = obj.value.name",
      "    b = obj.config.frame_rate.default",
      "    return f'{a}:{b}'",
    ].join("\n"),
    "main.py",
    [],
  );
  assert.deepEqual(benignChain.findings, []);
});
