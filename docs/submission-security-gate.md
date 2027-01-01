# Plugin Submission Security Gate & Static Capability Audit

This specification documents the automated security gate and dual-runtime static capability scanners enforced by the Turboism Plugin Directory during plugin preflight, submission, and pull-request review.

Source of truth in this repository:

- Auto-merge eligibility gate: `lib/submissions/auto-merge-policy.mjs` (`evaluateAutoMergeEligibility`)
- Shared capability scoring: `lib/submissions/capability-scoring.mjs` (`computeRiskLevel`, `finalizeCapabilityFindings`)
- JVM bytecode scanner: `lib/submissions/bytecode-scan.mjs`
- Python AST scanner & rules: `lib/submissions/python-ast-scan.mjs`, `lib/submissions/python-ast-rules.json`
- Artifact & archive publish contract: `lib/submissions/publish-contract.json`

For the signed catalog format, endpoints, and artifact-to-descriptor binding rules, see [`docs/plugin-directory-api-v2.md`](plugin-directory-api-v2.md).

## 1. Auto-Merge Eligibility & Manual Review Triggers

`evaluateAutoMergeEligibility` in `lib/submissions/auto-merge-policy.mjs` is a zero-dependency policy gate shared between the Step 2 preflight wizard UI and the server submission pipeline.

A submission is eligible for automatic squash-merge (`eligible: true`) **only** when `manualReviewReasons` is empty. If one or more conditions below are triggered, the submission is held for manual maintainer security review (`eligible: false`):

| Reason Code                 | Trigger Condition                                                                                                                                             | How to Resolve / Troubleshoot                                                                                                                                                                                                                |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `missing_security_audit`    | `manifest.bytecodeAudit` is missing or not an object (returns immediately with `eligible: false`).                                                            | Ensure the preflight and submission pipeline completed static scanning and attached the security audit report to the submission manifest.                                                                                                    |
| `high_risk_level`           | `bytecodeAudit.riskLevel === "high"`.                                                                                                                         | Review all detected findings and declare any missing `turboism.*` permissions in `plugin.json`. Note that `process_execution` and `native_or_unsafe` findings are always scored as `high` risk and require manual review even when declared. |
| `undeclared_capabilities`   | `bytecodeAudit.undeclaredCapabilities` contains one or more capability categories whose recommended `turboism.*` permission is not declared in `plugin.json`. | Add the matching `turboism.*` permission(s) with clear `reason` strings to `plugin.json`, or remove unused sensitive imports/calls from the artifact.                                                                                        |
| `native_extension_binaries` | `bytecodeAudit.nativeExtensionFiles` lists one or more compiled native extension binaries inside a Python `.zip` archive.                                     | Remove unnecessary compiled native binaries (`.so`, `.pyd`, `.dll`, `.dylib`) for pure-Python plugins. If native binaries are legitimately required, expect manual maintainer review.                                                        |
| `skipped_python_audit`      | `bytecodeAudit.status === "skipped-python"`, indicating the Python AST static audit was skipped instead of completing.                                        | Re-run preflight with a valid Python `.zip` artifact so the deterministic Python AST scanner produces a complete `python-ast` audit report.                                                                                                  |

## 2. Dual-Runtime Static Capability Scanning

Neither scanner executes submitted plugin code:

- **Java `.jar` artifacts** are inspected by `lib/submissions/bytecode-scan.mjs`, which parses `.class` constant pools, method references, and `ACC_NATIVE` method flags.
- **Python `.zip` artifacts** are inspected by `lib/submissions/python-ast-scan.mjs` using the rule definitions in `lib/submissions/python-ast-rules.json`, which tokenizes and parses Python source files (`.py`, `.pyw`) to analyze imports, attribute accesses, dynamic builtins, reflection, and alias chains.

Both scanners map findings into the same five capability categories and compare them against the plugin's declared `plugin.json` permissions.

### 2.1 Capability Categories & Recommended Permissions

| Capability Category             | Recommended `turboism.*` Permission(s)      | Typical Signals Detected                                                                                                                                                                                                                                                                                                       |
| ------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `process_execution`             | `turboism.process.run`                      | **JVM**: `ProcessBuilder`, `Runtime.exec`, `Desktop` launch methods (`open`, `edit`, `print`, `browseFileDirectory`). **Python**: `subprocess`, `pty`, `multiprocessing`, `concurrent.futures`, `asyncio.create_subprocess_*`, `os.system`/`popen`/`fork`/`spawn*`/`exec*`/`startfile`.                                        |
| `network_io`                    | `turboism.network.fetch`                    | **JVM**: `java.net.http.*`, `Socket`, `ServerSocket`, `DatagramSocket`, `URLConnection`, `URL.openConnection`/`openStream`. **Python**: `socket`, `ssl`, `http`, `urllib`, `urllib3`, `requests`, `httpx`, `aiohttp`, `websockets`, `ftplib`, `smtplib`, `asyncio.open_connection`/`start_server`.                             |
| `filesystem_io`                 | `turboism.file.read`, `turboism.file.write` | **JVM**: `java.nio.file.Files`, `FileChannel`, `FileInputStream`/`FileOutputStream`, `File` read/write methods, `ImageIO` file I/O. **Python**: `open`/`io.open`, `os`/`shutil`/`tempfile`/`pathlib` read and write APIs, `tarfile`, `zipfile`, `gzip`, `bz2`, `lzma`, `sqlite3`, `codecs`.                                    |
| `native_or_unsafe`              | `turboism.host.unsafe`                      | **JVM**: `ACC_NATIVE` methods, `System.load`/`loadLibrary`, `sun.misc.Unsafe`. **Python**: `ctypes`, `cffi`, `mmap`, `fcntl`, `winreg`, `msvcrt`.                                                                                                                                                                              |
| `dynamic_loading_or_reflection` | `turboism.host.unsafe`                      | **JVM**: `Class.forName`, `ClassLoader`, `java.lang.reflect.*`, `MethodHandles`. **Python**: `eval`, `exec`, `compile`, `__import__`, `importlib`, `runpy`, `pickle`, `marshal`, `getattr`/`setattr`/`delattr`, `globals`/`locals`/`vars`, sensitive dunder attributes (e.g. `__subclasses__`, `__globals__`, `__builtins__`). |

### 2.2 Risk Level Scoring Rules

`computeRiskLevel` in `lib/submissions/capability-scoring.mjs` (aligned with `capabilities` in `lib/submissions/python-ast-rules.json`) assigns one of three risk levels (`low`, `medium`, `high`):

1. **`low`**: Zero sensitive capability findings were detected (`findings.length === 0`).
2. **`high`**: Any of the following holds:
   - At least one finding belongs to a high-risk category (`highRiskCategories`: `process_execution` or `native_or_unsafe`), even if the corresponding permission is declared.
   - An undeclared finding belongs to `undeclaredHighRiskCategories` (`dynamic_loading_or_reflection`).
   - At least `2` distinct capability categories are undeclared (`undeclaredHighRiskCountThreshold: 2`).
3. **`medium`**: At least one sensitive capability finding was detected, and none of the `high` criteria apply (for example, declared `network_io` or `filesystem_io`, or a single undeclared non-high-risk category).

## 3. Artifact & Scanner Quotas

### 3.1 Archive Publish Contract (`lib/submissions/publish-contract.json`)

| Constraint               | Java (`.jar`)                   | Python (`.zip`)                                                                                                                                          |
| ------------------------ | ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| File extension           | `.jar`                          | `.zip`                                                                                                                                                   |
| Media type               | `application/java-archive`      | `application/zip`                                                                                                                                        |
| Descriptor path          | `META-INF/turboism/plugin.json` | `plugin.json` (archive root or single top-level folder)                                                                                                  |
| Admitted `schemaVersion` | `3`, `4`, `5`                   | `2`, `3`, `4`, `5`                                                                                                                                       |
| Max compressed size      | `32 MiB` (`33,554,432` bytes)   | `32 MiB` (`33,554,432` bytes)                                                                                                                            |
| Max uncompressed size    | `128 MiB` (`134,217,728` bytes) | `128 MiB` (`134,217,728` bytes)                                                                                                                          |
| Max archive entries      | `65,536`                        | `2,048`                                                                                                                                                  |
| Max descriptor size      | `1 MiB` (`1,048,576` bytes)     | `64 KiB` (`65,536` bytes)                                                                                                                                |
| Additional Python limits | —                               | `maxCubismVersions`: `100`, `maxCompressionRatio`: `100`, `allowedLanguages`: `py` / `python`, sidecar fallback `META-INF/turboism/cubism-versions.json` |

> Desktop catalog verifier note: `publish-contract.json` sets the recommended stable-channel client limit to `16 MiB` (`<= 0.70.16`) and `32 MiB` on beta (`>= 0.70.19-beta.1`). Raw chunked staging uploads allow up to `128 MiB` (`134,217,728` bytes) before archive validation.

### 3.2 Static Scanner Quotas

- **JVM bytecode scanner (`lib/submissions/bytecode-scan.mjs`)**:
  - Max single `.class` entry size: `4 MiB` (`4,194,304` bytes)
  - Max total decompressed `.class` bytes: `32 MiB` (`33,554,432` bytes)
- **Python AST scanner (`lib/submissions/python-ast-rules.json`)**:
  - Scanned source extensions: `.py`, `.pyw`
  - `maxPythonFileBytes`: `2 MiB` (`2,097,152` bytes) per source file
  - `maxTotalPythonBytes`: `16 MiB` (`16,777,216` bytes) across non-vendored Python files
  - `maxPythonFiles`: `512` non-vendored Python files
  - `defaultVendorDir`: `vendor`
  - `maxVendoredPythonFiles`: `1,024` vendored Python files
  - `maxTotalVendoredPythonBytes`: `32 MiB` (`33,554,432` bytes) across vendored Python files
  - `maxAstDepth`: `128`

## 4. Python Archive Extension Restrictions

Python `.zip` archives are subject to two distinct extension policies defined in `lib/submissions/publish-contract.json`:

- **Disallowed archive extensions (`disallowedArchiveExtensions`) — rejected outright**:
  - `.pyc`, `.pyo`, `.whl`, `.egg`
  - Archives containing precompiled bytecode or nested Python package archives fail validation and cannot be submitted. Strip `__pycache__`, `.pyc`/`.pyo`, and `.whl`/`.egg` files before packaging.
- **Native extension binary suffixes (`nativeExtensionSuffixes`) — triggers manual review**:
  - `.so` (including versioned shared objects such as `.so.1` or `.so.3.12`), `.pyd`, `.dll`, `.dylib`
  - Detected native binaries are recorded in `bytecodeAudit.nativeExtensionFiles` and trigger the `native_extension_binaries` manual review gate.

## 5. Pre-Submission Self-Check for Plugin Authors

Before opening a submission or plugin nomination:

1. Verify your release artifact is a valid Java `.jar` (`META-INF/turboism/plugin.json`, schema v3–v5) or Python `.zip` (`plugin.json`, schema v2–v5) within the size and entry quotas above.
2. Declare every required `turboism.*` permission in `plugin.json` with a concise `reason` so static scanning does not report `undeclared_capabilities`.
3. For Python `.zip` releases, exclude `.pyc`, `.pyo`, `.whl`, and `.egg` files, and avoid bundling `.so`, `.pyd`, `.dll`, or `.dylib` native binaries unless necessary (which requires manual review).
4. Review the Step 2 preflight security audit output before submitting; any manual review reason code listed in Section 1 will route the PR to maintainer security review rather than auto-merge.
