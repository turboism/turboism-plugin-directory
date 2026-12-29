import test from "node:test";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { makeZip } from "../catalog-v2/fixtures.mjs";
import {
  CAPABILITY_RULES,
  EXACT_CAPABILITY_RULES_BY_OWNER,
  PREFIX_CAPABILITY_RULES,
  scanClassBytes,
  scanJarBytecode,
  scanJarBytecodeAsync,
} from "../../lib/submissions/bytecode-scan.mjs";
import { scanPythonZip, scanPythonZipAsync } from "../../lib/submissions/python-ast-scan.mjs";
import {
  runSubmissionPreflight,
  runSubmissionPreflightAsync,
} from "../../lib/submissions/preflight.mjs";
import { OWNERSHIP_FORMAT, OWNERSHIP_SCHEMA_VERSION } from "../../lib/submissions/ownership.mjs";
import { createParsedArchiveContext } from "../../lib/zip/archive-reader.mjs";

const REPO_URL = "https://github.com/acme/async-scan-plugin";
const SOURCE_REV = "b".repeat(40);
const PUBLISHED_AT = "2026-10-01T12:00:00Z";

function buildSyntheticClassBytes({
  thisClass = "com/acme/plugin/SamplePlugin",
  superClass = "java/lang/Object",
  methodRefs = [],
  classRefs = [],
  nativeMethodName = null,
} = {}) {
  const cpEntries = [];
  const addEntry = (buf) => {
    cpEntries.push(buf);
    return cpEntries.length;
  };
  const addUtf8 = (text) => {
    const strBuf = Buffer.from(text, "utf8");
    const header = Buffer.alloc(3);
    header.writeUInt8(1, 0);
    header.writeUInt16BE(strBuf.byteLength, 1);
    return addEntry(Buffer.concat([header, strBuf]));
  };
  const addClass = (internalName) => {
    const nameIdx = addUtf8(internalName);
    const buf = Buffer.alloc(3);
    buf.writeUInt8(7, 0);
    buf.writeUInt16BE(nameIdx, 1);
    return addEntry(buf);
  };
  const addNameAndType = (name, descriptor) => {
    const nameIdx = addUtf8(name);
    const descIdx = addUtf8(descriptor);
    const buf = Buffer.alloc(5);
    buf.writeUInt8(12, 0);
    buf.writeUInt16BE(nameIdx, 1);
    buf.writeUInt16BE(descIdx, 3);
    return addEntry(buf);
  };
  const addMethodRef = (owner, name, descriptor) => {
    const classIdx = addClass(owner);
    const natIdx = addNameAndType(name, descriptor);
    const buf = Buffer.alloc(5);
    buf.writeUInt8(10, 0);
    buf.writeUInt16BE(classIdx, 1);
    buf.writeUInt16BE(natIdx, 3);
    return addEntry(buf);
  };

  const thisClassIdx = addClass(thisClass);
  const superClassIdx = addClass(superClass);

  for (const ref of methodRefs) {
    addMethodRef(ref.owner, ref.name, ref.descriptor ?? "()V");
  }
  for (const internalName of classRefs) {
    addClass(internalName);
  }

  let nativeNameIdx = 0;
  let nativeDescIdx = 0;
  if (nativeMethodName) {
    nativeNameIdx = addUtf8(nativeMethodName);
    nativeDescIdx = addUtf8("()V");
  }

  const cpCount = cpEntries.length + 1;
  const header = Buffer.alloc(10);
  header.writeUInt32BE(0xcafebabe, 0);
  header.writeUInt16BE(0, 4);
  header.writeUInt16BE(65, 6);
  header.writeUInt16BE(cpCount, 8);

  const afterCp = Buffer.alloc(10);
  afterCp.writeUInt16BE(0x0021, 0);
  afterCp.writeUInt16BE(thisClassIdx, 2);
  afterCp.writeUInt16BE(superClassIdx, 4);
  afterCp.writeUInt16BE(0, 6); // interfaces_count
  afterCp.writeUInt16BE(0, 8); // fields_count

  let methodsBuf;
  if (nativeMethodName) {
    methodsBuf = Buffer.alloc(10);
    methodsBuf.writeUInt16BE(1, 0); // methods_count
    methodsBuf.writeUInt16BE(0x0101, 2); // ACC_PUBLIC | ACC_NATIVE
    methodsBuf.writeUInt16BE(nativeNameIdx, 4);
    methodsBuf.writeUInt16BE(nativeDescIdx, 6);
    methodsBuf.writeUInt16BE(0, 8); // attributes_count
  } else {
    methodsBuf = Buffer.alloc(2);
    methodsBuf.writeUInt16BE(0, 0);
  }

  const classAttrs = Buffer.alloc(2);
  classAttrs.writeUInt16BE(0, 0);

  return Buffer.concat([header, ...cpEntries, afterCp, methodsBuf, classAttrs]);
}

test("EXACT_CAPABILITY_RULES_BY_OWNER and PREFIX_CAPABILITY_RULES partition all 43 CAPABILITY_RULES and match identically", () => {
  assert.equal(CAPABILITY_RULES.length, 43);
  assert.equal(PREFIX_CAPABILITY_RULES.length, 5);
  assert.equal(Object.isFrozen(PREFIX_CAPABILITY_RULES), true);

  let exactCount = 0;
  const indexedRules = [];
  for (const [owner, rules] of EXACT_CAPABILITY_RULES_BY_OWNER.entries()) {
    assert.equal(Object.isFrozen(rules), true);
    for (const rule of rules) {
      assert.equal(rule.matchType, "exact");
      assert.equal(rule.owner, owner);
      exactCount += 1;
      indexedRules.push(rule);
    }
  }
  assert.equal(exactCount, 38);
  for (const rule of PREFIX_CAPABILITY_RULES) {
    assert.equal(rule.matchType, "prefix");
    indexedRules.push(rule);
  }
  assert.equal(indexedRules.length, CAPABILITY_RULES.length);
  for (const rule of CAPABILITY_RULES) {
    assert.equal(indexedRules.includes(rule), true);
  }

  // Verify exact, multi-rule exact (java/awt/Desktop), descriptor-filtered, prefix, and class-only rules
  const classBytes = buildSyntheticClassBytes({
    thisClass: "com/acme/plugin/RuleMatrix",
    methodRefs: [
      {
        owner: "java/lang/Runtime",
        name: "exec",
        descriptor: "(Ljava/lang/String;)Ljava/lang/Process;",
      },
      { owner: "java/awt/Desktop", name: "open", descriptor: "(Ljava/io/File;)V" },
      { owner: "java/awt/Desktop", name: "browse", descriptor: "(Ljava/net/URI;)V" },
      { owner: "java/awt/Desktop", name: "moveToTrash", descriptor: "(Ljava/io/File;)Z" },
      {
        owner: "java/net/http/HttpClient",
        name: "newHttpClient",
        descriptor: "()Ljava/net/http/HttpClient;",
      },
      {
        owner: "javax/net/ssl/SSLContext",
        name: "getDefault",
        descriptor: "()Ljavax/net/ssl/SSLContext;",
      },
      {
        owner: "java/lang/foreign/Linker",
        name: "nativeLinker",
        descriptor: "()Ljava/lang/foreign/Linker;",
      },
      {
        owner: "java/lang/reflect/Method",
        name: "invoke",
        descriptor: "(Ljava/lang/Object;[Ljava/lang/Object;)Ljava/lang/Object;",
      },
      { owner: "javax/script/ScriptEngineManager", name: "<init>", descriptor: "()V" },
      { owner: "java/util/Scanner", name: "<init>", descriptor: "(Ljava/io/File;)V" },
      { owner: "java/util/Scanner", name: "<init>", descriptor: "(Ljava/lang/String;)V" },
      { owner: "java/io/PrintWriter", name: "<init>", descriptor: "(Ljava/lang/String;)V" },
      {
        owner: "java/nio/file/Files",
        name: "writeString",
        descriptor: "(Ljava/nio/file/Path;Ljava/lang/CharSequence;)Ljava/nio/file/Path;",
      },
    ],
    classRefs: ["java/net/Socket", "sun/misc/Unsafe"],
    nativeMethodName: "nativeHook",
  });

  const scanned = scanClassBytes(classBytes, "com/acme/plugin/RuleMatrix.class", [
    "turboism.network.fetch",
  ]);

  const symbols = new Set(
    scanned.findings.map((f) => `${f.category}:${f.symbol}:${f.declaredPermissionMatched}`),
  );
  assert.equal(symbols.has("process_execution:java/lang/Runtime.exec:false"), true);
  assert.equal(symbols.has("process_execution:java/awt/Desktop.open:false"), true);
  assert.equal(symbols.has("network_io:java/awt/Desktop.browse:true"), true);
  assert.equal(symbols.has("filesystem_io:java/awt/Desktop.moveToTrash:false"), true);
  assert.equal(symbols.has("network_io:java/net/http/HttpClient.newHttpClient:true"), true);
  assert.equal(symbols.has("network_io:javax/net/ssl/SSLContext.getDefault:true"), true);
  assert.equal(symbols.has("native_or_unsafe:java/lang/foreign/Linker.nativeLinker:false"), true);
  assert.equal(
    symbols.has("dynamic_loading_or_reflection:java/lang/reflect/Method.invoke:false"),
    true,
  );
  assert.equal(
    symbols.has("dynamic_loading_or_reflection:javax/script/ScriptEngineManager.<init>:false"),
    true,
  );
  assert.equal(symbols.has("filesystem_io:java/util/Scanner.<init>:false"), true);
  assert.equal(symbols.has("filesystem_io:java/io/PrintWriter.<init>:false"), true);
  assert.equal(symbols.has("filesystem_io:java/nio/file/Files.writeString:false"), true);
  assert.equal(symbols.has("network_io:java/net/Socket:true"), true);
  assert.equal(symbols.has("native_or_unsafe:sun/misc/Unsafe:false"), true);
  assert.equal(
    symbols.has("native_or_unsafe:com/acme/plugin/RuleMatrix.nativeHook()V:false"),
    true,
  );
});

test("scanJarBytecodeAsync and scanPythonZipAsync produce field-for-field identical reports and errors to sync versions", async () => {
  const jarBytes = makeZip([
    {
      name: "com/acme/plugin/A.class",
      data: buildSyntheticClassBytes({
        thisClass: "com/acme/plugin/A",
        methodRefs: [
          { owner: "java/net/http/HttpClient", name: "newHttpClient" },
          { owner: "java/nio/file/Files", name: "readString" },
        ],
      }),
      method: 8,
    },
    {
      name: "com/acme/plugin/B.class",
      data: buildSyntheticClassBytes({
        thisClass: "com/acme/plugin/B",
        methodRefs: [{ owner: "java/lang/ProcessBuilder", name: "start" }],
      }),
      method: 8,
    },
  ]);

  const perms = [{ id: "turboism.network.fetch" }];
  const syncJarReport = scanJarBytecode(jarBytes, perms);
  const asyncJarReport = await scanJarBytecodeAsync(jarBytes, perms);
  assert.deepEqual(asyncJarReport, syncJarReport);

  // Also test with shared ParsedArchiveContext
  const jarCtx = createParsedArchiveContext(jarBytes);
  const asyncCtxJarReport = await scanJarBytecodeAsync(jarCtx, perms);
  assert.deepEqual(asyncCtxJarReport, syncJarReport);

  const pyZipBytes = makeZip([
    {
      name: "plugin.json",
      data: JSON.stringify({
        id: "com.acme.pyasync",
        name: "Py Async",
        version: "1.0.0",
        language: "python",
        entry: "main.py",
        python: { vendorDir: "vendor" },
      }),
      method: 8,
    },
    {
      name: "main.py",
      data: "import subprocess\nimport urllib.request\nsubprocess.run(['echo', 'hi'])\n",
      method: 8,
    },
    {
      name: "vendor/helper.py",
      data: "import os\nos.remove('tmp.txt')\n",
      method: 8,
    },
    {
      name: "vendor/native_ext.so",
      data: Buffer.from([0x7f, 0x45, 0x4c, 0x46]),
      method: 8,
    },
  ]);

  const syncPyReport = scanPythonZip(pyZipBytes, perms);
  const asyncPyReport = await scanPythonZipAsync(pyZipBytes, perms);
  assert.deepEqual(asyncPyReport, syncPyReport);
  assert.equal(asyncPyReport.vendoredFileCount, 1);
  assert.deepEqual(asyncPyReport.nativeExtensionFiles, ["vendor/native_ext.so"]);
});

test("runSubmissionPreflightAsync returns identical manifests to runSubmissionPreflight for Java JAR and Python ZIP", async () => {
  const javaDescriptor = {
    format: "turboism.plugin.meta",
    schemaVersion: 3,
    id: "com.acme.async-java",
    name: "Async Java Plugin",
    version: "1.0.0",
    description: "Tests async preflight parity for Java JARs.",
    category: "workflow",
    tags: ["async", "java"],
    license: "MIT",
    authors: [{ name: "Acme Dev" }],
    turboismApi: "[0.67.0,)",
    entrypoints: ["com.acme.asyncjava.MainPlugin"],
    permissions: [{ id: "turboism.network.fetch", scope: "user", reason: "Fetch data" }],
  };
  const javaJar = makeZip([
    { name: "META-INF/MANIFEST.MF", data: "Manifest-Version: 1.0\r\n\r\n", method: 8 },
    { name: "META-INF/turboism/plugin.json", data: JSON.stringify(javaDescriptor), method: 8 },
    {
      name: "com/acme/asyncjava/MainPlugin.class",
      data: buildSyntheticClassBytes({
        thisClass: "com/acme/asyncjava/MainPlugin",
        methodRefs: [{ owner: "java/net/http/HttpClient", name: "newHttpClient" }],
      }),
      method: 8,
    },
  ]);

  const commonArgs = {
    slug: "acme-async-java",
    assetFileName: "async-java-1.0.0.jar",
    artifactUrl: `${REPO_URL}/releases/download/v1.0.0/async-java-1.0.0.jar`,
    releaseUrl: `${REPO_URL}/releases/tag/v1.0.0`,
    publishedAt: PUBLISHED_AT,
    sourceRevision: SOURCE_REV,
    submitter: {
      githubId: 42,
      login: "acme-dev",
      name: "Acme Dev",
      verificationReason: "repo_owner",
    },
    repository: {
      id: 9001,
      url: REPO_URL,
      releaseTag: "v1.0.0",
      fullName: "acme/async-scan-plugin",
    },
    catalog: { plugins: [] },
    ownership: { format: OWNERSHIP_FORMAT, schemaVersion: OWNERSHIP_SCHEMA_VERSION, claims: {} },
  };

  const syncJava = runSubmissionPreflight({ ...commonArgs, jarPathOrBytes: javaJar });
  const asyncJava = await runSubmissionPreflightAsync({ ...commonArgs, jarPathOrBytes: javaJar });
  assert.equal(syncJava.ok, true, JSON.stringify(syncJava));
  assert.deepEqual(asyncJava, syncJava);

  const pyDescriptor = {
    format: "turboism.plugin.meta",
    schemaVersion: 3,
    id: "com.acme.async-py",
    name: "Async Python Plugin",
    version: "1.0.0",
    description: "Tests async preflight parity for Python ZIPs.",
    language: "python",
    entry: "main.py",
    category: "workflow",
    tags: ["python", "async"],
    license: "MIT",
    authors: [{ name: "Acme Dev" }],
    turboismApi: "[0.67.0,)",
    environment: { requiresCubism: false },
    permissions: [{ id: "turboism.network.fetch", scope: "user", reason: "Fetch data" }],
  };
  const pyZip = makeZip([
    { name: "plugin.json", data: JSON.stringify(pyDescriptor), method: 8 },
    {
      name: "main.py",
      data: "import urllib.request\n\ndef run():\n    return urllib.request.urlopen('https://example.com')\n",
      method: 8,
    },
  ]);

  const pyArgs = {
    ...commonArgs,
    slug: "acme-async-py",
    assetFileName: "async-py-1.0.0.zip",
    artifactUrl: `${REPO_URL}/releases/download/v1.0.0/async-py-1.0.0.zip`,
    jarPathOrBytes: pyZip,
  };
  const syncPy = runSubmissionPreflight(pyArgs);
  const asyncPy = await runSubmissionPreflightAsync(pyArgs);
  assert.equal(syncPy.ok, true, JSON.stringify(syncPy));
  assert.deepEqual(asyncPy, syncPy);
});

test("scanJarBytecodeAsync (300 .class) and scanPythonZipAsync (150 .py) yield to 10ms timers before completion", async () => {
  const classEntries = [];
  for (let i = 0; i < 300; i += 1) {
    const methodRefs = [];
    for (let m = 0; m < 40; m += 1) {
      methodRefs.push({
        owner: `com/acme/util/Helper${m % 10}`,
        name: `step${m}`,
        descriptor: "(I)I",
      });
    }
    methodRefs.push({ owner: "java/net/http/HttpClient", name: "newHttpClient" });
    classEntries.push({
      name: `com/acme/bench/Worker${i}.class`,
      data: buildSyntheticClassBytes({
        thisClass: `com/acme/bench/Worker${i}`,
        methodRefs,
      }),
      method: 8,
    });
  }
  const largeJar = makeZip(classEntries);

  const pyEntries = [
    {
      name: "plugin.json",
      data: JSON.stringify({
        id: "com.acme.pylag",
        name: "Py Lag",
        version: "1.0.0",
        language: "python",
        entry: "main.py",
      }),
      method: 8,
    },
  ];
  const pyBody = Array.from(
    { length: 40 },
    (_, j) =>
      `def fn_${j}(a, b):\n    val = a + b + ${j}\n    return [val * k for k in range(4)]\n`,
  ).join("\n");
  for (let i = 0; i < 150; i += 1) {
    pyEntries.push({
      name: i === 0 ? "main.py" : `mod_${i}.py`,
      data: `import json\nimport math\n${pyBody}\n`,
      method: 8,
    });
  }
  const largePyZip = makeZip(pyEntries);

  async function probeEventLoopDuring(asyncWork) {
    let firedDuringScan = 0;
    let maxLagMs = 0;
    let scanDone = false;
    let expected = performance.now() + 10;
    let timer;
    const schedule = () => {
      if (scanDone) return;
      expected = performance.now() + 10;
      timer = setTimeout(() => {
        const lag = Math.max(0, performance.now() - expected);
        if (lag > maxLagMs) maxLagMs = lag;
        if (!scanDone) {
          firedDuringScan += 1;
          schedule();
        }
      }, 10);
    };
    schedule();
    const report = await asyncWork();
    scanDone = true;
    clearTimeout(timer);
    return { report, firedDuringScan, maxLagMs };
  }

  const jarProbe = await probeEventLoopDuring(() => scanJarBytecodeAsync(largeJar, []));
  assert.equal(jarProbe.report.scannedClassCount, 300);
  assert.ok(
    jarProbe.firedDuringScan >= 1,
    `expected 10ms timer to fire before 300-class async scan finished, got ${jarProbe.firedDuringScan}`,
  );
  assert.ok(
    jarProbe.maxLagMs < 50,
    `expected max event-loop lag < 50ms during 300-class async scan, got ${jarProbe.maxLagMs.toFixed(2)}ms`,
  );

  const pyProbe = await probeEventLoopDuring(() => scanPythonZipAsync(largePyZip, []));
  assert.equal(pyProbe.report.scannedClassCount, 150);
  assert.ok(
    pyProbe.firedDuringScan >= 1,
    `expected 10ms timer to fire before 150-file async Python scan finished, got ${pyProbe.firedDuringScan}`,
  );
  assert.ok(
    pyProbe.maxLagMs < 50,
    `expected max event-loop lag < 50ms during 150-file async Python scan, got ${pyProbe.maxLagMs.toFixed(2)}ms`,
  );
});
