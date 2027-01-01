import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import {
  RE_HALF_OPEN_RANGE,
  RE_HOST_VERSION,
  RE_STRICT_VERSION,
  compareVersions,
  parseStrictVersion,
  parseVersionRange,
  rangeContains,
} from "../lib/semver-range.mjs";
import * as catalog from "../lib/catalog-v2/catalog.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");

test("lib/semver-range.mjs has zero Node built-in or third-party imports", () => {
  const source = readFileSync(path.join(REPO_ROOT, "lib/semver-range.mjs"), "utf8");
  assert.doesNotMatch(source, /\bimport\b/);
  assert.doesNotMatch(source, /\brequire\s*\(/);
  assert.doesNotMatch(source, /node:/);
});

test("catalog.mjs re-exports identical semver range functions", () => {
  assert.equal(catalog.parseStrictVersion, parseStrictVersion);
  assert.equal(catalog.compareVersions, compareVersions);
  assert.equal(catalog.parseVersionRange, parseVersionRange);
  assert.equal(catalog.rangeContains, rangeContains);
});

test("regex constants match expected strict, half-open, and host version formats", () => {
  assert.equal(RE_STRICT_VERSION.test("0.0.0"), true);
  assert.equal(RE_STRICT_VERSION.test("1.23.456"), true);
  assert.equal(RE_STRICT_VERSION.test("01.0.0"), false);
  assert.equal(RE_STRICT_VERSION.test(" 1.0.0"), false);

  assert.equal(RE_HALF_OPEN_RANGE.test("[0.67.0,1.0.0)"), true);
  assert.equal(RE_HALF_OPEN_RANGE.test("[0.67.0,)"), true);
  assert.equal(RE_HALF_OPEN_RANGE.test("[01.0.0,2.0.0)"), false);
  assert.equal(RE_HALF_OPEN_RANGE.test("(1.0.0,2.0.0)"), false);
  assert.equal(RE_HALF_OPEN_RANGE.test("[1.0.0,2.0.0]"), false);

  assert.equal(RE_HOST_VERSION.test("5.3.02"), true);
  assert.equal(RE_HOST_VERSION.test("5.3.0"), true);
  assert.equal(RE_HOST_VERSION.test("5.3"), false);
});

test("parseStrictVersion parses strict MAJOR.MINOR.PATCH and rejects malformed inputs", () => {
  assert.deepEqual(parseStrictVersion("0.0.0"), [0, 0, 0]);
  assert.deepEqual(parseStrictVersion("1.2.3"), [1, 2, 3]);
  assert.deepEqual(parseStrictVersion("10.20.30"), [10, 20, 30]);

  for (const invalid of [
    "",
    " 1.0.0",
    "1.0.0 ",
    "01.0.0",
    "1.02.0",
    "1.0.03",
    "1.0",
    "1.0.0.0",
    "v1.0.0",
    "1.0.0-alpha.1",
    null,
    undefined,
    123,
    {},
    ["1.0.0"],
  ]) {
    assert.equal(parseStrictVersion(invalid), null);
  }
});

test("compareVersions orders version tuples by major, minor, then patch", () => {
  assert.equal(compareVersions([1, 2, 3], [1, 2, 3]), 0);
  assert.ok(compareVersions([0, 9, 9], [1, 0, 0]) < 0);
  assert.ok(compareVersions([1, 0, 0], [0, 9, 9]) > 0);
  assert.ok(compareVersions([1, 2, 9], [1, 3, 0]) < 0);
  assert.ok(compareVersions([1, 3, 0], [1, 2, 9]) > 0);
  assert.ok(compareVersions([1, 2, 3], [1, 2, 4]) < 0);
  assert.ok(compareVersions([1, 2, 4], [1, 2, 3]) > 0);
});

test("parseVersionRange parses exact, bounded [a,b), and unbounded [a,) ranges", () => {
  assert.deepEqual(parseVersionRange("1.2.3"), {
    lower: [1, 2, 3],
    upper: null,
    exact: true,
  });
  assert.deepEqual(parseVersionRange("[1.0.0,2.0.0)"), {
    lower: [1, 0, 0],
    upper: [2, 0, 0],
    exact: false,
  });
  assert.deepEqual(parseVersionRange("[0.67.0,)"), {
    lower: [0, 67, 0],
    upper: null,
    exact: false,
  });
});

test("parseVersionRange rejects inverted, empty, leading-zero, and non-string ranges", () => {
  for (const invalid of [
    "[2.0.0,1.0.0)",
    "[1.0.0,1.0.0)",
    "[1.2.3,1.2.3)",
    "[01.0.0,2.0.0)",
    "[1.0.0,02.0.0)",
    "[01.0.0,)",
    "01.0.0",
    "(1.0.0,2.0.0)",
    "[1.0.0,2.0.0]",
    "[,1.0.0)",
    "1.0",
    "",
    null,
    undefined,
    42,
    {},
  ]) {
    assert.equal(parseVersionRange(invalid), null, `expected ${String(invalid)} to be rejected`);
  }
});

test("parseVersionRange rejects whitespace by default and trims only when options.trim === true", () => {
  const paddedInputs = [
    [" 1.2.3 ", { lower: [1, 2, 3], upper: null, exact: true }],
    [" [1.0.0,2.0.0) ", { lower: [1, 0, 0], upper: [2, 0, 0], exact: false }],
    ["\t[0.67.0,)\n", { lower: [0, 67, 0], upper: null, exact: false }],
  ];

  for (const [input, expected] of paddedInputs) {
    assert.equal(parseVersionRange(input), null);
    assert.equal(parseVersionRange(input, undefined), null);
    assert.equal(parseVersionRange(input, {}), null);
    assert.equal(parseVersionRange(input, { trim: false }), null);
    // Non-boolean truthy values and array callback indices must not enable trimming.
    assert.equal(parseVersionRange(input, { trim: 1 }), null);
    assert.equal(parseVersionRange(input, { trim: "true" }), null);
    assert.equal(parseVersionRange(input, 1), null);
    assert.equal(parseVersionRange(input, true), null);

    assert.deepEqual(parseVersionRange(input, { trim: true }), expected);
  }

  assert.deepEqual([" 1.2.3 ", " [1.0.0,2.0.0) "].map(parseVersionRange), [null, null]);
  assert.equal(parseVersionRange(" [2.0.0,1.0.0) ", { trim: true }), null);
  assert.equal(parseVersionRange(" [1.0.0,1.0.0) ", { trim: true }), null);
});

test("rangeContains evaluates exact, legacy exact, bounded, and unbounded boundaries", () => {
  const exactRange = parseVersionRange("1.2.3");
  assert.equal(rangeContains(exactRange, [1, 2, 2]), false);
  assert.equal(rangeContains(exactRange, [1, 2, 3]), true);
  assert.equal(rangeContains(exactRange, [1, 2, 4]), false);

  // Legacy exact range shape with exact === undefined and upper === null.
  const legacyExactRange = { lower: [1, 2, 3], upper: null };
  assert.equal(rangeContains(legacyExactRange, [1, 2, 2]), false);
  assert.equal(rangeContains(legacyExactRange, [1, 2, 3]), true);
  assert.equal(rangeContains(legacyExactRange, [1, 2, 4]), false);

  const boundedRange = parseVersionRange("[1.0.0,2.0.0)");
  assert.equal(rangeContains(boundedRange, [0, 9, 9]), false);
  assert.equal(rangeContains(boundedRange, [1, 0, 0]), true);
  assert.equal(rangeContains(boundedRange, [1, 5, 0]), true);
  assert.equal(rangeContains(boundedRange, [1, 99, 99]), true);
  assert.equal(rangeContains(boundedRange, [2, 0, 0]), false);
  assert.equal(rangeContains(boundedRange, [2, 0, 1]), false);

  const unboundedRange = parseVersionRange("[0.67.0,)");
  assert.equal(rangeContains(unboundedRange, [0, 66, 9]), false);
  assert.equal(rangeContains(unboundedRange, [0, 67, 0]), true);
  assert.equal(rangeContains(unboundedRange, [0, 68, 0]), true);
  assert.equal(rangeContains(unboundedRange, [99, 0, 0]), true);
});
