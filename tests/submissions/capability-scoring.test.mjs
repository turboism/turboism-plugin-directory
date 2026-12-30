import assert from "node:assert/strict";
import test from "node:test";
import {
  CAPABILITY_CATEGORIES,
  PERMISSION_FILE_READ,
  PERMISSION_FILE_WRITE,
  PERMISSION_HOST_UNSAFE,
  PERMISSION_NETWORK_FETCH,
  PERMISSION_PROCESS_RUN,
  RISK_LEVELS,
  computeRiskLevel,
  finalizeCapabilityFindings,
  normalizeDeclaredPermissions,
} from "../../lib/submissions/capability-scoring.mjs";
import {
  CAPABILITY_CATEGORIES as BYTECODE_CAPABILITY_CATEGORIES,
  RISK_LEVELS as BYTECODE_RISK_LEVELS,
} from "../../lib/submissions/bytecode-scan.mjs";

test("capability-scoring exports permission constants and bytecode-scan re-exports enums", () => {
  assert.equal(PERMISSION_PROCESS_RUN, "turboism.process.run");
  assert.equal(PERMISSION_NETWORK_FETCH, "turboism.network.fetch");
  assert.equal(PERMISSION_FILE_READ, "turboism.file.read");
  assert.equal(PERMISSION_FILE_WRITE, "turboism.file.write");
  assert.equal(PERMISSION_HOST_UNSAFE, "turboism.host.unsafe");

  assert.strictEqual(BYTECODE_CAPABILITY_CATEGORIES, CAPABILITY_CATEGORIES);
  assert.strictEqual(BYTECODE_RISK_LEVELS, RISK_LEVELS);
  assert.equal(Object.isFrozen(CAPABILITY_CATEGORIES), true);
  assert.equal(Object.isFrozen(RISK_LEVELS), true);
});

test("normalizeDeclaredPermissions trims whitespace and ignores invalid or blank entries", () => {
  assert.deepEqual([...normalizeDeclaredPermissions(null)], []);
  assert.deepEqual([...normalizeDeclaredPermissions(undefined)], []);
  assert.deepEqual([...normalizeDeclaredPermissions("turboism.network.fetch")], []);
  assert.deepEqual([...normalizeDeclaredPermissions({ id: "turboism.network.fetch" })], []);
  assert.deepEqual([...normalizeDeclaredPermissions(42)], []);

  const normalized = normalizeDeclaredPermissions([
    null,
    undefined,
    123,
    {},
    { id: null },
    { id: 42 },
    "",
    "   \t\n  ",
    { id: "" },
    { id: "   \r\n " },
    "  turboism.network.fetch  ",
    { id: "\tturboism.file.read\n" },
    "turboism.network.fetch",
  ]);

  assert.deepEqual([...normalized].sort(), ["turboism.file.read", "turboism.network.fetch"]);

  // Passing an already-normalized Set reuses the same instance directly.
  assert.strictEqual(normalizeDeclaredPermissions(normalized), normalized);
});

test("computeRiskLevel enforces low, medium, and high thresholds", () => {
  assert.equal(computeRiskLevel([], []), RISK_LEVELS.LOW);

  // High-risk categories always produce high risk even when declared.
  assert.equal(
    computeRiskLevel([{ category: CAPABILITY_CATEGORIES.PROCESS_EXECUTION }], []),
    RISK_LEVELS.HIGH,
  );
  assert.equal(
    computeRiskLevel([{ category: CAPABILITY_CATEGORIES.NATIVE_OR_UNSAFE }], []),
    RISK_LEVELS.HIGH,
  );

  // Undeclared dynamic_loading_or_reflection is high; declared alone is medium.
  assert.equal(
    computeRiskLevel(
      [{ category: CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION }],
      [CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION],
    ),
    RISK_LEVELS.HIGH,
  );
  assert.equal(
    computeRiskLevel([{ category: CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION }], []),
    RISK_LEVELS.MEDIUM,
  );

  // Two or more undeclared categories escalate to high; one undeclared stays medium.
  assert.equal(
    computeRiskLevel(
      [
        { category: CAPABILITY_CATEGORIES.NETWORK_IO },
        { category: CAPABILITY_CATEGORIES.FILESYSTEM_IO },
      ],
      [CAPABILITY_CATEGORIES.FILESYSTEM_IO, CAPABILITY_CATEGORIES.NETWORK_IO],
    ),
    RISK_LEVELS.HIGH,
  );
  assert.equal(
    computeRiskLevel(
      [
        { category: CAPABILITY_CATEGORIES.NETWORK_IO },
        { category: CAPABILITY_CATEGORIES.FILESYSTEM_IO },
      ],
      [CAPABILITY_CATEGORIES.NETWORK_IO],
    ),
    RISK_LEVELS.MEDIUM,
  );
  assert.equal(
    computeRiskLevel(
      [
        { category: CAPABILITY_CATEGORIES.NETWORK_IO },
        { category: CAPABILITY_CATEGORIES.FILESYSTEM_IO },
      ],
      [],
    ),
    RISK_LEVELS.MEDIUM,
  );
});

test("finalizeCapabilityFindings sorts findings, deduplicates undeclared capabilities, and preserves input array", () => {
  assert.deepEqual(finalizeCapabilityFindings([]), {
    findings: [],
    undeclaredCapabilities: [],
    riskLevel: RISK_LEVELS.LOW,
  });

  const input = [
    {
      category: CAPABILITY_CATEGORIES.NETWORK_IO,
      className: "pkg/B",
      symbol: "z",
      declaredPermissionMatched: false,
    },
    {
      category: CAPABILITY_CATEGORIES.FILESYSTEM_IO,
      className: "pkg/B",
      symbol: "write",
      declaredPermissionMatched: false,
    },
    {
      category: CAPABILITY_CATEGORIES.NETWORK_IO,
      className: "pkg/A",
      symbol: "connect",
      declaredPermissionMatched: false,
    },
    {
      category: CAPABILITY_CATEGORIES.NETWORK_IO,
      className: "pkg/B",
      symbol: "a",
      declaredPermissionMatched: true,
    },
    {
      category: CAPABILITY_CATEGORIES.FILESYSTEM_IO,
      className: "pkg/B",
      symbol: "read",
      declaredPermissionMatched: false,
    },
  ];
  const originalOrder = input.map((item) => `${item.category}:${item.className}:${item.symbol}`);

  const result = finalizeCapabilityFindings(input);

  // Caller's input array must not be mutated.
  assert.deepEqual(
    input.map((item) => `${item.category}:${item.className}:${item.symbol}`),
    originalOrder,
  );
  assert.notStrictEqual(result.findings, input);

  assert.deepEqual(
    result.findings.map((item) => `${item.category}:${item.className}:${item.symbol}`),
    [
      "filesystem_io:pkg/B:read",
      "filesystem_io:pkg/B:write",
      "network_io:pkg/A:connect",
      "network_io:pkg/B:a",
      "network_io:pkg/B:z",
    ],
  );
  assert.deepEqual(result.undeclaredCapabilities, [
    CAPABILITY_CATEGORIES.FILESYSTEM_IO,
    CAPABILITY_CATEGORIES.NETWORK_IO,
  ]);
  assert.equal(result.riskLevel, RISK_LEVELS.HIGH);
});
