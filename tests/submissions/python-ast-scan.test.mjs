import assert from "node:assert/strict";
import test from "node:test";
import { makeZip } from "../catalog-v2/fixtures.mjs";
import { scanPythonSource, scanPythonZip } from "../../lib/submissions/python-ast-scan.mjs";
import { finalizeCapabilityFindings } from "../../lib/submissions/capability-scoring.mjs";
import { formatBytecodeAuditMarkdown } from "../../lib/submissions/bytecode-scan.mjs";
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
