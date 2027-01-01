import test from "node:test";
import assert from "node:assert/strict";
import { makeZip } from "../catalog-v2/fixtures.mjs";
import { validateCatalogBytes } from "../../lib/catalog-v2/catalog.mjs";
import {
  formatBytecodeAuditMarkdown,
  scanClassBytes,
  scanJarBytecode,
  scanJarBytecodeAsync,
} from "../../lib/submissions/bytecode-scan.mjs";
import { evaluateAutoMergeEligibility } from "../../lib/submissions/github-client.mjs";
import {
  OWNERSHIP_FORMAT,
  OWNERSHIP_SCHEMA_VERSION,
  parseOwnershipRegistry,
} from "../../lib/submissions/ownership.mjs";
import { runSubmissionPreflight } from "../../lib/submissions/preflight.mjs";
import { ingestSubmissionManifest } from "../../scripts/catalog-v2/ingest-submission.mjs";

const REPO_URL = "https://github.com/acme/turboism-mesh-helper";
const SOURCE_REV = "a".repeat(40);
const PUBLISHED_AT = "2026-09-10T10:00:00Z";

/**
 * Builds a valid JVM class file in memory containing optional Long/Double two-slot constants,
 * external method references, and optional native methods.
 */
function buildSyntheticClassBytes({
  thisClass = "com/acme/meshhelper/MeshHelperPlugin",
  superClass = "java/lang/Object",
  methodRefs = [],
  classRefs = [],
  includeTwoSlotLongAndDouble = false,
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

  if (includeTwoSlotLongAndDouble) {
    const longBuf = Buffer.alloc(9);
    longBuf.writeUInt8(5, 0);
    cpEntries.push(longBuf);
    cpEntries.push(null); // Second slot reserved by JVMS 4.4.5 for CONSTANT_Long.
    const doubleBuf = Buffer.alloc(9);
    doubleBuf.writeUInt8(6, 0);
    cpEntries.push(doubleBuf);
    cpEntries.push(null); // Second slot reserved by JVMS 4.4.5 for CONSTANT_Double.
  }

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

  const realPoolBytes = cpEntries.filter((entry) => entry !== null);
  const cpCount = cpEntries.length + 1;

  const header = Buffer.alloc(10);
  header.writeUInt32BE(0xcafebabe, 0);
  header.writeUInt16BE(0, 4);
  header.writeUInt16BE(65, 6);
  header.writeUInt16BE(cpCount, 8);

  const afterCp = Buffer.alloc(10);
  afterCp.writeUInt16BE(0x0021, 0); // ACC_PUBLIC | ACC_SUPER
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

  return Buffer.concat([header, ...realPoolBytes, afterCp, methodsBuf, classAttrs]);
}

function makeValidPluginDescriptor(overrides = {}) {
  return {
    format: "turboism.plugin.meta",
    schemaVersion: 3,
    id: "com.acme.mesh-helper",
    name: "Mesh Helper",
    version: "1.0.0",
    description: "Inspect and refine mesh weights.",
    entrypoints: ["com.acme.meshhelper.MeshHelperPlugin"],
    turboismApi: "[0.67.0,)",
    authors: [{ name: "Acme Studio" }],
    license: "MIT",
    website: REPO_URL,
    resources: ["assets/mesh-helper/"],
    i18n: {
      baseName: "assets/mesh-helper/messages",
      locales: ["zh_Hans", "ja", "ko"],
    },
    dependencies: [],
    permissions: [
      { id: "turboism.network.fetch", scope: "user", reason: "Fetch remote mesh presets." },
    ],
    environment: { requiresCubism: true, ui: "swing" },
    lifecycle: { hotReload: true },
    category: "modeling",
    tags: ["mesh", "helper"],
    ...overrides,
  };
}

function buildPluginJarEntries({
  descriptorOverrides = {},
  classMethodRefs = [{ owner: "java/net/http/HttpClient", name: "newHttpClient" }],
  includeTwoSlotLongAndDouble = true,
  nativeMethodName = null,
  extraEntries = [],
  includeCubismSidecar = true,
} = {}) {
  const descriptor = makeValidPluginDescriptor(descriptorOverrides);
  const classBytes = buildSyntheticClassBytes({
    methodRefs: classMethodRefs,
    includeTwoSlotLongAndDouble,
    nativeMethodName,
  });
  const cubismSidecar = {
    format: "turboism.plugin-cubism-versions/v1",
    plugin: descriptor.id,
    supportedVersions: ["5.3.00", "5.3.02"],
  };
  const entries = [
    { name: "META-INF/MANIFEST.MF", data: "Manifest-Version: 1.0\r\n\r\n" },
    { name: "META-INF/turboism/plugin.json", data: JSON.stringify(descriptor) },
    { name: "com/acme/meshhelper/MeshHelperPlugin.class", data: classBytes },
    {
      name: "assets/mesh-helper/messages.properties",
      data: "plugin.name=Mesh Helper\nplugin.description=Inspect and refine mesh weights.\n",
    },
    {
      name: "assets/mesh-helper/messages_zh_Hans.properties",
      data: "plugin.name=网格助手\nplugin.description=检查并优化网格权重。\n",
    },
    {
      name: "assets/mesh-helper/messages_ja.properties",
      data: "plugin.name=メッシュヘルパー\nplugin.description=メッシュウェイトを確認します。\n",
    },
    {
      name: "assets/mesh-helper/messages_ko.properties",
      data: "plugin.name=메시 도우미\nplugin.description=메시 가중치를 확인합니다.\n",
    },
    {
      name: "META-INF/turboism/readme/README.md",
      data: "# Mesh Helper\n\nDetailed documentation.\n",
    },
    ...extraEntries,
  ];
  if (includeCubismSidecar) {
    entries.push({
      name: "META-INF/turboism/cubism-versions.json",
      data: JSON.stringify(cubismSidecar),
    });
  }
  return entries;
}

function makeBaseCatalog() {
  return {
    format: "turboism.plugin.catalog",
    schemaVersion: 2,
    catalogVersion: 1,
    publishedAt: "2026-09-01T00:00:00Z",
    plugins: [],
  };
}

function makeBaseOwnership() {
  return {
    format: OWNERSHIP_FORMAT,
    schemaVersion: OWNERSHIP_SCHEMA_VERSION,
    claims: {},
  };
}

test("bytecode scanner parses constant pool across two-slot Long/Double, detects sensitive APIs and ACC_NATIVE, and formats Markdown", () => {
  const classBytes = buildSyntheticClassBytes({
    includeTwoSlotLongAndDouble: true,
    nativeMethodName: "nativeBind",
    methodRefs: [
      { owner: "java/lang/ProcessBuilder", name: "<init>" },
      { owner: "java/nio/file/Files", name: "writeString" },
      { owner: "java/net/Socket", name: "<init>" },
      { owner: "java/net/URLClassLoader", name: "<init>" },
      { owner: "sun/misc/Unsafe", name: "getUnsafe" },
    ],
  });

  const scanned = scanClassBytes(classBytes, "com/acme/meshhelper/MeshHelperPlugin.class", [
    { id: "turboism.network.fetch" },
  ]);
  const categories = new Set(scanned.findings.map((f) => f.category));
  assert.ok(categories.has("process_execution"));
  assert.ok(categories.has("filesystem_io"));
  assert.ok(categories.has("network_io"));
  assert.ok(categories.has("dynamic_loading_or_reflection"));
  assert.ok(categories.has("native_or_unsafe"));

  const networkFinding = scanned.findings.find((f) => f.category === "network_io");
  assert.equal(networkFinding.declaredPermissionMatched, true);
  const processFinding = scanned.findings.find((f) => f.category === "process_execution");
  assert.equal(processFinding.declaredPermissionMatched, false);

  const md = formatBytecodeAuditMarkdown({
    scannedClassCount: 1,
    riskLevel: "high",
    undeclaredCapabilities: ["process_execution"],
    findings: scanned.findings,
  });
  assert.ok(md.includes("| Category | Class | Symbol | Declared Permission |"));
  assert.ok(md.includes("process_execution"));
});

test("bytecode scanner trims whitespace-padded permissions and ignores blank entries", () => {
  const classBytes = buildSyntheticClassBytes({
    methodRefs: [
      { owner: "java/net/Socket", name: "<init>" },
      { owner: "java/nio/file/Files", name: "writeString" },
    ],
  });
  const jarBytes = makeZip([
    { name: "com/acme/meshhelper/MeshHelperPlugin.class", data: classBytes },
  ]);

  const paddedPermissions = [
    null,
    "",
    "   \t  ",
    { id: "   " },
    "  turboism.network.fetch  ",
    { id: "\tturboism.file.write\n" },
  ];

  const classResult = scanClassBytes(
    classBytes,
    "com/acme/meshhelper/MeshHelperPlugin.class",
    paddedPermissions,
  );
  assert.ok(classResult.findings.length > 0);
  assert.ok(classResult.findings.every((f) => f.declaredPermissionMatched));

  const jarReport = scanJarBytecode(jarBytes, paddedPermissions);
  assert.equal(jarReport.riskLevel, "medium");
  assert.deepEqual(jarReport.undeclaredCapabilities, []);
  assert.ok(jarReport.findings.every((f) => f.declaredPermissionMatched));

  const blankOnlyReport = scanJarBytecode(jarBytes, ["   ", { id: "\t\n" }, null]);
  assert.equal(blankOnlyReport.riskLevel, "high");
  assert.deepEqual(blankOnlyReport.undeclaredCapabilities, ["filesystem_io", "network_io"]);
});

test("runSubmissionPreflight validates clean third-party JAR, extracts i18n/cubism/README, and ingests into catalog + ownership", () => {
  const jarBytes = makeZip(buildPluginJarEntries());
  const catalog = makeBaseCatalog();
  const ownership = makeBaseOwnership();

  const preflight = runSubmissionPreflight({
    jarPathOrBytes: jarBytes,
    slug: "mesh-helper",
    assetFileName: "mesh-helper-1.0.0.jar",
    artifactUrl: `${REPO_URL}/releases/download/v1.0.0/mesh-helper-1.0.0.jar`,
    releaseUrl: `${REPO_URL}/releases/tag/v1.0.0`,
    channel: "stable",
    publishedAt: PUBLISHED_AT,
    sourceRevision: SOURCE_REV,
    submitter: {
      githubId: 4242,
      login: "acme-bot",
      name: "Acme Maintainer",
      verificationReason: "repo_owner",
    },
    repository: { id: 8888, url: REPO_URL, releaseTag: "v1.0.0" },
    catalog,
    ownership,
  });

  assert.equal(preflight.ok, true, JSON.stringify(preflight.errors));
  assert.equal(preflight.isFirstClaim, true);
  assert.equal(preflight.manifest.plugin.trust, "reviewed-third-party");
  assert.deepEqual(preflight.manifest.release.cubismVersions, ["5.3.00", "5.3.02"]);
  assert.equal(preflight.manifest.plugin.localizations["zh-Hans"].name, "网格助手");
  assert.equal(preflight.manifest.plugin.localizations.ja.name, "メッシュヘルパー");
  assert.equal(preflight.manifest.plugin.localizations.ko.name, "메시 도우미");
  assert.equal(preflight.manifest.bytecodeAudit.scannedClassCount, 1);
  assert.equal(preflight.manifest.bytecodeAudit.riskLevel, "medium");
  assert.deepEqual(preflight.manifest.bytecodeAudit.undeclaredCapabilities, []);
  assert.ok(preflight.manifest.readmes.en.includes("# Mesh Helper"));

  const ingested = ingestSubmissionManifest({
    manifest: preflight.manifest,
    jarPathOrBytes: jarBytes,
    catalog,
    ownership,
  });
  assert.equal(ingested.ok, true, JSON.stringify(ingested.errors));
  assert.equal(ingested.catalog.catalogVersion, 2);
  assert.equal(validateCatalogBytes(ingested.catalogBytes).ok, true);
  const parsedOwnership = parseOwnershipRegistry(ingested.ownershipText);
  assert.equal(parsedOwnership.ok, true);
  assert.equal(parsedOwnership.registry.claims["com.acme.mesh-helper"].ownerGithubId, 4242);

  // Subsequent release must be strictly ascending and reuse existing claim lock.
  const v2Jar = makeZip(buildPluginJarEntries({ descriptorOverrides: { version: "1.1.0" } }));
  const v2Preflight = runSubmissionPreflight({
    jarPathOrBytes: v2Jar,
    slug: "mesh-helper",
    assetFileName: "mesh-helper-1.1.0.jar",
    artifactUrl: `${REPO_URL}/releases/download/v1.1.0/mesh-helper-1.1.0.jar`,
    releaseUrl: `${REPO_URL}/releases/tag/v1.1.0`,
    channel: "stable",
    publishedAt: "2026-09-12T10:00:00Z",
    sourceRevision: "b".repeat(40),
    submitter: { githubId: 4242, login: "acme-bot" },
    repository: { id: 8888, url: REPO_URL, releaseTag: "v1.1.0" },
    catalog: ingested.catalog,
    ownership: ingested.ownership,
  });
  assert.equal(v2Preflight.ok, true, JSON.stringify(v2Preflight.errors));
  assert.equal(v2Preflight.isFirstClaim, false);

  // Swapping JAR bytes after manifest creation must be rejected during ingest.
  const swappedBytes = makeZip(
    buildPluginJarEntries({
      classMethodRefs: [{ owner: "java/lang/ProcessBuilder", name: "<init>" }],
    }),
  );
  const tamperedIngest = ingestSubmissionManifest({
    manifest: preflight.manifest,
    jarPathOrBytes: swappedBytes,
    catalog,
    ownership,
  });
  assert.equal(tamperedIngest.ok, false);
});

test("runSubmissionPreflight rejects contamination, undeclared resources, missing entrypoints, agent manifests, missing cubism sidecar, and version regressions", () => {
  const baseArgs = {
    slug: "mesh-helper",
    assetFileName: "mesh-helper-1.0.0.jar",
    artifactUrl: `${REPO_URL}/releases/download/v1.0.0/mesh-helper-1.0.0.jar`,
    releaseUrl: `${REPO_URL}/releases/tag/v1.0.0`,
    publishedAt: PUBLISHED_AT,
    sourceRevision: SOURCE_REV,
    submitter: { githubId: 4242, login: "acme-bot" },
    repository: { id: 8888, url: REPO_URL, releaseTag: "v1.0.0" },
    catalog: makeBaseCatalog(),
    ownership: makeBaseOwnership(),
  };

  // Arbitrary creator files/scripts/resources are allowed as long as META-INF/turboism/plugin.json is valid!
  assert.equal(
    runSubmissionPreflight({
      ...baseArgs,
      jarPathOrBytes: makeZip(
        buildPluginJarEntries({
          extraEntries: [
            { name: "scripts/main.py", data: "print('hello')" },
            { name: "extra/custom-data.txt", data: "custom" },
          ],
        }),
      ),
    }).ok,
    true,
  );

  // Unregistered category outside OFFICIAL_CATEGORIES is rejected
  assert.equal(
    runSubmissionPreflight({
      ...baseArgs,
      jarPathOrBytes: makeZip(
        buildPluginJarEntries({ descriptorOverrides: { category: "nonexistent-cat" } }),
      ),
    }).ok,
    false,
  );

  // Forbidden internal Turboism SDK package prefix shadowing is still rejected
  assert.equal(
    runSubmissionPreflight({
      ...baseArgs,
      jarPathOrBytes: makeZip(
        buildPluginJarEntries({
          extraEntries: [{ name: "dev/turboism/sdk/Shadow.class", data: "bad" }],
        }),
      ),
    }).ok,
    false,
  );

  // Premain-Class in MANIFEST.MF
  const agentEntries = buildPluginJarEntries().map((entry) =>
    entry.name === "META-INF/MANIFEST.MF"
      ? { name: entry.name, data: "Manifest-Version: 1.0\r\nPremain-Class: com.acme.Agent\r\n\r\n" }
      : entry,
  );
  assert.equal(
    runSubmissionPreflight({ ...baseArgs, jarPathOrBytes: makeZip(agentEntries) }).ok,
    false,
  );

  // Missing cubism-versions.json when requiresCubism is true
  assert.equal(
    runSubmissionPreflight({
      ...baseArgs,
      jarPathOrBytes: makeZip(buildPluginJarEntries({ includeCubismSidecar: false })),
    }).ok,
    false,
  );

  // Non-monotonic version when catalog already has 1.0.0
  const existingCatalog = {
    format: "turboism.plugin.catalog",
    schemaVersion: 2,
    catalogVersion: 2,
    publishedAt: PUBLISHED_AT,
    plugins: [
      {
        id: "com.acme.mesh-helper",
        slug: "mesh-helper",
        name: "Mesh Helper",
        summary: "Inspect and refine mesh weights.",
        trust: "reviewed-third-party",
        author: "Acme Studio",
        license: "MIT",
        repository: REPO_URL,
        support: `${REPO_URL}/issues`,
        localizations: {},
        releases: [
          {
            version: "1.0.0",
            channel: "stable",
            status: "active",
            publishedAt: PUBLISHED_AT,
            category: "modeling",
            tags: ["mesh"],
            turboismApi: "[0.67.0,)",
            requiresCubism: false,
            cubismVersions: [],
            platforms: ["windows-x64"],
            dependencies: [],
            permissions: [],
            releaseUrl: `${REPO_URL}/releases/tag/v1.0.0`,
            artifact: {
              mediaType: "application/java-archive",
              fileName: "mesh-helper-1.0.0.jar",
              url: `${REPO_URL}/releases/download/v1.0.0/mesh-helper-1.0.0.jar`,
              sha256: "0".repeat(64),
              descriptorSha256: "1".repeat(64),
              size: 123,
            },
          },
        ],
      },
    ],
  };
  const existingOwnership = {
    format: OWNERSHIP_FORMAT,
    schemaVersion: OWNERSHIP_SCHEMA_VERSION,
    claims: {
      "com.acme.mesh-helper": {
        slug: "mesh-helper",
        ownerGithubId: 4242,
        ownerLogin: "acme-bot",
        repoId: 8888,
        repository: REPO_URL,
        claimedAt: PUBLISHED_AT,
      },
    },
  };
  assert.equal(
    runSubmissionPreflight({
      ...baseArgs,
      jarPathOrBytes: makeZip(buildPluginJarEntries()),
      catalog: existingCatalog,
      ownership: existingOwnership,
    }).ok,
    false,
  );
});

test("preflight accepts newly added canonical SDK permissions and rejects unknown permission IDs", () => {
  const baseArgs = {
    slug: "mesh-helper",
    assetFileName: "mesh-helper-1.0.0.jar",
    artifactUrl: `${REPO_URL}/releases/download/v1.0.0/mesh-helper-1.0.0.jar`,
    releaseUrl: `${REPO_URL}/releases/tag/v1.0.0`,
    publishedAt: PUBLISHED_AT,
    sourceRevision: SOURCE_REV,
    submitter: { githubId: 4242, login: "acme-bot" },
    repository: { id: 8888, url: REPO_URL, releaseTag: "v1.0.0" },
    catalog: makeBaseCatalog(),
    ownership: makeBaseOwnership(),
  };

  const validNewPerms = runSubmissionPreflight({
    ...baseArgs,
    jarPathOrBytes: makeZip(
      buildPluginJarEntries({
        descriptorOverrides: {
          permissions: [
            {
              id: "turboism.cubism.project.intercept",
              scope: "application",
              reason: "Intercept project open/save lifecycle.",
            },
            {
              id: "turboism.ui.dialog.automate",
              scope: "application",
              reason: "Automate confirmation dialog during batch export.",
            },
            {
              id: "turboism.performance.sample.observe",
              scope: "application",
              reason: "Observe editor performance samples.",
            },
            {
              id: "turboism.network.fetch",
              scope: "user",
              reason: "Fetch remote mesh presets.",
            },
          ],
        },
      }),
    ),
  });
  assert.equal(validNewPerms.ok, true, JSON.stringify(validNewPerms.errors));

  const unknownPerm = runSubmissionPreflight({
    ...baseArgs,
    jarPathOrBytes: makeZip(
      buildPluginJarEntries({
        descriptorOverrides: {
          permissions: [
            {
              id: "turboism.cubism.model.raed",
              scope: "application",
              reason: "Misspelled permission ID.",
            },
            {
              id: "turboism.cubism.unknown.read",
              scope: "application",
              reason: "Unregistered permission ID.",
            },
          ],
        },
      }),
    ),
  });
  assert.equal(unknownPerm.ok, false);
  assert.ok(
    unknownPerm.errors.some(
      (issue) =>
        issue.path === "descriptor.permissions[0].id" &&
        issue.message.includes("turboism.cubism.model.raed"),
    ),
    JSON.stringify(unknownPerm.errors),
  );
  assert.ok(
    unknownPerm.errors.some(
      (issue) =>
        issue.path === "descriptor.permissions[1].id" &&
        issue.message.includes("turboism.cubism.unknown.read"),
    ),
    JSON.stringify(unknownPerm.errors),
  );
});

test("bytecode scanner detects JDK file read/write, FileChannel, File sensitive methods, and file-backed Scanner/PrintWriter/PrintStream with accurate permission matching", () => {
  // Read-only APIs: FileInputStream, FileReader, File.listFiles, FileChannel.open/read, Scanner(File/Path)
  const readOnlyClass = buildSyntheticClassBytes({
    methodRefs: [
      { owner: "java/io/FileInputStream", name: "<init>", descriptor: "(Ljava/io/File;)V" },
      { owner: "java/io/FileReader", name: "<init>", descriptor: "(Ljava/lang/String;)V" },
      { owner: "java/io/File", name: "listFiles", descriptor: "()[Ljava/io/File;" },
      {
        owner: "java/nio/channels/FileChannel",
        name: "open",
        descriptor: "()Ljava/nio/channels/FileChannel;",
      },
      {
        owner: "java/nio/channels/FileChannel",
        name: "read",
        descriptor: "(Ljava/nio/ByteBuffer;)I",
      },
      { owner: "java/nio/channels/AsynchronousFileChannel", name: "read", descriptor: "()V" },
      { owner: "java/util/Scanner", name: "<init>", descriptor: "(Ljava/io/File;)V" },
      {
        owner: "java/util/Scanner",
        name: "<init>",
        descriptor: "(Ljava/nio/file/Path;Ljava/lang/String;)V",
      },
    ],
  });
  const readOnlyJar = makeZip([
    { name: "com/acme/meshhelper/ReadOnlyPlugin.class", data: readOnlyClass },
  ]);

  const emptyPermReadReport = scanJarBytecode(readOnlyJar, []);
  assert.deepEqual(emptyPermReadReport.undeclaredCapabilities, ["filesystem_io"]);
  assert.equal(emptyPermReadReport.riskLevel, "medium");
  assert.ok(emptyPermReadReport.findings.length >= 7);
  assert.ok(emptyPermReadReport.findings.every((f) => f.declaredPermissionMatched === false));

  const readPermReport = scanJarBytecode(readOnlyJar, [{ id: "turboism.file.read" }]);
  assert.deepEqual(readPermReport.undeclaredCapabilities, []);
  assert.equal(readPermReport.riskLevel, "medium");
  assert.ok(readPermReport.findings.every((f) => f.declaredPermissionMatched === true));

  // Write APIs: FileChannel.write, AsynchronousFileChannel.write, File.delete/mkdirs/createNewFile/renameTo/setExecutable, PrintWriter(File/String), PrintStream(File/String)
  const writeClass = buildSyntheticClassBytes({
    methodRefs: [
      {
        owner: "java/nio/channels/FileChannel",
        name: "write",
        descriptor: "(Ljava/nio/ByteBuffer;)I",
      },
      { owner: "java/nio/channels/AsynchronousFileChannel", name: "write", descriptor: "()V" },
      { owner: "java/io/File", name: "delete", descriptor: "()Z" },
      { owner: "java/io/File", name: "deleteOnExit", descriptor: "()V" },
      { owner: "java/io/File", name: "renameTo", descriptor: "(Ljava/io/File;)Z" },
      { owner: "java/io/File", name: "mkdir", descriptor: "()Z" },
      { owner: "java/io/File", name: "mkdirs", descriptor: "()Z" },
      { owner: "java/io/File", name: "createNewFile", descriptor: "()Z" },
      {
        owner: "java/io/File",
        name: "createTempFile",
        descriptor: "(Ljava/lang/String;Ljava/lang/String;)Ljava/io/File;",
      },
      { owner: "java/io/File", name: "setWritable", descriptor: "(Z)Z" },
      { owner: "java/io/File", name: "setExecutable", descriptor: "(Z)Z" },
      { owner: "java/io/File", name: "setReadable", descriptor: "(Z)Z" },
      { owner: "java/io/PrintWriter", name: "<init>", descriptor: "(Ljava/io/File;)V" },
      { owner: "java/io/PrintStream", name: "<init>", descriptor: "(Ljava/lang/String;)V" },
    ],
  });
  const writeJar = makeZip([{ name: "com/acme/meshhelper/WritePlugin.class", data: writeClass }]);

  // Declaring only file.read must NOT satisfy write operations.
  const readOnlyForWriteReport = scanJarBytecode(writeJar, [{ id: "turboism.file.read" }]);
  assert.deepEqual(readOnlyForWriteReport.undeclaredCapabilities, ["filesystem_io"]);
  assert.ok(readOnlyForWriteReport.findings.every((f) => f.declaredPermissionMatched === false));

  // Declaring file.write satisfies all write operations.
  const writePermReport = scanJarBytecode(writeJar, [{ id: "turboism.file.write" }]);
  assert.deepEqual(writePermReport.undeclaredCapabilities, []);
  assert.ok(writePermReport.findings.every((f) => f.declaredPermissionMatched === true));

  // Class-only constant pool reference to FileChannel without methodref still triggers filesystem_io when undeclared.
  const classOnlyChannel = buildSyntheticClassBytes({
    classRefs: ["java/nio/channels/FileChannel", "java/nio/channels/AsynchronousFileChannel"],
  });
  const classOnlyJar = makeZip([
    { name: "com/acme/meshhelper/ChannelRefPlugin.class", data: classOnlyChannel },
  ]);
  const classOnlyEmpty = scanJarBytecode(classOnlyJar, []);
  assert.deepEqual(classOnlyEmpty.undeclaredCapabilities, ["filesystem_io"]);
  assert.equal(classOnlyEmpty.findings.length, 2);
  const classOnlyRead = scanJarBytecode(classOnlyJar, [{ id: "turboism.file.read" }]);
  assert.deepEqual(classOnlyRead.undeclaredCapabilities, []);

  // Benign File path methods and non-file Scanner/PrintWriter/PrintStream usages must NOT false-positive.
  const benignClass = buildSyntheticClassBytes({
    methodRefs: [
      { owner: "java/io/File", name: "<init>", descriptor: "(Ljava/lang/String;)V" },
      { owner: "java/io/File", name: "getName", descriptor: "()Ljava/lang/String;" },
      { owner: "java/io/File", name: "getPath", descriptor: "()Ljava/lang/String;" },
      { owner: "java/util/Scanner", name: "<init>", descriptor: "(Ljava/lang/String;)V" },
      { owner: "java/util/Scanner", name: "<init>", descriptor: "(Ljava/io/InputStream;)V" },
      { owner: "java/io/PrintWriter", name: "<init>", descriptor: "(Ljava/io/Writer;)V" },
      { owner: "java/io/PrintStream", name: "println", descriptor: "(Ljava/lang/String;)V" },
    ],
  });
  const benignJar = makeZip([
    { name: "com/acme/meshhelper/BenignPlugin.class", data: benignClass },
  ]);
  const benignReport = scanJarBytecode(benignJar, []);
  assert.equal(benignReport.riskLevel, "low");
  assert.deepEqual(benignReport.findings, []);
  assert.deepEqual(benignReport.undeclaredCapabilities, []);
});

test("bytecode scanner detects NIO channels, UDP sockets, SocketFactory, and java.awt.Desktop calls", () => {
  const networkOwners = [
    { owner: "java/nio/channels/SocketChannel", name: "open" },
    { owner: "java/nio/channels/ServerSocketChannel", name: "open" },
    { owner: "java/nio/channels/DatagramChannel", name: "open" },
    { owner: "java/nio/channels/AsynchronousSocketChannel", name: "open" },
    { owner: "java/nio/channels/AsynchronousServerSocketChannel", name: "open" },
    { owner: "java/net/DatagramSocket", name: "<init>" },
    { owner: "java/net/MulticastSocket", name: "<init>" },
    { owner: "javax/net/SocketFactory", name: "getDefault" },
    { owner: "javax/net/ServerSocketFactory", name: "getDefault" },
  ];

  for (const ref of networkOwners) {
    const cls = buildSyntheticClassBytes({ methodRefs: [ref] });
    const jar = makeZip([{ name: "com/acme/meshhelper/NetPlugin.class", data: cls }]);
    const undeclared = scanJarBytecode(jar, []);
    assert.deepEqual(undeclared.undeclaredCapabilities, ["network_io"], ref.owner);
    assert.equal(undeclared.findings.length, 1, ref.owner);
    assert.equal(undeclared.findings[0].declaredPermissionMatched, false, ref.owner);

    const declared = scanJarBytecode(jar, [{ id: "turboism.network.fetch" }]);
    assert.deepEqual(declared.undeclaredCapabilities, [], ref.owner);
    assert.equal(declared.riskLevel, "medium", ref.owner);
    assert.equal(declared.findings[0].declaredPermissionMatched, true, ref.owner);
  }

  // Desktop.open / edit / print -> process_execution (high risk)
  for (const method of ["open", "edit", "print"]) {
    const cls = buildSyntheticClassBytes({
      methodRefs: [
        { owner: "java/awt/Desktop", name: "getDesktop", descriptor: "()Ljava/awt/Desktop;" },
        { owner: "java/awt/Desktop", name: method, descriptor: "(Ljava/io/File;)V" },
      ],
    });
    const jar = makeZip([{ name: "com/acme/meshhelper/DesktopProcPlugin.class", data: cls }]);
    const undeclared = scanJarBytecode(jar, []);
    assert.deepEqual(undeclared.undeclaredCapabilities, ["process_execution"], method);
    assert.equal(undeclared.riskLevel, "high", method);
    const declared = scanJarBytecode(jar, [{ id: "turboism.process.run" }]);
    assert.deepEqual(declared.undeclaredCapabilities, [], method);
    assert.equal(declared.riskLevel, "high", method);
  }

  // Desktop.browse / mail -> network_io
  for (const method of ["browse", "mail"]) {
    const cls = buildSyntheticClassBytes({
      methodRefs: [
        { owner: "java/awt/Desktop", name: "getDesktop", descriptor: "()Ljava/awt/Desktop;" },
        { owner: "java/awt/Desktop", name: method, descriptor: "(Ljava/net/URI;)V" },
      ],
    });
    const jar = makeZip([{ name: "com/acme/meshhelper/DesktopNetPlugin.class", data: cls }]);
    const undeclared = scanJarBytecode(jar, []);
    assert.deepEqual(undeclared.undeclaredCapabilities, ["network_io"], method);
    const declared = scanJarBytecode(jar, [{ id: "turboism.network.fetch" }]);
    assert.deepEqual(declared.undeclaredCapabilities, [], method);
    assert.equal(declared.riskLevel, "medium", method);
  }

  // Desktop.isDesktopSupported alone should not produce findings
  const checkOnlyClass = buildSyntheticClassBytes({
    methodRefs: [{ owner: "java/awt/Desktop", name: "isDesktopSupported", descriptor: "()Z" }],
  });
  const checkOnlyReport = scanClassBytes(checkOnlyClass, "CheckOnly.class", []);
  assert.deepEqual(checkOnlyReport.findings, []);
});

test("bytecode scanner detects Runtime.load/loadLibrary, FileSystemProvider read/write, java.beans, and ToolProvider and blocks auto-merge when undeclared", () => {
  // 1. java/lang/Runtime.load and loadLibrary -> native_or_unsafe, coexisting with Runtime.exec -> process_execution
  const runtimeNativeClass = buildSyntheticClassBytes({
    methodRefs: [
      { owner: "java/lang/Runtime", name: "getRuntime", descriptor: "()Ljava/lang/Runtime;" },
      { owner: "java/lang/Runtime", name: "load", descriptor: "(Ljava/lang/String;)V" },
      { owner: "java/lang/Runtime", name: "loadLibrary", descriptor: "(Ljava/lang/String;)V" },
    ],
  });
  const runtimeNativeJar = makeZip([
    { name: "com/acme/meshhelper/RuntimeNativePlugin.class", data: runtimeNativeClass },
  ]);
  const runtimeUndeclared = scanJarBytecode(runtimeNativeJar, []);
  assert.equal(runtimeUndeclared.riskLevel, "high");
  assert.deepEqual(runtimeUndeclared.undeclaredCapabilities, ["native_or_unsafe"]);
  assert.deepEqual(
    runtimeUndeclared.findings.map((f) => `${f.category}:${f.symbol}`),
    ["native_or_unsafe:java/lang/Runtime.load", "native_or_unsafe:java/lang/Runtime.loadLibrary"],
  );
  assert.equal(evaluateAutoMergeEligibility({ bytecodeAudit: runtimeUndeclared }).eligible, false);

  // Declaring turboism.host.unsafe matches native_or_unsafe, while high risk still requires manual review.
  const runtimeDeclared = scanJarBytecode(runtimeNativeJar, [{ id: "turboism.host.unsafe" }]);
  assert.equal(runtimeDeclared.riskLevel, "high");
  assert.deepEqual(runtimeDeclared.undeclaredCapabilities, []);
  assert.ok(runtimeDeclared.findings.every((f) => f.declaredPermissionMatched === true));
  assert.equal(evaluateAutoMergeEligibility({ bytecodeAudit: runtimeDeclared }).eligible, false);

  // Runtime.exec and Runtime.load/loadLibrary in the same class must not suppress each other.
  const runtimeMixedClass = buildSyntheticClassBytes({
    methodRefs: [
      {
        owner: "java/lang/Runtime",
        name: "exec",
        descriptor: "(Ljava/lang/String;)Ljava/lang/Process;",
      },
      { owner: "java/lang/Runtime", name: "load", descriptor: "(Ljava/lang/String;)V" },
      { owner: "java/lang/Runtime", name: "loadLibrary", descriptor: "(Ljava/lang/String;)V" },
    ],
  });
  const runtimeMixedJar = makeZip([
    { name: "com/acme/meshhelper/RuntimeMixedPlugin.class", data: runtimeMixedClass },
  ]);
  const runtimeMixedReport = scanJarBytecode(runtimeMixedJar, []);
  assert.deepEqual(runtimeMixedReport.undeclaredCapabilities, [
    "native_or_unsafe",
    "process_execution",
  ]);
  assert.equal(runtimeMixedReport.findings.length, 3);

  // Benign Runtime methods alone must not false-positive.
  const benignRuntimeClass = buildSyntheticClassBytes({
    methodRefs: [
      { owner: "java/lang/Runtime", name: "getRuntime", descriptor: "()Ljava/lang/Runtime;" },
      { owner: "java/lang/Runtime", name: "availableProcessors", descriptor: "()I" },
    ],
  });
  const benignRuntimeReport = scanClassBytes(benignRuntimeClass, "BenignRuntime.class", []);
  assert.deepEqual(benignRuntimeReport.findings, []);

  // 2. java/nio/file/spi/FileSystemProvider read vs write permission separation
  const fspReadClass = buildSyntheticClassBytes({
    methodRefs: [
      {
        owner: "java/nio/file/spi/FileSystemProvider",
        name: "newInputStream",
        descriptor: "(Ljava/nio/file/Path;[Ljava/nio/file/OpenOption;)Ljava/io/InputStream;",
      },
      {
        owner: "java/nio/file/spi/FileSystemProvider",
        name: "readAttributes",
        descriptor:
          "(Ljava/nio/file/Path;Ljava/lang/Class;[Ljava/nio/file/LinkOption;)Ljava/nio/file/attribute/BasicFileAttributes;",
      },
      {
        owner: "java/nio/file/spi/FileSystemProvider",
        name: "newDirectoryStream",
        descriptor:
          "(Ljava/nio/file/Path;Ljava/nio/file/DirectoryStream$Filter;)Ljava/nio/file/DirectoryStream;",
      },
    ],
  });
  const fspReadJar = makeZip([
    { name: "com/acme/meshhelper/FspReadPlugin.class", data: fspReadClass },
  ]);
  const fspReadEmpty = scanJarBytecode(fspReadJar, []);
  assert.deepEqual(fspReadEmpty.undeclaredCapabilities, ["filesystem_io"]);
  assert.equal(evaluateAutoMergeEligibility({ bytecodeAudit: fspReadEmpty }).eligible, false);
  const fspReadWithReadPerm = scanJarBytecode(fspReadJar, [{ id: "turboism.file.read" }]);
  assert.deepEqual(fspReadWithReadPerm.undeclaredCapabilities, []);
  assert.ok(fspReadWithReadPerm.findings.every((f) => f.declaredPermissionMatched === true));

  const fspWriteMethods = [
    "newOutputStream",
    "newByteChannel",
    "newFileChannel",
    "newAsynchronousFileChannel",
    "delete",
    "deleteIfExists",
    "copy",
    "move",
    "createDirectory",
    "createLink",
    "createSymbolicLink",
    "setAttribute",
  ];
  const fspWriteClass = buildSyntheticClassBytes({
    methodRefs: fspWriteMethods.map((name) => ({
      owner: "java/nio/file/spi/FileSystemProvider",
      name,
    })),
  });
  const fspWriteJar = makeZip([
    { name: "com/acme/meshhelper/FspWritePlugin.class", data: fspWriteClass },
  ]);
  const fspWriteWithReadOnly = scanJarBytecode(fspWriteJar, [{ id: "turboism.file.read" }]);
  assert.deepEqual(fspWriteWithReadOnly.undeclaredCapabilities, ["filesystem_io"]);
  assert.equal(fspWriteWithReadOnly.findings.length, fspWriteMethods.length);
  assert.ok(fspWriteWithReadOnly.findings.every((f) => f.declaredPermissionMatched === false));
  assert.equal(
    evaluateAutoMergeEligibility({ bytecodeAudit: fspWriteWithReadOnly }).eligible,
    false,
  );

  const fspWriteWithWritePerm = scanJarBytecode(fspWriteJar, [{ id: "turboism.file.write" }]);
  assert.deepEqual(fspWriteWithWritePerm.undeclaredCapabilities, []);
  assert.ok(fspWriteWithWritePerm.findings.every((f) => f.declaredPermissionMatched === true));

  // 3. java/beans/Expression, Statement, XMLDecoder, and javax/tools/ToolProvider -> dynamic_loading_or_reflection
  const dynamicOwners = [
    { owner: "java/beans/Expression", name: "getValue", descriptor: "()Ljava/lang/Object;" },
    { owner: "java/beans/Statement", name: "execute", descriptor: "()V" },
    { owner: "java/beans/XMLDecoder", name: "readObject", descriptor: "()Ljava/lang/Object;" },
    {
      owner: "javax/tools/ToolProvider",
      name: "getSystemJavaCompiler",
      descriptor: "()Ljavax/tools/JavaCompiler;",
    },
  ];
  for (const ref of dynamicOwners) {
    const cls = buildSyntheticClassBytes({ methodRefs: [ref] });
    const jar = makeZip([{ name: "com/acme/meshhelper/DynamicPlugin.class", data: cls }]);

    const undeclared = scanJarBytecode(jar, []);
    assert.equal(undeclared.riskLevel, "high", ref.owner);
    assert.deepEqual(
      undeclared.undeclaredCapabilities,
      ["dynamic_loading_or_reflection"],
      ref.owner,
    );
    assert.equal(evaluateAutoMergeEligibility({ bytecodeAudit: undeclared }).eligible, false);

    const declared = scanJarBytecode(jar, [{ id: "turboism.host.unsafe" }]);
    assert.equal(declared.riskLevel, "medium", ref.owner);
    assert.deepEqual(declared.undeclaredCapabilities, [], ref.owner);
    assert.ok(
      declared.findings.every((f) => f.declaredPermissionMatched === true),
      ref.owner,
    );
  }
});

test("runSubmissionPreflight preserves release and repository metadata error order, URL checks, and non-string assetFileName behavior", () => {
  const jarBytes = makeZip(buildPluginJarEntries());
  const baseArgs = {
    jarPathOrBytes: jarBytes,
    slug: "mesh-helper",
    assetFileName: "mesh-helper-1.0.0.jar",
    artifactUrl: `${REPO_URL}/releases/download/v1.0.0/mesh-helper-1.0.0.jar`,
    releaseUrl: `${REPO_URL}/releases/tag/v1.0.0`,
    channel: "stable",
    publishedAt: PUBLISHED_AT,
    submittedAt: PUBLISHED_AT,
    sourceRevision: SOURCE_REV,
    submitter: { githubId: 4242, login: "acme-bot" },
    repository: { id: 8888, url: REPO_URL, releaseTag: "v1.0.0" },
    catalog: makeBaseCatalog(),
    ownership: makeBaseOwnership(),
  };

  // Multi-field invalid metadata preserves exact error order with release.channel after artifact.fileName.
  const multiInvalid = runSubmissionPreflight({
    ...baseArgs,
    assetFileName: "../bad.jar",
    channel: "nightly",
    publishedAt: "not-a-timestamp",
    submittedAt: "also-not-a-timestamp",
    sourceRevision: "not-a-sha",
    repository: { id: 0, url: "http://example.com/acme/repo", releaseTag: "v1.0.0" },
  });
  assert.equal(multiInvalid.ok, false);
  assert.deepEqual(
    multiInvalid.errors.map((e) => e.path),
    [
      "artifact.fileName",
      "release.channel",
      "release.publishedAt",
      "submittedAt",
      "release.sourceRevision",
      "repository",
    ],
  );

  // Invalid releaseTag emits repository.releaseTag and skips URL checks.
  const badTag = runSubmissionPreflight({
    ...baseArgs,
    artifactUrl: "https://github.com/acme/turboism-mesh-helper/releases/download/wrong/file.jar",
    releaseUrl: "https://github.com/acme/turboism-mesh-helper/releases/tag/wrong",
    repository: { id: 8888, url: REPO_URL, releaseTag: "v1.0.0/bad" },
  });
  assert.equal(badTag.ok, false);
  assert.deepEqual(
    badTag.errors.map((e) => e.path),
    ["repository.releaseTag"],
  );

  // Mismatched artifactUrl and releaseUrl emit errors in exact order.
  const badUrls = runSubmissionPreflight({
    ...baseArgs,
    artifactUrl: `${REPO_URL}/releases/download/v1.0.0/other.jar`,
    releaseUrl: `${REPO_URL}/releases/tag/v9.9.9`,
  });
  assert.equal(badUrls.ok, false);
  assert.deepEqual(
    badUrls.errors.map((e) => e.path),
    ["artifact.url", "release.releaseUrl"],
  );
  assert.match(badUrls.errors[0].message, /mesh-helper-1\.0\.0\.jar/);
  assert.match(badUrls.errors[1].message, /releases\/tag\/v1\.0\.0/);

  // Non-string assetFileName still runs artifact.url and release.releaseUrl checks in runSubmissionPreflight.
  const nonStringFileName = runSubmissionPreflight({
    ...baseArgs,
    assetFileName: 123,
    artifactUrl: `${REPO_URL}/releases/download/v1.0.0/mesh-helper-1.0.0.jar`,
    releaseUrl: `${REPO_URL}/releases/tag/wrong`,
  });
  assert.equal(nonStringFileName.ok, false);
  assert.deepEqual(
    nonStringFileName.errors.map((e) => e.path),
    ["artifact.fileName", "artifact.url", "release.releaseUrl"],
  );
});

test("bytecode scanner detects URL.getContent, HttpServer, JNDI, ImageIO URL/File, ZipFile, JarFile, and file-backed Formatter without false positives on in-memory usage", () => {
  // 1. Network APIs: URL.getContent, com/sun/net/httpserver/*, ImageIO.read(URL)
  const networkCases = [
    {
      label: "URL.getContent()",
      ref: { owner: "java/net/URL", name: "getContent", descriptor: "()Ljava/lang/Object;" },
    },
    {
      label: "URL.getContent(Class[])",
      ref: {
        owner: "java/net/URL",
        name: "getContent",
        descriptor: "([Ljava/lang/Class;)Ljava/lang/Object;",
      },
    },
    {
      label: "HttpServer.create",
      ref: {
        owner: "com/sun/net/httpserver/HttpServer",
        name: "create",
        descriptor: "(Ljava/net/InetSocketAddress;I)Lcom/sun/net/httpserver/HttpServer;",
      },
    },
    {
      label: "HttpsServer.create",
      ref: {
        owner: "com/sun/net/httpserver/HttpsServer",
        name: "create",
        descriptor: "(Ljava/net/InetSocketAddress;I)Lcom/sun/net/httpserver/HttpsServer;",
      },
    },
    {
      label: "ImageIO.read(URL)",
      ref: {
        owner: "javax/imageio/ImageIO",
        name: "read",
        descriptor: "(Ljava/net/URL;)Ljava/awt/image/BufferedImage;",
      },
    },
  ];
  for (const tc of networkCases) {
    const cls = buildSyntheticClassBytes({ methodRefs: [tc.ref] });
    const jar = makeZip([{ name: "com/acme/meshhelper/NetProbePlugin.class", data: cls }]);
    const undeclared = scanJarBytecode(jar, []);
    assert.deepEqual(undeclared.undeclaredCapabilities, ["network_io"], tc.label);
    assert.equal(undeclared.findings.length, 1, tc.label);
    assert.equal(undeclared.findings[0].declaredPermissionMatched, false, tc.label);
    assert.equal(
      evaluateAutoMergeEligibility({ bytecodeAudit: undeclared }).eligible,
      false,
      tc.label,
    );

    const declared = scanJarBytecode(jar, [{ id: "turboism.network.fetch" }]);
    assert.deepEqual(declared.undeclaredCapabilities, [], tc.label);
    assert.equal(declared.riskLevel, "medium", tc.label);
    assert.equal(declared.findings[0].declaredPermissionMatched, true, tc.label);
  }

  // 2. JNDI (javax/naming/*) -> dynamic_loading_or_reflection, high risk when undeclared
  const jndiCls = buildSyntheticClassBytes({
    methodRefs: [
      {
        owner: "javax/naming/InitialContext",
        name: "lookup",
        descriptor: "(Ljava/lang/String;)Ljava/lang/Object;",
      },
    ],
  });
  const jndiJar = makeZip([{ name: "com/acme/meshhelper/JndiProbePlugin.class", data: jndiCls }]);
  const jndiUndeclared = scanJarBytecode(jndiJar, []);
  assert.equal(jndiUndeclared.riskLevel, "high");
  assert.deepEqual(jndiUndeclared.undeclaredCapabilities, ["dynamic_loading_or_reflection"]);
  assert.equal(jndiUndeclared.findings[0].symbol, "javax/naming/InitialContext.lookup");
  assert.equal(evaluateAutoMergeEligibility({ bytecodeAudit: jndiUndeclared }).eligible, false);

  const jndiDeclared = scanJarBytecode(jndiJar, [{ id: "turboism.host.unsafe" }]);
  assert.equal(jndiDeclared.riskLevel, "medium");
  assert.deepEqual(jndiDeclared.undeclaredCapabilities, []);
  assert.equal(jndiDeclared.findings[0].declaredPermissionMatched, true);

  // 3. File read APIs: ZipFile, JarFile, ImageIO.read(File), ImageIO.createImageInputStream(File)
  const fileReadCases = [
    {
      label: "ZipFile(String)",
      ref: { owner: "java/util/zip/ZipFile", name: "<init>", descriptor: "(Ljava/lang/String;)V" },
    },
    {
      label: "JarFile(String)",
      ref: { owner: "java/util/jar/JarFile", name: "<init>", descriptor: "(Ljava/lang/String;)V" },
    },
    {
      label: "ImageIO.read(File)",
      ref: {
        owner: "javax/imageio/ImageIO",
        name: "read",
        descriptor: "(Ljava/io/File;)Ljava/awt/image/BufferedImage;",
      },
    },
    {
      label: "ImageIO.createImageInputStream(File)",
      ref: {
        owner: "javax/imageio/ImageIO",
        name: "createImageInputStream",
        descriptor: "(Ljava/io/File;)Ljavax/imageio/stream/ImageInputStream;",
      },
    },
  ];
  for (const tc of fileReadCases) {
    const cls = buildSyntheticClassBytes({ methodRefs: [tc.ref] });
    const jar = makeZip([{ name: "com/acme/meshhelper/FileReadProbePlugin.class", data: cls }]);
    const undeclared = scanJarBytecode(jar, []);
    assert.deepEqual(undeclared.undeclaredCapabilities, ["filesystem_io"], tc.label);
    assert.equal(undeclared.findings.length, 1, tc.label);
    assert.equal(
      evaluateAutoMergeEligibility({ bytecodeAudit: undeclared }).eligible,
      false,
      tc.label,
    );

    const declared = scanJarBytecode(jar, [{ id: "turboism.file.read" }]);
    assert.deepEqual(declared.undeclaredCapabilities, [], tc.label);
    assert.equal(declared.findings[0].declaredPermissionMatched, true, tc.label);
  }

  // 4. File write APIs: Formatter(File/String), ImageIO.write(..., File), ImageIO.createImageOutputStream(File)
  const fileWriteCases = [
    {
      label: "Formatter(File)",
      ref: { owner: "java/util/Formatter", name: "<init>", descriptor: "(Ljava/io/File;)V" },
    },
    {
      label: "Formatter(String)",
      ref: { owner: "java/util/Formatter", name: "<init>", descriptor: "(Ljava/lang/String;)V" },
    },
    {
      label: "ImageIO.write(RenderedImage, String, File)",
      ref: {
        owner: "javax/imageio/ImageIO",
        name: "write",
        descriptor: "(Ljava/awt/image/RenderedImage;Ljava/lang/String;Ljava/io/File;)Z",
      },
    },
    {
      label: "ImageIO.createImageOutputStream(File)",
      ref: {
        owner: "javax/imageio/ImageIO",
        name: "createImageOutputStream",
        descriptor: "(Ljava/io/File;)Ljavax/imageio/stream/ImageOutputStream;",
      },
    },
  ];
  for (const tc of fileWriteCases) {
    const cls = buildSyntheticClassBytes({ methodRefs: [tc.ref] });
    const jar = makeZip([{ name: "com/acme/meshhelper/FileWriteProbePlugin.class", data: cls }]);
    const undeclared = scanJarBytecode(jar, []);
    assert.deepEqual(undeclared.undeclaredCapabilities, ["filesystem_io"], tc.label);
    assert.equal(undeclared.findings.length, 1, tc.label);
    assert.equal(
      evaluateAutoMergeEligibility({ bytecodeAudit: undeclared }).eligible,
      false,
      tc.label,
    );

    // file.read must NOT satisfy file-write APIs
    const readOnly = scanJarBytecode(jar, [{ id: "turboism.file.read" }]);
    assert.deepEqual(readOnly.undeclaredCapabilities, ["filesystem_io"], tc.label);
    assert.equal(readOnly.findings[0].declaredPermissionMatched, false, tc.label);

    const declared = scanJarBytecode(jar, [{ id: "turboism.file.write" }]);
    assert.deepEqual(declared.undeclaredCapabilities, [], tc.label);
    assert.equal(declared.findings[0].declaredPermissionMatched, true, tc.label);
  }

  // 5. Benign in-memory Formatter and ImageIO stream calls must NOT false-positive
  const benignClass = buildSyntheticClassBytes({
    methodRefs: [
      { owner: "java/util/Formatter", name: "<init>", descriptor: "()V" },
      { owner: "java/util/Formatter", name: "<init>", descriptor: "(Ljava/lang/Appendable;)V" },
      { owner: "java/util/Formatter", name: "<init>", descriptor: "(Ljava/io/OutputStream;)V" },
      {
        owner: "java/util/Formatter",
        name: "format",
        descriptor: "(Ljava/lang/String;[Ljava/lang/Object;)Ljava/util/Formatter;",
      },
      {
        owner: "javax/imageio/ImageIO",
        name: "read",
        descriptor: "(Ljava/io/InputStream;)Ljava/awt/image/BufferedImage;",
      },
      {
        owner: "javax/imageio/ImageIO",
        name: "read",
        descriptor: "(Ljavax/imageio/stream/ImageInputStream;)Ljava/awt/image/BufferedImage;",
      },
      {
        owner: "javax/imageio/ImageIO",
        name: "write",
        descriptor: "(Ljava/awt/image/RenderedImage;Ljava/lang/String;Ljava/io/OutputStream;)Z",
      },
    ],
  });
  const benignJar = makeZip([
    { name: "com/acme/meshhelper/BenignFormatterImageIoPlugin.class", data: benignClass },
  ]);
  const benignReport = scanJarBytecode(benignJar, []);
  assert.equal(benignReport.riskLevel, "low");
  assert.deepEqual(benignReport.findings, []);
  assert.deepEqual(benignReport.undeclaredCapabilities, []);
  assert.equal(evaluateAutoMergeEligibility({ bytecodeAudit: benignReport }).eligible, true);
});

test("bytecode scanner detects FileHandler, FileImageInput/OutputStream, FileSystems, InetAddress, JEditorPane, XML/XSLT, and JShell across sync and async scans without false positives on benign calls", async () => {
  // 1. File-write APIs: FileHandler, FileImageOutputStream, StreamResult(File/String)
  const fileWriteCases = [
    {
      label: "FileHandler(String)",
      ref: {
        owner: "java/util/logging/FileHandler",
        name: "<init>",
        descriptor: "(Ljava/lang/String;)V",
      },
    },
    {
      label: "FileImageOutputStream(File)",
      ref: {
        owner: "javax/imageio/stream/FileImageOutputStream",
        name: "<init>",
        descriptor: "(Ljava/io/File;)V",
      },
    },
    {
      label: "StreamResult(File)",
      ref: {
        owner: "javax/xml/transform/stream/StreamResult",
        name: "<init>",
        descriptor: "(Ljava/io/File;)V",
      },
    },
    {
      label: "StreamResult(String)",
      ref: {
        owner: "javax/xml/transform/stream/StreamResult",
        name: "<init>",
        descriptor: "(Ljava/lang/String;)V",
      },
    },
    {
      label: "StreamResult.setSystemId(File)",
      ref: {
        owner: "javax/xml/transform/stream/StreamResult",
        name: "setSystemId",
        descriptor: "(Ljava/io/File;)V",
      },
    },
  ];
  for (const tc of fileWriteCases) {
    const cls = buildSyntheticClassBytes({ methodRefs: [tc.ref] });
    const jar = makeZip([{ name: "com/acme/meshhelper/FileWriteApiPlugin.class", data: cls }]);
    const syncUndeclared = scanJarBytecode(jar, []);
    const asyncUndeclared = await scanJarBytecodeAsync(jar, []);
    assert.deepEqual(asyncUndeclared, syncUndeclared, tc.label);
    assert.deepEqual(syncUndeclared.undeclaredCapabilities, ["filesystem_io"], tc.label);
    assert.notEqual(syncUndeclared.riskLevel, "low", tc.label);
    assert.equal(syncUndeclared.findings.length, 1, tc.label);
    assert.equal(
      evaluateAutoMergeEligibility({ bytecodeAudit: syncUndeclared }).eligible,
      false,
      tc.label,
    );

    // file.read must NOT satisfy file-write APIs
    const readOnly = scanJarBytecode(jar, [{ id: "turboism.file.read" }]);
    assert.deepEqual(readOnly.undeclaredCapabilities, ["filesystem_io"], tc.label);
    assert.equal(readOnly.findings[0].declaredPermissionMatched, false, tc.label);

    const declared = scanJarBytecode(jar, [{ id: "turboism.file.write" }]);
    const asyncDeclared = await scanJarBytecodeAsync(jar, [{ id: "turboism.file.write" }]);
    assert.deepEqual(asyncDeclared, declared, tc.label);
    assert.deepEqual(declared.undeclaredCapabilities, [], tc.label);
    assert.equal(declared.findings[0].declaredPermissionMatched, true, tc.label);
  }

  // 2. File-read APIs: FileImageInputStream, DocumentBuilder.parse(File), SAXParser.parse(File, ...), StreamSource(File/String), FileSystems.getFileSystem
  const fileReadCases = [
    {
      label: "FileImageInputStream(File)",
      ref: {
        owner: "javax/imageio/stream/FileImageInputStream",
        name: "<init>",
        descriptor: "(Ljava/io/File;)V",
      },
    },
    {
      label: "DocumentBuilder.parse(File)",
      ref: {
        owner: "javax/xml/parsers/DocumentBuilder",
        name: "parse",
        descriptor: "(Ljava/io/File;)Lorg/w3c/dom/Document;",
      },
    },
    {
      label: "SAXParser.parse(File, DefaultHandler)",
      ref: {
        owner: "javax/xml/parsers/SAXParser",
        name: "parse",
        descriptor: "(Ljava/io/File;Lorg/xml/sax/helpers/DefaultHandler;)V",
      },
    },
    {
      label: "StreamSource(File)",
      ref: {
        owner: "javax/xml/transform/stream/StreamSource",
        name: "<init>",
        descriptor: "(Ljava/io/File;)V",
      },
    },
    {
      label: "StreamSource(String)",
      ref: {
        owner: "javax/xml/transform/stream/StreamSource",
        name: "<init>",
        descriptor: "(Ljava/lang/String;)V",
      },
    },
    {
      label: "FileSystems.getFileSystem(URI)",
      ref: {
        owner: "java/nio/file/FileSystems",
        name: "getFileSystem",
        descriptor: "(Ljava/net/URI;)Ljava/nio/file/FileSystem;",
      },
    },
  ];
  for (const tc of fileReadCases) {
    const cls = buildSyntheticClassBytes({ methodRefs: [tc.ref] });
    const jar = makeZip([{ name: "com/acme/meshhelper/FileReadApiPlugin.class", data: cls }]);
    const syncUndeclared = scanJarBytecode(jar, []);
    const asyncUndeclared = await scanJarBytecodeAsync(jar, []);
    assert.deepEqual(asyncUndeclared, syncUndeclared, tc.label);
    assert.deepEqual(syncUndeclared.undeclaredCapabilities, ["filesystem_io"], tc.label);
    assert.notEqual(syncUndeclared.riskLevel, "low", tc.label);
    assert.equal(
      evaluateAutoMergeEligibility({ bytecodeAudit: syncUndeclared }).eligible,
      false,
      tc.label,
    );

    // file.write alone must NOT satisfy read-only APIs
    const writeOnly = scanJarBytecode(jar, [{ id: "turboism.file.write" }]);
    assert.deepEqual(writeOnly.undeclaredCapabilities, ["filesystem_io"], tc.label);
    assert.equal(writeOnly.findings[0].declaredPermissionMatched, false, tc.label);

    const declared = scanJarBytecode(jar, [{ id: "turboism.file.read" }]);
    const asyncDeclared = await scanJarBytecodeAsync(jar, [{ id: "turboism.file.read" }]);
    assert.deepEqual(asyncDeclared, declared, tc.label);
    assert.deepEqual(declared.undeclaredCapabilities, [], tc.label);
    assert.equal(declared.findings[0].declaredPermissionMatched, true, tc.label);
  }

  // 3. FileSystems.newFileSystem accepts either file.read or file.write and blocks zero-permission JARs
  const newFsCls = buildSyntheticClassBytes({
    methodRefs: [
      {
        owner: "java/nio/file/FileSystems",
        name: "newFileSystem",
        descriptor: "(Ljava/net/URI;Ljava/util/Map;)Ljava/nio/file/FileSystem;",
      },
    ],
  });
  const newFsJar = makeZip([{ name: "com/acme/meshhelper/NewFsPlugin.class", data: newFsCls }]);
  const newFsUndeclared = scanJarBytecode(newFsJar, []);
  assert.deepEqual(await scanJarBytecodeAsync(newFsJar, []), newFsUndeclared);
  assert.deepEqual(newFsUndeclared.undeclaredCapabilities, ["filesystem_io"]);
  assert.notEqual(newFsUndeclared.riskLevel, "low");
  assert.equal(evaluateAutoMergeEligibility({ bytecodeAudit: newFsUndeclared }).eligible, false);
  assert.deepEqual(
    scanJarBytecode(newFsJar, [{ id: "turboism.file.read" }]).undeclaredCapabilities,
    [],
  );
  assert.deepEqual(
    scanJarBytecode(newFsJar, [{ id: "turboism.file.write" }]).undeclaredCapabilities,
    [],
  );

  // 4. Network APIs: InetAddress, JEditorPane URL ctor/setPage, DocumentBuilder/SAXParser String & InputSource
  const networkCases = [
    {
      label: "InetAddress.getByName",
      ref: {
        owner: "java/net/InetAddress",
        name: "getByName",
        descriptor: "(Ljava/lang/String;)Ljava/net/InetAddress;",
      },
    },
    {
      label: "JEditorPane(String)",
      ref: {
        owner: "javax/swing/JEditorPane",
        name: "<init>",
        descriptor: "(Ljava/lang/String;)V",
      },
    },
    {
      label: "JEditorPane(URL)",
      ref: {
        owner: "javax/swing/JEditorPane",
        name: "<init>",
        descriptor: "(Ljava/net/URL;)V",
      },
    },
    {
      label: "JEditorPane.setPage(String)",
      ref: {
        owner: "javax/swing/JEditorPane",
        name: "setPage",
        descriptor: "(Ljava/lang/String;)V",
      },
    },
    {
      label: "JEditorPane.setPage(URL)",
      ref: {
        owner: "javax/swing/JEditorPane",
        name: "setPage",
        descriptor: "(Ljava/net/URL;)V",
      },
    },
    {
      label: "DocumentBuilder.parse(String)",
      ref: {
        owner: "javax/xml/parsers/DocumentBuilder",
        name: "parse",
        descriptor: "(Ljava/lang/String;)Lorg/w3c/dom/Document;",
      },
    },
    {
      label: "DocumentBuilder.parse(InputSource)",
      ref: {
        owner: "javax/xml/parsers/DocumentBuilder",
        name: "parse",
        descriptor: "(Lorg/xml/sax/InputSource;)Lorg/w3c/dom/Document;",
      },
    },
    {
      label: "SAXParser.parse(String, DefaultHandler)",
      ref: {
        owner: "javax/xml/parsers/SAXParser",
        name: "parse",
        descriptor: "(Ljava/lang/String;Lorg/xml/sax/helpers/DefaultHandler;)V",
      },
    },
    {
      label: "SAXParser.parse(InputSource, DefaultHandler)",
      ref: {
        owner: "javax/xml/parsers/SAXParser",
        name: "parse",
        descriptor: "(Lorg/xml/sax/InputSource;Lorg/xml/sax/helpers/DefaultHandler;)V",
      },
    },
  ];
  for (const tc of networkCases) {
    const cls = buildSyntheticClassBytes({ methodRefs: [tc.ref] });
    const jar = makeZip([{ name: "com/acme/meshhelper/NetApiPlugin.class", data: cls }]);
    const syncUndeclared = scanJarBytecode(jar, []);
    const asyncUndeclared = await scanJarBytecodeAsync(jar, []);
    assert.deepEqual(asyncUndeclared, syncUndeclared, tc.label);
    assert.deepEqual(syncUndeclared.undeclaredCapabilities, ["network_io"], tc.label);
    assert.notEqual(syncUndeclared.riskLevel, "low", tc.label);
    assert.equal(
      evaluateAutoMergeEligibility({ bytecodeAudit: syncUndeclared }).eligible,
      false,
      tc.label,
    );

    const declared = scanJarBytecode(jar, [{ id: "turboism.network.fetch" }]);
    const asyncDeclared = await scanJarBytecodeAsync(jar, [{ id: "turboism.network.fetch" }]);
    assert.deepEqual(asyncDeclared, declared, tc.label);
    assert.deepEqual(declared.undeclaredCapabilities, [], tc.label);
    assert.equal(declared.riskLevel, "medium", tc.label);
    assert.equal(declared.findings[0].declaredPermissionMatched, true, tc.label);
  }

  // 5. Dynamic evaluation / XSLT: Transformer, TransformerFactory, jdk/jshell/*
  const dynamicCases = [
    {
      label: "Transformer.transform",
      ref: {
        owner: "javax/xml/transform/Transformer",
        name: "transform",
        descriptor: "(Ljavax/xml/transform/Source;Ljavax/xml/transform/Result;)V",
      },
    },
    {
      label: "TransformerFactory.newInstance",
      ref: {
        owner: "javax/xml/transform/TransformerFactory",
        name: "newInstance",
        descriptor: "()Ljavax/xml/transform/TransformerFactory;",
      },
    },
    {
      label: "JShell.create",
      ref: {
        owner: "jdk/jshell/JShell",
        name: "create",
        descriptor: "()Ljdk/jshell/JShell;",
      },
    },
    {
      label: "JShell.eval",
      ref: {
        owner: "jdk/jshell/JShell",
        name: "eval",
        descriptor: "(Ljava/lang/String;)Ljava/util/List;",
      },
    },
  ];
  for (const tc of dynamicCases) {
    const cls = buildSyntheticClassBytes({ methodRefs: [tc.ref] });
    const jar = makeZip([{ name: "com/acme/meshhelper/DynamicApiPlugin.class", data: cls }]);
    const syncUndeclared = scanJarBytecode(jar, []);
    const asyncUndeclared = await scanJarBytecodeAsync(jar, []);
    assert.deepEqual(asyncUndeclared, syncUndeclared, tc.label);
    assert.equal(syncUndeclared.riskLevel, "high", tc.label);
    assert.deepEqual(
      syncUndeclared.undeclaredCapabilities,
      ["dynamic_loading_or_reflection"],
      tc.label,
    );
    assert.equal(
      evaluateAutoMergeEligibility({ bytecodeAudit: syncUndeclared }).eligible,
      false,
      tc.label,
    );

    const declared = scanJarBytecode(jar, [{ id: "turboism.host.unsafe" }]);
    const asyncDeclared = await scanJarBytecodeAsync(jar, [{ id: "turboism.host.unsafe" }]);
    assert.deepEqual(asyncDeclared, declared, tc.label);
    assert.equal(declared.riskLevel, "medium", tc.label);
    assert.deepEqual(declared.undeclaredCapabilities, [], tc.label);
    assert.equal(declared.findings[0].declaredPermissionMatched, true, tc.label);
  }

  // 6. Benign usages must NOT false-positive
  const benignClass = buildSyntheticClassBytes({
    methodRefs: [
      {
        owner: "java/nio/file/FileSystems",
        name: "getDefault",
        descriptor: "()Ljava/nio/file/FileSystem;",
      },
      { owner: "javax/swing/JEditorPane", name: "<init>", descriptor: "()V" },
      {
        owner: "javax/swing/JEditorPane",
        name: "<init>",
        descriptor: "(Ljava/lang/String;Ljava/lang/String;)V",
      },
      {
        owner: "javax/swing/JEditorPane",
        name: "setText",
        descriptor: "(Ljava/lang/String;)V",
      },
      {
        owner: "javax/xml/parsers/DocumentBuilder",
        name: "parse",
        descriptor: "(Ljava/io/InputStream;)Lorg/w3c/dom/Document;",
      },
      {
        owner: "javax/xml/parsers/SAXParser",
        name: "parse",
        descriptor: "(Ljava/io/InputStream;Lorg/xml/sax/helpers/DefaultHandler;)V",
      },
      {
        owner: "javax/xml/transform/stream/StreamSource",
        name: "<init>",
        descriptor: "(Ljava/io/InputStream;)V",
      },
      {
        owner: "javax/xml/transform/stream/StreamResult",
        name: "<init>",
        descriptor: "(Ljava/io/OutputStream;)V",
      },
    ],
  });
  const benignNewJar = makeZip([
    { name: "com/acme/meshhelper/BenignLocalApiPlugin.class", data: benignClass },
  ]);
  const benignNewReport = scanJarBytecode(benignNewJar, []);
  assert.deepEqual(await scanJarBytecodeAsync(benignNewJar, []), benignNewReport);
  assert.equal(benignNewReport.riskLevel, "low");
  assert.deepEqual(benignNewReport.findings, []);
  assert.deepEqual(benignNewReport.undeclaredCapabilities, []);
  assert.equal(evaluateAutoMergeEligibility({ bytecodeAudit: benignNewReport }).eligible, true);
});
