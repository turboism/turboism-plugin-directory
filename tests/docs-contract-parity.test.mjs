import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { evaluateAutoMergeEligibility } from "../lib/submissions/auto-merge-policy.mjs";

const REPO_ROOT = process.cwd();
const KIB = 1024;
const MIB = 1024 * 1024;

function readRepoFile(...segments) {
  return readFileSync(path.join(REPO_ROOT, ...segments), "utf8");
}

function extractFunctionBody(source, fnSignaturePattern) {
  const match = fnSignaturePattern.exec(source);
  assert.ok(match, `Expected function matching ${fnSignaturePattern}`);
  const openBraceIndex = source.indexOf("{", match.index);
  assert.ok(openBraceIndex !== -1, "Expected opening brace for function body");

  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = openBraceIndex; i < source.length; i += 1) {
    const ch = source[i];
    const next = source[i + 1];

    if (inLineComment) {
      if (ch === "\n") inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === "*" && next === "/") {
        inBlockComment = false;
        i += 1;
      }
      continue;
    }
    if (inSingle) {
      if (ch === "\\") i += 1;
      else if (ch === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      if (ch === "\\") i += 1;
      else if (ch === '"') inDouble = false;
      continue;
    }
    if (inTemplate) {
      if (ch === "\\") i += 1;
      else if (ch === "`") inTemplate = false;
      continue;
    }

    if (ch === "/" && next === "/") {
      inLineComment = true;
      i += 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      inBlockComment = true;
      i += 1;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      continue;
    }
    if (ch === "`") {
      inTemplate = true;
      continue;
    }

    if (ch === "{") {
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        return source.slice(openBraceIndex + 1, i);
      }
    }
  }

  assert.fail("Unterminated function body while scanning source");
}

function extractAutoMergeReasonCodes(policySource) {
  const fnBody = extractFunctionBody(
    policySource,
    /export\s+function\s+evaluateAutoMergeEligibility\s*\(/,
  );
  const codes = [
    ...fnBody.matchAll(
      /\bmanualReviewReasons\.push\(\s*\{[^{}]*?\bcode\s*:\s*["']([a-z0-9_]+)["']/g,
    ),
  ].map((match) => match[1]);
  return [...new Set(codes)];
}

function extractNumericConst(source, constName) {
  const match = source.match(new RegExp(`const\\s+${constName}\\s*=\\s*([0-9_\\s*]+);`));
  assert.ok(match, `Expected numeric constant "${constName}"`);
  const factors = match[1].split("*").map((part) => {
    const cleaned = part.replace(/[_\s]+/g, "");
    assert.match(cleaned, /^\d+$/, `Invalid numeric factor "${part}" in "${constName}"`);
    return Number(cleaned);
  });
  const value = factors.reduce((acc, n) => acc * n, 1);
  assert.ok(Number.isSafeInteger(value) && value > 0, `Invalid value for "${constName}": ${value}`);
  return value;
}

function formatByteSize(bytes) {
  let human;
  if (bytes % MIB === 0) {
    human = `${bytes / MIB} MiB`;
  } else if (bytes % KIB === 0) {
    human = `${bytes / KIB} KiB`;
  } else {
    human = `${bytes} bytes`;
  }
  return {
    human,
    exact: bytes.toLocaleString("en-US"),
  };
}

function assertByteQuota(text, bytes, label) {
  const { human, exact } = formatByteSize(bytes);
  assert.ok(
    text.includes(`\`${human}\``),
    `${label} must document human-readable byte quota \`${human}\` (${bytes} bytes)`,
  );
  assert.ok(
    text.includes(`\`${exact}\` bytes`),
    `${label} must document exact byte quota \`${exact}\` bytes`,
  );
}

function assertCountQuota(text, count, label) {
  const formatted = count.toLocaleString("en-US");
  assert.ok(
    text.includes(`\`${formatted}\``),
    `${label} must document numeric quota \`${formatted}\``,
  );
}

function findMarkdownTableRow(sectionText, constraintLabel) {
  const lines = sectionText.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line.startsWith("|") || !line.endsWith("|")) continue;
    const cells = line
      .slice(1, -1)
      .split("|")
      .map((cell) => cell.trim());
    if (cells[0] === constraintLabel) {
      return cells;
    }
  }
  assert.fail(`Expected markdown table row "${constraintLabel}"`);
}

function findSectionLine(sectionText, needle, label) {
  const line = sectionText.split(/\r?\n/).find((candidate) => candidate.includes(needle));
  assert.ok(line, `Expected line containing "${needle}" in ${label}`);
  return line;
}

function extractReleaseCheckTaskLabels(scriptSource) {
  const blockMatch = scriptSource.match(/const\s+RELEASE_CHECK_TASKS\s*=\s*\[([\s\S]*?)\];/);
  assert.ok(blockMatch, "Expected RELEASE_CHECK_TASKS array in scripts/run-release-check.mjs");
  const labels = [...blockMatch[1].matchAll(/label:\s*"([^"]+)"/g)].map((match) => match[1]);
  assert.ok(labels.length > 0, "Expected at least one task label in RELEASE_CHECK_TASKS");
  return labels;
}

test("extractAutoMergeReasonCodes ignores unrelated code literals outside manualReviewReasons.push", () => {
  const syntheticPolicy = `
    const UNRELATED_ERROR = { code: "err_unrelated_top_level" };
    export function evaluateAutoMergeEligibility(manifest) {
      const helperError = { code: "err_unrelated_inside_fn" };
      const manualReviewReasons = [];
      manualReviewReasons.push({ code: "alpha_reason", message: "alpha" });
      if (helperError.code === "err_unrelated_inside_fn") {
        manualReviewReasons.push({
          code: "beta_reason",
          message: "beta",
        });
      }
      return { eligible: false, manualReviewReasons };
    }
    export function otherHelper() {
      const manualReviewReasons = [];
      manualReviewReasons.push({ code: "err_other_function" });
    }
  `;

  assert.deepEqual(extractAutoMergeReasonCodes(syntheticPolicy), ["alpha_reason", "beta_reason"]);
});

test("docs/submission-security-gate.md covers all auto-merge reason codes, capability categories, permissions, and Python archive rules", () => {
  const policySource = readRepoFile("lib", "submissions", "auto-merge-policy.mjs");
  const astRules = JSON.parse(readRepoFile("lib", "submissions", "python-ast-rules.json"));
  const publishContract = JSON.parse(readRepoFile("lib", "submissions", "publish-contract.json"));
  const gateDoc = readRepoFile("docs", "submission-security-gate.md");

  const reasonCodes = extractAutoMergeReasonCodes(policySource);
  assert.ok(
    reasonCodes.length > 0,
    "Expected at least one manual review reason code in auto-merge policy",
  );

  // Cross-check extracted codes against runtime evaluation so refactoring push syntax cannot silently drop coverage.
  const runtimeReasonCodes = new Set([
    ...evaluateAutoMergeEligibility(null).manualReviewReasons.map((reason) => reason.code),
    ...evaluateAutoMergeEligibility({
      bytecodeAudit: {
        riskLevel: "high",
        undeclaredCapabilities: ["network_io"],
        nativeExtensionFiles: ["native.so"],
        status: "skipped-python",
      },
    }).manualReviewReasons.map((reason) => reason.code),
  ]);
  for (const runtimeCode of runtimeReasonCodes) {
    assert.ok(
      reasonCodes.includes(runtimeCode),
      `extractAutoMergeReasonCodes must capture runtime reason code "${runtimeCode}"`,
    );
  }

  for (const code of reasonCodes) {
    const rowPattern = new RegExp(`^\\|\\s*\`${code}\`\\s*\\|`);
    const rowLine = gateDoc.split(/\r?\n/).find((line) => rowPattern.test(line.trim()));
    assert.ok(
      rowLine,
      `docs/submission-security-gate.md must document auto-merge reason code "${code}" in Section 1 table`,
    );
  }

  const categories = Object.values(astRules.capabilities.categories);
  assert.equal(categories.length, 5, "Expected 5 capability categories in python-ast-rules.json");
  for (const category of categories) {
    assert.ok(
      gateDoc.includes(`\`${category}\``),
      `docs/submission-security-gate.md must document capability category "${category}"`,
    );
  }

  const permissions = Object.values(astRules.capabilities.permissions);
  assert.equal(permissions.length, 5, "Expected 5 turboism.* permissions in python-ast-rules.json");
  for (const permission of permissions) {
    assert.ok(
      gateDoc.includes(`\`${permission}\``),
      `docs/submission-security-gate.md must document permission "${permission}"`,
    );
  }

  for (const [category, recommended] of Object.entries(
    astRules.capabilities.recommendedPermissionsByCategory,
  )) {
    const rowPattern = new RegExp(`^\\|\\s*\`${category}\`\\s*\\|`);
    const rowLine = gateDoc.split(/\r?\n/).find((line) => rowPattern.test(line.trim()));
    assert.ok(
      rowLine,
      `docs/submission-security-gate.md must include a table row mapping category "${category}"`,
    );
    for (const permission of recommended) {
      assert.ok(
        rowLine.includes(`\`${permission}\``),
        `docs/submission-security-gate.md row for "${category}" must map to "${permission}"`,
      );
    }
  }

  const section22Match = gateDoc.match(/### 2\.2[\s\S]*?(?=## 3\.)/);
  assert.ok(section22Match, "Expected Section 2.2 in docs/submission-security-gate.md");
  const section22 = section22Match[0];
  for (const highRiskCategory of astRules.capabilities.highRiskCategories) {
    assert.ok(
      section22.includes(`\`${highRiskCategory}\``),
      `Section 2.2 must document high-risk category "${highRiskCategory}"`,
    );
  }
  for (const undeclaredHighRiskCategory of astRules.capabilities.undeclaredHighRiskCategories) {
    assert.ok(
      section22.includes(`\`${undeclaredHighRiskCategory}\``),
      `Section 2.2 must document undeclared high-risk category "${undeclaredHighRiskCategory}"`,
    );
  }
  assert.ok(
    section22.includes(
      `\`undeclaredHighRiskCountThreshold: ${astRules.capabilities.undeclaredHighRiskCountThreshold}\``,
    ),
    "Section 2.2 must document undeclaredHighRiskCountThreshold",
  );

  for (const ext of publishContract.artifacts.python.disallowedArchiveExtensions) {
    assert.ok(
      gateDoc.includes(`\`${ext}\``),
      `docs/submission-security-gate.md must document disallowed Python archive extension "${ext}"`,
    );
  }

  for (const suffix of publishContract.artifacts.python.nativeExtensionSuffixes) {
    assert.ok(
      gateDoc.includes(`\`${suffix}\``),
      `docs/submission-security-gate.md must document native extension suffix "${suffix}"`,
    );
  }
});

test("docs/submission-security-gate.md Section 3 numeric quotas match publish-contract.json, bytecode-scan.mjs, and python-ast-rules.json", () => {
  const publishContract = JSON.parse(readRepoFile("lib", "submissions", "publish-contract.json"));
  const astRules = JSON.parse(readRepoFile("lib", "submissions", "python-ast-rules.json"));
  const bytecodeScanSource = readRepoFile("lib", "submissions", "bytecode-scan.mjs");
  const gateDoc = readRepoFile("docs", "submission-security-gate.md");

  const section31Match = gateDoc.match(/### 3\.1[\s\S]*?(?=### 3\.2)/);
  assert.ok(section31Match, "Expected Section 3.1 in docs/submission-security-gate.md");
  const section31 = section31Match[0];

  const { java, python } = publishContract.artifacts;

  const [, javaExt, pythonExt] = findMarkdownTableRow(section31, "File extension");
  assert.ok(javaExt.includes(`\`${java.extension}\``));
  assert.ok(pythonExt.includes(`\`${python.extension}\``));

  const [, javaMedia, pythonMedia] = findMarkdownTableRow(section31, "Media type");
  assert.ok(javaMedia.includes(`\`${java.mediaType}\``));
  assert.ok(pythonMedia.includes(`\`${python.mediaType}\``));

  const [, javaDescPath, pythonDescPath] = findMarkdownTableRow(section31, "Descriptor path");
  assert.ok(javaDescPath.includes(`\`${java.descriptorPath}\``));
  assert.ok(pythonDescPath.includes(`\`${python.descriptorPath}\``));

  const [, javaSchemas, pythonSchemas] = findMarkdownTableRow(
    section31,
    "Admitted `schemaVersion`",
  );
  for (const version of java.admittedSchemaVersions) {
    assert.ok(
      javaSchemas.includes(`\`${version}\``),
      `Section 3.1 Java admitted schemaVersion must include ${version}`,
    );
  }
  for (const version of python.admittedSchemaVersions) {
    assert.ok(
      pythonSchemas.includes(`\`${version}\``),
      `Section 3.1 Python admitted schemaVersion must include ${version}`,
    );
  }

  const [, javaMaxCompressed, pythonMaxCompressed] = findMarkdownTableRow(
    section31,
    "Max compressed size",
  );
  assertByteQuota(
    javaMaxCompressed,
    java.maxCompressedBytes,
    "Section 3.1 Java maxCompressedBytes",
  );
  assertByteQuota(
    pythonMaxCompressed,
    python.maxCompressedBytes,
    "Section 3.1 Python maxCompressedBytes",
  );

  const [, javaMaxUncompressed, pythonMaxUncompressed] = findMarkdownTableRow(
    section31,
    "Max uncompressed size",
  );
  assertByteQuota(
    javaMaxUncompressed,
    java.maxUncompressedBytes,
    "Section 3.1 Java maxUncompressedBytes",
  );
  assertByteQuota(
    pythonMaxUncompressed,
    python.maxUncompressedBytes,
    "Section 3.1 Python maxUncompressedBytes",
  );

  const [, javaMaxEntries, pythonMaxEntries] = findMarkdownTableRow(
    section31,
    "Max archive entries",
  );
  assertCountQuota(javaMaxEntries, java.maxEntries, "Section 3.1 Java maxEntries");
  assertCountQuota(pythonMaxEntries, python.maxEntries, "Section 3.1 Python maxEntries");

  const [, javaMaxDescriptor, pythonMaxDescriptor] = findMarkdownTableRow(
    section31,
    "Max descriptor size",
  );
  assertByteQuota(
    javaMaxDescriptor,
    java.maxDescriptorBytes,
    "Section 3.1 Java maxDescriptorBytes",
  );
  assertByteQuota(
    pythonMaxDescriptor,
    python.maxDescriptorBytes,
    "Section 3.1 Python maxDescriptorBytes",
  );

  const [, , pythonAdditional] = findMarkdownTableRow(section31, "Additional Python limits");
  assert.ok(
    pythonAdditional.includes(`\`maxCubismVersions\`: \`${python.maxCubismVersions}\``),
    "Section 3.1 must document Python maxCubismVersions",
  );
  assert.ok(
    pythonAdditional.includes(`\`maxCompressionRatio\`: \`${python.maxCompressionRatio}\``),
    "Section 3.1 must document Python maxCompressionRatio",
  );
  for (const lang of python.allowedLanguages) {
    assert.ok(
      pythonAdditional.includes(`\`${lang}\``),
      `Section 3.1 must document Python allowedLanguage "${lang}"`,
    );
  }
  assert.ok(
    pythonAdditional.includes(`\`${python.cubismSidecarFallbackPath}\``),
    "Section 3.1 must document Python cubismSidecarFallbackPath",
  );

  // Desktop catalog verifier & raw chunked staging upload note in Section 3.1
  const verifierNote = findSectionLine(section31, "Desktop catalog verifier note", "Section 3.1");
  const stableChannel = publishContract.desktopCatalogVerifierMaxBytesByChannel.stable;
  const betaChannel = publishContract.desktopCatalogVerifierMaxBytesByChannel.beta;
  assert.ok(
    verifierNote.includes(`\`${formatByteSize(stableChannel.maxArtifactBytes).human}\``) &&
      verifierNote.includes(`\`${stableChannel.runtimeVersion}\``),
    "Section 3.1 note must document stable desktop catalog verifier limit and runtimeVersion",
  );
  assert.ok(
    verifierNote.includes(`\`${formatByteSize(betaChannel.maxArtifactBytes).human}\``) &&
      verifierNote.includes(`\`${betaChannel.runtimeVersion}\``),
    "Section 3.1 note must document beta desktop catalog verifier limit and runtimeVersion",
  );
  assertByteQuota(
    verifierNote,
    publishContract.rawChunkedUploadMaxBytes,
    "Section 3.1 rawChunkedUploadMaxBytes",
  );

  // Section 3.2: JVM bytecode & Python AST static scanner quotas
  const section32Match = gateDoc.match(/### 3\.2[\s\S]*?(?=## 4\.)/);
  assert.ok(section32Match, "Expected Section 3.2 in docs/submission-security-gate.md");
  const section32 = section32Match[0];

  const maxClassBytes = extractNumericConst(bytecodeScanSource, "MAX_CLASS_BYTES");
  const maxTotalClassBytes = extractNumericConst(bytecodeScanSource, "MAX_TOTAL_CLASS_BYTES");
  assertByteQuota(
    findSectionLine(section32, "Max single `.class` entry size", "Section 3.2"),
    maxClassBytes,
    "Section 3.2 MAX_CLASS_BYTES",
  );
  assertByteQuota(
    findSectionLine(section32, "Max total decompressed `.class` bytes", "Section 3.2"),
    maxTotalClassBytes,
    "Section 3.2 MAX_TOTAL_CLASS_BYTES",
  );

  const { quotas } = astRules;
  const extensionsLine = findSectionLine(section32, "Scanned source extensions", "Section 3.2");
  for (const ext of quotas.pythonSourceExtensions) {
    assert.ok(
      extensionsLine.includes(`\`${ext}\``),
      `Section 3.2 must document Python source extension "${ext}"`,
    );
  }
  assertByteQuota(
    findSectionLine(section32, "`maxPythonFileBytes`", "Section 3.2"),
    quotas.maxPythonFileBytes,
    "Section 3.2 maxPythonFileBytes",
  );
  assertByteQuota(
    findSectionLine(section32, "`maxTotalPythonBytes`", "Section 3.2"),
    quotas.maxTotalPythonBytes,
    "Section 3.2 maxTotalPythonBytes",
  );
  assertCountQuota(
    findSectionLine(section32, "`maxPythonFiles`", "Section 3.2"),
    quotas.maxPythonFiles,
    "Section 3.2 maxPythonFiles",
  );
  assert.ok(
    findSectionLine(section32, "`defaultVendorDir`", "Section 3.2").includes(
      `\`${quotas.defaultVendorDir}\``,
    ),
    "Section 3.2 must document defaultVendorDir",
  );
  assertCountQuota(
    findSectionLine(section32, "`maxVendoredPythonFiles`", "Section 3.2"),
    quotas.maxVendoredPythonFiles,
    "Section 3.2 maxVendoredPythonFiles",
  );
  assertByteQuota(
    findSectionLine(section32, "`maxTotalVendoredPythonBytes`", "Section 3.2"),
    quotas.maxTotalVendoredPythonBytes,
    "Section 3.2 maxTotalVendoredPythonBytes",
  );
  assertCountQuota(
    findSectionLine(section32, "`maxAstDepth`", "Section 3.2"),
    quotas.maxAstDepth,
    "Section 3.2 maxAstDepth",
  );
});

test("AGENTS.md and README.md cover all release:check tasks and permission/AST scripts", () => {
  const releaseCheckSource = readRepoFile("scripts", "run-release-check.mjs");
  const pkg = JSON.parse(readRepoFile("package.json"));
  const agentsDoc = readRepoFile("AGENTS.md");
  const readmeDoc = readRepoFile("README.md");

  const taskLabels = extractReleaseCheckTaskLabels(releaseCheckSource);
  assert.equal(taskLabels.length, 9, "Expected 9 release:check tasks in run-release-check.mjs");

  for (const label of taskLabels) {
    assert.ok(
      agentsDoc.includes(`\`${label}\``),
      `AGENTS.md must document release:check task "${label}"`,
    );
    assert.ok(
      readmeDoc.includes(`\`${label}\``),
      `README.md must document release:check task "${label}"`,
    );
  }

  const requiredScripts = [
    "check:permissions",
    "sync:permissions",
    "check:ast-rules",
    "sync:ast-rules",
    "check:ast-parity",
    "check:publish-contract",
    "sync:publish-contract",
  ];
  for (const scriptName of requiredScripts) {
    assert.ok(
      typeof pkg.scripts?.[scriptName] === "string",
      `package.json must define script "${scriptName}"`,
    );
    assert.ok(agentsDoc.includes(scriptName), `AGENTS.md must document npm script "${scriptName}"`);
    assert.ok(readmeDoc.includes(scriptName), `README.md must document npm script "${scriptName}"`);
  }

  assert.ok(
    agentsDoc.includes("docs/submission-security-gate.md"),
    "AGENTS.md must link to docs/submission-security-gate.md",
  );
  assert.ok(
    readmeDoc.includes("docs/submission-security-gate.md"),
    "README.md must link to docs/submission-security-gate.md",
  );
});

test("docs/plugin-directory-api-v2.md and plugin-nomination template cover both .jar and .zip without stale JAR-only wording", () => {
  const apiDoc = readRepoFile("docs", "plugin-directory-api-v2.md");
  const nominationTemplate = readRepoFile(".github", "ISSUE_TEMPLATE", "plugin-nomination.md");

  // Section 5.3 must reference docs/submission-security-gate.md
  const section53Match = apiDoc.match(/### 5\.3[\s\S]*?(?=### 5\.4)/);
  assert.ok(section53Match, "Expected Section 5.3 in docs/plugin-directory-api-v2.md");
  assert.ok(
    section53Match[0].includes("submission-security-gate.md"),
    "Section 5.3 of docs/plugin-directory-api-v2.md must link to submission-security-gate.md",
  );

  // Reject stale JAR-only wording in docs/plugin-directory-api-v2.md
  const staleApiPatterns = [
    /A client MUST NOT install a JAR using only data returned by the dynamic discovery endpoint\./,
    /size, JAR hash, descriptor hash, identity, or strict JAR policy differs/,
    /tampered catalog\/signature\/hash\/key\/JAR\/descriptor\/category\/tag fixtures fail closed/,
    /production identity encoding and anonymous JAR download are measured/,
    /every cataloged JAR\b/,
    /zero measured JARs\b/,
    /non-empty JAR evidence\b/,
  ];
  for (const pattern of staleApiPatterns) {
    assert.doesNotMatch(
      apiDoc,
      pattern,
      `docs/plugin-directory-api-v2.md contains stale JAR-only wording matching ${pattern}`,
    );
  }

  // Nomination template must support both .jar and .zip and link to security gate docs
  assert.ok(
    nominationTemplate.includes(".jar") && nominationTemplate.includes(".zip"),
    ".github/ISSUE_TEMPLATE/plugin-nomination.md must mention both .jar and .zip artifacts",
  );
  assert.ok(
    nominationTemplate.includes("submission-security-gate.md"),
    ".github/ISSUE_TEMPLATE/plugin-nomination.md must link to submission-security-gate.md",
  );

  // Reject stale JAR-only wording in plugin-nomination.md
  const staleTemplatePatterns = [
    /publicly downloadable `?\.jar`? artifact\./,
    /Release JAR URL/,
    /正式版本 JAR 地址/,
  ];
  for (const pattern of staleTemplatePatterns) {
    assert.doesNotMatch(
      nominationTemplate,
      pattern,
      `.github/ISSUE_TEMPLATE/plugin-nomination.md contains stale JAR-only wording matching ${pattern}`,
    );
  }
});
