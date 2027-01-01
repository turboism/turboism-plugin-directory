// Pure JavaScript deterministic Python AST static capability analyzer for plugin ZIP archives.
// Never executes submitted Python code; tokenizes and parses Python AST structures (imports,
// from-imports, attribute accesses, and calls) to detect sensitive capabilities and compare
// them against declared plugin.json permissions.
import {
  MAX_ARTIFACT_SIZE,
  MAX_JAR_ENTRIES,
  parseStrictJsonBytes,
} from "../catalog-v2/catalog.mjs";
import { MAX_PYTHON_MANIFEST_BYTES } from "../catalog-v2/python-manifest.mjs";
import { resolveParsedArchiveContext } from "../zip/archive-reader.mjs";
import {
  PERMISSION_FILE_READ,
  PERMISSION_FILE_WRITE,
  PERMISSION_HOST_UNSAFE,
  PERMISSION_NETWORK_FETCH,
  PERMISSION_PROCESS_RUN,
} from "../permissions/taxonomy.mjs";
import {
  CAPABILITY_CATEGORIES,
  finalizeCapabilityFindings,
  normalizeDeclaredPermissions,
} from "./capability-scoring.mjs";
import publishContract from "./publish-contract.json" with { type: "json" };
import pythonAstRules from "./python-ast-rules.json" with { type: "json" };

const PYTHON_AST_QUOTAS = pythonAstRules.quotas;
const PYTHON_AST_RULE_SETS = pythonAstRules.rules;

function requireRuleStringSet(key) {
  const value = PYTHON_AST_RULE_SETS?.[key];
  if (
    !Array.isArray(value) ||
    value.some((item) => typeof item !== "string" || item.length === 0)
  ) {
    throw new Error(`Malformed python-ast-rules.json: rules.${key} must be a list of strings.`);
  }
  return new Set(value);
}

const MAX_PYTHON_FILE_BYTES = PYTHON_AST_QUOTAS.maxPythonFileBytes;
const MAX_TOTAL_PYTHON_BYTES = PYTHON_AST_QUOTAS.maxTotalPythonBytes;
const MAX_PYTHON_FILES = PYTHON_AST_QUOTAS.maxPythonFiles;
const MAX_VENDORED_PYTHON_FILES = PYTHON_AST_QUOTAS.maxVendoredPythonFiles;
const MAX_TOTAL_VENDORED_PYTHON_BYTES = PYTHON_AST_QUOTAS.maxTotalVendoredPythonBytes;
const MAX_AST_DEPTH = PYTHON_AST_QUOTAS.maxAstDepth;
const ASYNC_SCAN_YIELD_BYTES = 256 * 1024;
const ASYNC_SCAN_YIELD_ENTRIES = 8;
const PYTHON_SOURCE_EXTENSIONS = Object.freeze([...PYTHON_AST_QUOTAS.pythonSourceExtensions]);

const NATIVE_EXTENSION_SUFFIXES = Object.freeze([
  ...publishContract.artifacts.python.nativeExtensionSuffixes,
]);
const VERSIONED_SO_PATTERN = /\.so\.\d+(?:\.\d+)*$/;

const PROCESS_MODULES = requireRuleStringSet("processModules");
const OS_LIKE_MODULES = requireRuleStringSet("osLikeModules");
const IO_LIKE_MODULES = requireRuleStringSet("ioLikeModules");
const PARTIAL_SENSITIVE_MODULES = requireRuleStringSet("partialSensitiveModules");
const IO_OPEN_ATTRS = requireRuleStringSet("ioOpenAttrs");
const ASYNCIO_PROCESS_ATTRS = requireRuleStringSet("asyncioProcessAttrs");
const ASYNCIO_NETWORK_ATTRS = requireRuleStringSet("asyncioNetworkAttrs");
const SYS_DYNAMIC_ATTRS = requireRuleStringSet("sysDynamicAttrs");
const SYS_DYNAMIC_ATTRS_IS_MODULES_ONLY =
  SYS_DYNAMIC_ATTRS.size === 1 && SYS_DYNAMIC_ATTRS.has("modules");
const OPERATOR_DYNAMIC_ATTRS = requireRuleStringSet("operatorDynamicAttrs");
const TEMPFILE_WRITE_ATTRS = requireRuleStringSet("tempfileWriteAttrs");
const OS_PROCESS_ATTRS = requireRuleStringSet("osProcessAttrs");
const FILESYSTEM_MODULES = requireRuleStringSet("filesystemModules");

const NETWORK_MODULES = requireRuleStringSet("networkModules");

const NATIVE_UNSAFE_MODULES = requireRuleStringSet("nativeUnsafeModules");

const DYNAMIC_MODULES = requireRuleStringSet("dynamicModules");

const DYNAMIC_BUILTINS = requireRuleStringSet("dynamicBuiltins");
const REFLECTION_BUILTINS = requireRuleStringSet("reflectionBuiltins");
const NAMESPACE_REFLECTION_BUILTINS = requireRuleStringSet("namespaceReflectionBuiltins");
const DYNAMIC_IDENTIFIER_TOKENS = new Set([
  ...DYNAMIC_BUILTINS,
  ...NAMESPACE_REFLECTION_BUILTINS,
  "__builtins__",
]);

const MODULE_CLASSIFICATION_PROCESS = Object.freeze({
  category: CAPABILITY_CATEGORIES.PROCESS_EXECUTION,
  permissions: Object.freeze([PERMISSION_PROCESS_RUN]),
});
const MODULE_CLASSIFICATION_NATIVE = Object.freeze({
  category: CAPABILITY_CATEGORIES.NATIVE_OR_UNSAFE,
  permissions: Object.freeze([PERMISSION_HOST_UNSAFE]),
});
const MODULE_CLASSIFICATION_DYNAMIC = Object.freeze({
  category: CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION,
  permissions: Object.freeze([PERMISSION_HOST_UNSAFE]),
});
const MODULE_CLASSIFICATION_NETWORK = Object.freeze({
  category: CAPABILITY_CATEGORIES.NETWORK_IO,
  permissions: Object.freeze([PERMISSION_NETWORK_FETCH]),
});
const MODULE_CLASSIFICATION_FILESYSTEM = Object.freeze({
  category: CAPABILITY_CATEGORIES.FILESYSTEM_IO,
  permissions: Object.freeze([PERMISSION_FILE_READ, PERMISSION_FILE_WRITE]),
});

const MODULE_CLASSIFICATIONS = (() => {
  const map = new Map();
  for (const mod of PROCESS_MODULES) {
    if (!map.has(mod)) map.set(mod, MODULE_CLASSIFICATION_PROCESS);
  }
  for (const mod of NATIVE_UNSAFE_MODULES) {
    if (!map.has(mod)) map.set(mod, MODULE_CLASSIFICATION_NATIVE);
  }
  for (const mod of DYNAMIC_MODULES) {
    if (!map.has(mod)) map.set(mod, MODULE_CLASSIFICATION_DYNAMIC);
  }
  for (const mod of NETWORK_MODULES) {
    if (!map.has(mod)) map.set(mod, MODULE_CLASSIFICATION_NETWORK);
  }
  for (const mod of FILESYSTEM_MODULES) {
    if (!map.has(mod)) map.set(mod, MODULE_CLASSIFICATION_FILESYSTEM);
  }
  return map;
})();

const PEP263_CODING_PATTERN = /^[ \t\f]*#.*?coding[:=][ \t]*([-\w.]+)/;
const ALLOWED_PEP263_ENCODINGS = requireRuleStringSet("allowedPep263Encodings");

const SENSITIVE_DUNDER_ATTRS = requireRuleStringSet("sensitiveDunderAttrs");
const SENSITIVE_FRAME_ATTRS = requireRuleStringSet("sensitiveFrameAttrs");
const SENSITIVE_WILDCARD_EXTRA_MODULES = requireRuleStringSet("sensitiveWildcardExtraModules");

const PYTHON_KEYWORDS = new Set([
  "False",
  "None",
  "True",
  "and",
  "as",
  "assert",
  "async",
  "await",
  "break",
  "case",
  "class",
  "continue",
  "def",
  "del",
  "elif",
  "else",
  "except",
  "finally",
  "for",
  "from",
  "global",
  "if",
  "import",
  "in",
  "is",
  "lambda",
  "match",
  "nonlocal",
  "not",
  "or",
  "pass",
  "raise",
  "return",
  "try",
  "while",
  "with",
  "yield",
]);

const EXTRA_SENSITIVE_BUILTINS = requireRuleStringSet("extraSensitiveBuiltins");

const MAX_ALIAS_PASSES = PYTHON_AST_RULE_SETS.maxAliasPasses;
const MAX_ALIAS_HOPS = PYTHON_AST_RULE_SETS.maxAliasHops;

const OS_WRITE_ATTRS = requireRuleStringSet("osWriteAttrs");

const OS_READ_ATTRS = requireRuleStringSet("osReadAttrs");

const SHUTIL_WRITE_ATTRS = requireRuleStringSet("shutilWriteAttrs");

const PATHLIB_WRITE_METHODS = requireRuleStringSet("pathlibWriteMethods");

const PATHLIB_READ_METHODS = requireRuleStringSet("pathlibReadMethods");

const PATHLIB_PATH_CLASSES = new Set([
  "pathlib.Path",
  "Path",
  "pathlib.PosixPath",
  "PosixPath",
  "pathlib.WindowsPath",
  "WindowsPath",
]);

const STRING_PREFIX_CHARS = new Set(["r", "R", "u", "U", "b", "B", "f", "F", "t", "T"]);
const VALID_STRING_PREFIXES = new Set([
  "r",
  "u",
  "b",
  "f",
  "t",
  "rb",
  "br",
  "rf",
  "fr",
  "rt",
  "tr",
]);

const UNICODE_ID_START_RE = /^[\p{ID_Start}_]$/u;
const UNICODE_ID_CONTINUE_RE = /^[\p{ID_Continue}]$/u;

function isAsciiIdentStartCode(code) {
  return (code >= 0x61 && code <= 0x7a) || (code >= 0x41 && code <= 0x5a) || code === 0x5f;
}

function isAsciiIdentPartCode(code) {
  return isAsciiIdentStartCode(code) || (code >= 0x30 && code <= 0x39);
}

function isIdentStart(ch) {
  if (!ch) return false;
  const code = ch.charCodeAt(0);
  if (code < 0x80) {
    return isAsciiIdentStartCode(code);
  }
  if (UNICODE_ID_START_RE.test(ch)) {
    return true;
  }
  // Recognize non-ASCII characters whose NFKC form begins with an identifier start
  // (e.g. fullwidth underscore U+FF3F '＿' -> '_').
  const normalized = ch.normalize("NFKC");
  return normalized.length > 0 && UNICODE_ID_START_RE.test(normalized[0]);
}

function isIdentPart(ch) {
  if (!ch) return false;
  const code = ch.charCodeAt(0);
  if (code < 0x80) {
    return isAsciiIdentPartCode(code);
  }
  if (UNICODE_ID_CONTINUE_RE.test(ch)) {
    return true;
  }
  const normalized = ch.normalize("NFKC");
  return normalized.length > 0 && UNICODE_ID_CONTINUE_RE.test(normalized[0]);
}

function readCodePointAt(source, index) {
  const code = source.charCodeAt(index);
  if (code < 0x80) {
    return { ch: source[index], len: 1, isNonAscii: false };
  }
  const cp = source.codePointAt(index);
  const cpLen = cp > 0xffff ? 2 : 1;
  return {
    ch: cpLen === 2 ? source.slice(index, index + 2) : source[index],
    len: cpLen,
    isNonAscii: true,
  };
}

/**
 * Deterministic Python tokenizer that accurately skips comments and string literals
 * while preserving line boundaries, identifiers, dots, parentheses, commas, and string values.
 * Supports Python 3.12 PEP 701 f-strings and Python 3.14 PEP 750 t-strings via an explicit
 * nested state stack (arbitrary-depth `{...}` replacement fields, same-quote reuse, `#` comments
 * inside expressions, nested f/t-strings, format specifiers, and `rf`/`fr`/`rt`/`tr` raw backslash rules).
 * @param {string} source
 * @returns {Array<{ type: string, value: string, nonAscii?: boolean }>}
 */
function tokenizePython(source) {
  const tokens = [];
  const len = source.length;
  let i = 0;
  let parenDepth = 0;
  /** @type {Array<{ quote: string, triple: boolean, delim: string, delimLen: number, isRaw: boolean, hasExpr: boolean, fields: Array<{ inFormatSpec: boolean, delimDepth: number }> }>} */
  const fstringStack = [];
  let fstringNestingDepth = 0;
  // Monotonic file-level cursors keep backslash and newline scanning O(N) across all strings.
  let nextSlash = -2;
  let nextNewline = -2;

  while (i < len) {
    // If we are inside an f-string's literal body or a format specifier, scan f-string text
    // until a replacement field `{`, format-spec closing `}`, closing delimiter, or newline.
    if (fstringStack.length > 0) {
      const top = fstringStack[fstringStack.length - 1];
      const activeField = top.fields.length > 0 ? top.fields[top.fields.length - 1] : null;
      const inFormatSpec = activeField !== null && activeField.inFormatSpec;
      if (activeField === null || inFormatSpec) {
        const chunkStart = i;
        let parts = null;
        let partStart = i;
        let closedString = false;
        let enteredExpr = false;
        let closedFormatSpec = false;

        const appendChunk = (endIdx) => {
          if (parts !== null && endIdx > partStart) {
            parts.push(source.slice(partStart, endIdx));
          }
        };

        const flushLiteralContent = (endIdx) => {
          if (parts === null) {
            return source.slice(chunkStart, endIdx);
          }
          if (endIdx > partStart) {
            parts.push(source.slice(partStart, endIdx));
          }
          return parts.join("");
        };

        while (i < len) {
          const c = source[i];

          // Closing delimiter of the current f-string
          if (
            c === top.quote &&
            (!top.triple || (source[i + 1] === top.quote && source[i + 2] === top.quote))
          ) {
            const content = flushLiteralContent(i);
            if (!inFormatSpec) {
              tokens.push({ type: "STRING", value: content });
            } else {
              // Unclosed format specifier hit outer closing delimiter: fail-safe recovery by
              // closing the malformed f-string frame so subsequent code is still scanned.
              tokens.push({ type: "STRING", value: "" });
            }
            fstringNestingDepth -= 1 + top.fields.length;
            fstringStack.pop();
            i += top.delimLen;
            closedString = true;
            break;
          }

          // Unescaped newline terminates a non-triple f-string literal body (not format spec)
          if (c === "\n" && !top.triple && !inFormatSpec) {
            const content = flushLiteralContent(i);
            tokens.push({ type: "STRING", value: content });
            fstringNestingDepth -= 1 + top.fields.length;
            fstringStack.pop();
            closedString = true;
            break;
          }

          // Backslash escape handling (raw rf/fr vs non-raw)
          if (c === "\\") {
            if (i + 1 >= len) {
              const content = flushLiteralContent(len);
              if (!inFormatSpec) {
                tokens.push({ type: "STRING", value: content });
              }
              fstringNestingDepth -= 1 + top.fields.length;
              fstringStack.pop();
              i = len;
              closedString = true;
              break;
            }
            const next = source[i + 1];
            if (next === "\\" || next === top.quote) {
              if (!top.isRaw && !inFormatSpec) {
                if (parts === null) parts = [];
                appendChunk(i);
                parts.push(next);
                partStart = i + 2;
              }
              i += 2;
              continue;
            }
            if (!top.triple && next === "\n") {
              if (!top.isRaw && !inFormatSpec) {
                if (parts === null) parts = [];
                appendChunk(i);
                partStart = i + 2;
              }
              i += 2;
              continue;
            }
            if (!top.triple && next === "\r" && source[i + 2] === "\n") {
              if (!top.isRaw && !inFormatSpec) {
                if (parts === null) parts = [];
                appendChunk(i);
                partStart = i + 3;
              }
              i += 3;
              continue;
            }
            // In Python, `\{` and `\}` do NOT escape braces in f-strings (neither raw nor non-raw):
            // consume only `\` so the following `{` or `}` is still parsed as a field delimiter.
            if (next === "{" || next === "}") {
              i += 1;
              continue;
            }
            if (top.isRaw) {
              i += 1;
              continue;
            }
            if (!inFormatSpec) {
              if (parts === null) parts = [];
              appendChunk(i);
              parts.push(next);
              partStart = i + 2;
            }
            i += 2;
            continue;
          }

          // Opening brace: escaped `{{` in literal body, or start of replacement field `{...}`
          if (c === "{") {
            if (!inFormatSpec && source[i + 1] === "{") {
              if (parts === null) parts = [];
              appendChunk(i);
              parts.push("{");
              partStart = i + 2;
              i += 2;
              continue;
            }
            if (fstringNestingDepth >= MAX_AST_DEPTH) {
              throw new Error("Python AST nesting depth exceeded.");
            }
            if (!inFormatSpec) {
              top.hasExpr = true;
              const content = flushLiteralContent(i);
              tokens.push({ type: "STRING", value: content });
            }
            top.fields.push({ inFormatSpec: false, delimDepth: 0 });
            fstringNestingDepth += 1;
            i += 1;
            enteredExpr = true;
            break;
          }

          // Closing brace: closes format spec field, or escaped `}}` in literal body
          if (c === "}") {
            if (inFormatSpec) {
              top.fields.pop();
              fstringNestingDepth -= 1;
              i += 1;
              closedFormatSpec = true;
              break;
            }
            if (source[i + 1] === "}") {
              if (parts === null) parts = [];
              appendChunk(i);
              parts.push("}");
              partStart = i + 2;
              i += 2;
              continue;
            }
          }

          i += 1;
        }

        // Unterminated f-string literal reaching EOF
        if (!closedString && !enteredExpr && !closedFormatSpec) {
          if (!inFormatSpec) {
            const content = flushLiteralContent(len);
            tokens.push({ type: "STRING", value: content });
          }
          fstringNestingDepth -= 1 + top.fields.length;
          fstringStack.pop();
        }
        continue;
      }
    }

    const ch = source[i];

    // Spaces and tabs
    if (ch === " " || ch === "\t" || ch === "\r") {
      i += 1;
      continue;
    }

    // Explicit line continuation
    if (ch === "\\") {
      if (source[i + 1] === "\n") {
        i += 2;
        continue;
      }
      if (source[i + 1] === "\r" && source[i + 2] === "\n") {
        i += 3;
        continue;
      }
      i += 1;
      continue;
    }

    // Newline (only significant outside (), [], {}, and f-string expressions)
    if (ch === "\n") {
      if (parenDepth === 0 && fstringStack.length === 0) {
        if (tokens.length > 0 && tokens[tokens.length - 1].type !== "NEWLINE") {
          tokens.push({ type: "NEWLINE", value: "\n" });
        }
      }
      i += 1;
      continue;
    }

    // Comment (skipped in normal code and inside PEP 701 f-string `{...}` expressions)
    if (ch === "#") {
      while (i < len && source[i] !== "\n") {
        i += 1;
      }
      continue;
    }

    // String literal (with optional valid 1-2 char prefix like r, f, t, b, u, rb, fr, rt)
    let strPrefixLen = 0;
    if (STRING_PREFIX_CHARS.has(ch) && (source[i + 1] === "'" || source[i + 1] === '"')) {
      strPrefixLen = 1;
    } else if (
      STRING_PREFIX_CHARS.has(ch) &&
      STRING_PREFIX_CHARS.has(source[i + 1]) &&
      (source[i + 2] === "'" || source[i + 2] === '"') &&
      VALID_STRING_PREFIXES.has(`${ch}${source[i + 1]}`.toLowerCase())
    ) {
      strPrefixLen = 2;
    }

    if (ch === "'" || ch === '"' || strPrefixLen > 0) {
      const quoteStart = i + strPrefixLen;
      const prefix = source.slice(i, quoteStart).toLowerCase();
      const isInterpolatedString = prefix.includes("f") || prefix.includes("t");
      const quote = source[quoteStart];
      const triple = source[quoteStart + 1] === quote && source[quoteStart + 2] === quote;
      const delimLen = triple ? 3 : 1;
      const delim = triple ? (quote === '"' ? '"""' : "'''") : quote;
      const bodyStart = quoteStart + delimLen;

      if (isInterpolatedString) {
        if (fstringNestingDepth >= MAX_AST_DEPTH) {
          throw new Error("Python AST nesting depth exceeded.");
        }
        fstringStack.push({
          quote,
          triple,
          delim,
          delimLen,
          isRaw: prefix.includes("r"),
          hasExpr: false,
          fields: [],
        });
        fstringNestingDepth += 1;
        i = bodyStart;
        continue;
      }

      let j = bodyStart;
      let bodyEnd = len;
      let chunkStart = bodyStart;
      let contentParts = null;
      let nextDelim = source.indexOf(delim, j);
      if (nextSlash === -2 || (nextSlash !== -1 && nextSlash < j)) {
        nextSlash = source.indexOf("\\", j);
      }
      if (!triple && (nextNewline === -2 || (nextNewline !== -1 && nextNewline < j))) {
        nextNewline = source.indexOf("\n", j);
      }

      while (j < len) {
        if (nextDelim !== -1 && nextDelim < j) nextDelim = source.indexOf(delim, j);
        if (nextSlash !== -1 && nextSlash < j) nextSlash = source.indexOf("\\", j);
        if (!triple && nextNewline !== -1 && nextNewline < j) {
          nextNewline = source.indexOf("\n", j);
        }

        let stop = len;
        if (nextDelim !== -1 && nextDelim < stop) stop = nextDelim;
        if (nextSlash !== -1 && nextSlash < stop) stop = nextSlash;
        if (!triple && nextNewline !== -1 && nextNewline < stop) stop = nextNewline;

        if (stop === len) {
          bodyEnd = len;
          j = len;
          break;
        }
        if (stop === nextSlash) {
          if (contentParts === null) contentParts = [];
          if (nextSlash > chunkStart) {
            contentParts.push(source.slice(chunkStart, nextSlash));
          }
          if (nextSlash + 1 < len) {
            contentParts.push(source[nextSlash + 1]);
            j = nextSlash + 2;
            chunkStart = j;
            continue;
          }
          bodyEnd = len;
          chunkStart = len;
          j = len;
          break;
        }
        if (stop === nextDelim) {
          bodyEnd = nextDelim;
          j = nextDelim + delimLen;
          break;
        }
        // Unterminated single/double-quoted string stops before '\n' without consuming it.
        bodyEnd = nextNewline;
        j = nextNewline;
        break;
      }

      let content;
      if (contentParts === null) {
        content = source.slice(bodyStart, bodyEnd);
      } else {
        if (chunkStart < bodyEnd) {
          contentParts.push(source.slice(chunkStart, bodyEnd));
        }
        content = contentParts.join("");
      }

      tokens.push({ type: "STRING", value: content });
      i = j;
      continue;
    }

    // Identifiers and keywords (ASCII fast path + PEP 3131 Unicode with NFKC normalization)
    const firstCode = source.charCodeAt(i);
    if (firstCode < 0x80) {
      if (isAsciiIdentStartCode(firstCode)) {
        let j = i + 1;
        let hasNonAscii = false;
        while (j < len) {
          const nextCode = source.charCodeAt(j);
          if (nextCode < 0x80) {
            if (!isAsciiIdentPartCode(nextCode)) break;
            j += 1;
            continue;
          }
          const nextCp = readCodePointAt(source, j);
          if (!isIdentPart(nextCp.ch)) break;
          hasNonAscii = true;
          j += nextCp.len;
        }
        const rawValue = source.slice(i, j);
        if (hasNonAscii) {
          tokens.push({ type: "IDENT", value: rawValue.normalize("NFKC"), nonAscii: true });
        } else {
          tokens.push({ type: "IDENT", value: rawValue });
        }
        i = j;
        continue;
      }
    } else {
      const firstCp = readCodePointAt(source, i);
      if (isIdentStart(firstCp.ch)) {
        let j = i + firstCp.len;
        while (j < len) {
          const nextCode = source.charCodeAt(j);
          if (nextCode < 0x80) {
            if (!isAsciiIdentPartCode(nextCode)) break;
            j += 1;
            continue;
          }
          const nextCp = readCodePointAt(source, j);
          if (!isIdentPart(nextCp.ch)) break;
          j += nextCp.len;
        }
        const rawValue = source.slice(i, j);
        tokens.push({ type: "IDENT", value: rawValue.normalize("NFKC"), nonAscii: true });
        i = j;
        continue;
      }
      tokens.push({ type: "PUNCT", value: firstCp.ch });
      i += firstCp.len;
      continue;
    }

    // Numbers (avoid swallowing trailing ".attr" attribute access on float literals like 1.0.__class__)
    if (firstCode >= 0x30 && firstCode <= 0x39) {
      let j = i + 1;
      let hasDot = false;
      while (j < len) {
        const nextCode = source.charCodeAt(j);
        if (nextCode < 0x80 && isAsciiIdentPartCode(nextCode)) {
          j += 1;
          continue;
        }
        if (nextCode === 0x2e && !hasDot) {
          let isDotIdentStart = false;
          if (j + 1 < len) {
            const afterCode = source.charCodeAt(j + 1);
            if (afterCode < 0x80) {
              isDotIdentStart = isAsciiIdentStartCode(afterCode);
            } else {
              const afterCp = readCodePointAt(source, j + 1);
              isDotIdentStart = isIdentStart(afterCp.ch);
            }
          }
          if (!isDotIdentStart) {
            hasDot = true;
            j += 1;
            continue;
          }
        }
        break;
      }
      tokens.push({ type: "NUMBER", value: source.slice(i, j) });
      i = j;
      continue;
    }

    // Format specifier start `:` at top level of an f-string replacement field
    if (ch === ":" && fstringStack.length > 0) {
      const top = fstringStack[fstringStack.length - 1];
      const activeField = top.fields.length > 0 ? top.fields[top.fields.length - 1] : null;
      if (activeField !== null && !activeField.inFormatSpec && activeField.delimDepth === 0) {
        activeField.inFormatSpec = true;
        i += 1;
        continue;
      }
    }

    // Grouping delimiters
    if (ch === "(" || ch === "[" || ch === "{") {
      if (fstringStack.length > 0) {
        const top = fstringStack[fstringStack.length - 1];
        const activeField = top.fields.length > 0 ? top.fields[top.fields.length - 1] : null;
        if (activeField !== null && !activeField.inFormatSpec) {
          activeField.delimDepth += 1;
        }
      }
      parenDepth += 1;
      tokens.push({ type: "PUNCT", value: ch });
      i += 1;
      continue;
    }
    if (ch === ")" || ch === "]" || ch === "}") {
      if (fstringStack.length > 0) {
        const top = fstringStack[fstringStack.length - 1];
        const activeField = top.fields.length > 0 ? top.fields[top.fields.length - 1] : null;
        if (activeField !== null && !activeField.inFormatSpec) {
          if (ch === "}" && activeField.delimDepth === 0) {
            top.fields.pop();
            fstringNestingDepth -= 1;
            i += 1;
            continue;
          }
          if (activeField.delimDepth > 0) {
            activeField.delimDepth -= 1;
          }
        }
      }
      if (parenDepth > 0) parenDepth -= 1;
      tokens.push({ type: "PUNCT", value: ch });
      i += 1;
      continue;
    }

    // Semicolon acts like statement separator
    if (ch === ";") {
      tokens.push({ type: "NEWLINE", value: ";" });
      i += 1;
      continue;
    }

    // Single-character punctuation relevant to AST structure
    tokens.push({ type: "PUNCT", value: ch });
    i += 1;
  }

  return tokens;
}

/**
 * Parses a tokenized Python module into lightweight AST nodes:
 * - Import: { type: "Import", names: [{ name, asname }] }
 * - ImportFrom: { type: "ImportFrom", module, names: [{ name, asname }] }
 * - Call: { type: "Call", target: string, args: Array<{ keyword: string|null, stringValue: string|null }> }
 * - Attribute: { type: "Attribute", target: string }
 * - Assignment: { target: string, source: string }
 *
 * @param {Array<{ type: string, value: string, nonAscii?: boolean }>} tokens
 */
function parsePythonAst(tokens) {
  const imports = [];
  const calls = [];
  const attributes = [];
  const assignments = [];
  let hasBareOpen = false;
  let pos = 0;

  function markBareOpenIfNeeded(expr) {
    if (expr?.isBareOpenRef) {
      hasBareOpen = true;
    }
  }

  function peek(offset = 0) {
    return tokens[pos + offset] ?? null;
  }

  function consume() {
    const tok = tokens[pos] ?? null;
    pos += 1;
    return tok;
  }

  function readDottedName() {
    const first = peek();
    if (!first || first.type !== "IDENT") return null;
    const parts = [consume().value];
    while (peek()?.type === "PUNCT" && peek()?.value === "." && peek(1)?.type === "IDENT") {
      consume(); // '.'
      parts.push(consume().value);
    }
    return parts.join(".");
  }

  function parseImportStmt() {
    consume(); // 'import'
    const names = [];
    while (pos < tokens.length) {
      const tok = peek();
      if (!tok || tok.type === "NEWLINE") break;
      const modName = readDottedName();
      if (!modName) break;
      let asname = null;
      if (peek()?.type === "IDENT" && peek()?.value === "as") {
        consume();
        if (peek()?.type === "IDENT") {
          asname = consume().value;
        }
      }
      names.push({ name: modName, asname });
      if (peek()?.type === "PUNCT" && peek()?.value === ",") {
        consume();
        continue;
      }
      break;
    }
    if (names.length > 0) {
      imports.push({ type: "Import", names });
    }
  }

  function parseImportFromStmt() {
    consume(); // 'from'
    const afterFromPos = pos;
    // Skip relative leading dots
    while (peek()?.type === "PUNCT" && peek()?.value === ".") {
      consume();
    }
    const modName = readDottedName() ?? "";
    if (!(peek()?.type === "IDENT" && peek()?.value === "import")) {
      pos = afterFromPos;
      return;
    }
    consume(); // 'import'
    const parenthesized = peek()?.type === "PUNCT" && peek()?.value === "(";
    if (parenthesized) consume();
    const names = [];
    while (pos < tokens.length) {
      const tok = peek();
      if (!tok) break;
      if (parenthesized && tok.type === "PUNCT" && tok.value === ")") {
        consume();
        break;
      }
      if (!parenthesized && tok.type === "NEWLINE") break;
      if (tok.type === "PUNCT" && tok.value === "*") {
        consume();
        names.push({ name: "*", asname: null });
        break;
      }
      if (tok.type !== "IDENT") {
        consume();
        continue;
      }
      const sym = consume().value;
      let asname = null;
      if (peek()?.type === "IDENT" && peek()?.value === "as") {
        consume();
        if (peek()?.type === "IDENT") {
          asname = consume().value;
        }
      }
      names.push({ name: sym, asname });
      if (peek()?.type === "PUNCT" && peek()?.value === ",") {
        consume();
        continue;
      }
      if (!parenthesized) break;
    }
    if (names.length > 0) {
      imports.push({ type: "ImportFrom", module: modName, names });
    }
  }

  function parseCallArgs(depth) {
    if (depth > MAX_AST_DEPTH) {
      throw new Error("Python AST nesting depth exceeded.");
    }
    const args = [];
    let currentKeyword = null;
    let currentIsStarred = false;
    let currentIsKwargs = false;
    let currentString = null;
    let currentIdent = null;
    let argHasCallOrSubscript = false;
    let argHasOtherTokens = false;

    const flushArg = () => {
      if (
        currentKeyword !== null ||
        currentIsStarred ||
        currentIsKwargs ||
        currentString !== null ||
        currentIdent !== null ||
        argHasOtherTokens
      ) {
        args.push({
          keyword: currentKeyword,
          isStarred: currentIsStarred,
          isKwargs: currentIsKwargs,
          stringValue:
            !currentIsStarred && !currentIsKwargs && !argHasOtherTokens && currentIdent === null
              ? currentString
              : null,
          identValue:
            !currentIsStarred && !currentIsKwargs && !argHasOtherTokens && currentString === null
              ? currentIdent
              : null,
          hasCallOrSubscript: argHasCallOrSubscript,
        });
      }
      currentKeyword = null;
      currentIsStarred = false;
      currentIsKwargs = false;
      currentString = null;
      currentIdent = null;
      argHasCallOrSubscript = false;
      argHasOtherTokens = false;
    };

    while (pos < tokens.length) {
      const tok = peek();
      if (!tok) break;
      if (tok.type === "PUNCT" && tok.value === ")") {
        flushArg();
        consume();
        break;
      }
      if (tok.type === "PUNCT" && tok.value === ",") {
        flushArg();
        consume();
        continue;
      }
      // Unpacking prefixes at argument start: *args or **kwargs
      if (
        tok.type === "PUNCT" &&
        tok.value === "*" &&
        currentKeyword === null &&
        !currentIsStarred &&
        !currentIsKwargs &&
        currentString === null &&
        currentIdent === null &&
        !argHasOtherTokens
      ) {
        consume(); // '*'
        if (peek()?.type === "PUNCT" && peek()?.value === "*") {
          consume(); // second '*'
          currentIsKwargs = true;
        } else {
          currentIsStarred = true;
        }
        continue;
      }
      // Keyword argument: ident = expr
      if (
        tok.type === "IDENT" &&
        peek(1)?.type === "PUNCT" &&
        peek(1)?.value === "=" &&
        peek(2)?.value !== "="
      ) {
        currentKeyword = consume().value;
        consume(); // '='
        continue;
      }
      if (
        tok.type === "STRING" &&
        !argHasOtherTokens &&
        currentString === null &&
        currentIdent === null &&
        !hasPostfixStart(1)
      ) {
        currentString = consume().value;
        continue;
      }
      if (tok.type === "STRING" || tok.type === "NUMBER") {
        argHasOtherTokens = true;
        currentIdent = null;
        const literalBase = consume().type === "STRING" ? "<str>" : "<num>";
        if (hasPostfixStart(0)) {
          const expr = parsePostfixChain(literalBase, depth + 1);
          if (expr.hasCall || expr.hasSubscript) {
            argHasCallOrSubscript = true;
          }
        }
        continue;
      }
      if (tok.type === "IDENT") {
        if (isWalrusAt(0)) {
          argHasOtherTokens = true;
          currentIdent = null;
          const expr = parseWalrusExpr(depth + 1);
          markBareOpenIfNeeded(expr);
          if (expr?.hasCall || expr?.hasSubscript) {
            argHasCallOrSubscript = true;
          }
          continue;
        }
        const expr = parseExprChain(depth + 1);
        markBareOpenIfNeeded(expr);
        if (expr?.hasCall || expr?.hasSubscript) {
          argHasCallOrSubscript = true;
        }
        if (
          !argHasOtherTokens &&
          currentString === null &&
          currentIdent === null &&
          expr &&
          !expr.hasCall &&
          !expr.hasSubscript &&
          !expr.hasDiv
        ) {
          currentIdent = expr.chain;
        } else {
          argHasOtherTokens = true;
          currentIdent = null;
        }
        continue;
      }
      if (tok.type === "PUNCT" && (tok.value === "(" || tok.value === "[" || tok.value === "{")) {
        argHasOtherTokens = true;
        currentIdent = null;
        const openChar = consume().value;
        const expr = parseGroupExpr(openChar, depth + 1);
        markBareOpenIfNeeded(expr);
        if (expr?.hasCall || expr?.hasSubscript) {
          argHasCallOrSubscript = true;
        }
        continue;
      }
      argHasOtherTokens = true;
      currentIdent = null;
      consume();
    }
    return args;
  }

  function hasPostfixStart(offset = 0) {
    const next = peek(offset);
    if (!next || next.type !== "PUNCT") return false;
    if (next.value === "[") return true;
    if (next.value === "(") return true;
    return next.value === "." && peek(offset + 1)?.type === "IDENT";
  }

  function parseSubscriptKey(depth) {
    if (depth > MAX_AST_DEPTH) {
      throw new Error("Python AST nesting depth exceeded.");
    }
    let singleString = null;
    let hasOtherTokens = false;
    while (pos < tokens.length) {
      const tok = peek();
      if (!tok) break;
      if (tok.type === "PUNCT" && tok.value === "]") {
        consume();
        return hasOtherTokens ? null : singleString;
      }
      if (
        tok.type === "STRING" &&
        !hasOtherTokens &&
        singleString === null &&
        !hasPostfixStart(1)
      ) {
        singleString = consume().value;
        continue;
      }
      hasOtherTokens = true;
      if (tok.type === "STRING" || tok.type === "NUMBER") {
        const literalBase = consume().type === "STRING" ? "<str>" : "<num>";
        if (hasPostfixStart(0)) {
          parsePostfixChain(literalBase, depth + 1);
        }
        continue;
      }
      if (tok.type === "IDENT") {
        if (isWalrusAt(0)) {
          markBareOpenIfNeeded(parseWalrusExpr(depth + 1));
          continue;
        }
        markBareOpenIfNeeded(parseExprChain(depth + 1));
        continue;
      }
      if (tok.type === "PUNCT" && (tok.value === "(" || tok.value === "[" || tok.value === "{")) {
        const openChar = consume().value;
        markBareOpenIfNeeded(parseGroupExpr(openChar, depth + 1));
        continue;
      }
      consume();
    }
    return hasOtherTokens ? null : singleString;
  }

  function isDivOperatorAt(offset = 0) {
    const cur = peek(offset);
    if (!cur || cur.type !== "PUNCT" || cur.value !== "/") return false;
    const next = peek(offset + 1);
    if (next?.type === "PUNCT" && (next.value === "/" || next.value === "=")) {
      return false;
    }
    return true;
  }

  function parseDivChain(leftExpr, depth) {
    if (!leftExpr || !isDivOperatorAt(0)) return leftExpr;
    if (depth > MAX_AST_DEPTH) {
      throw new Error("Python AST nesting depth exceeded.");
    }
    markBareOpenIfNeeded(leftExpr);
    let sawDiv = false;
    while (isDivOperatorAt(0)) {
      sawDiv = true;
      consume(); // '/'
      const rhsTok = peek();
      if (!rhsTok || rhsTok.type === "NEWLINE") break;
      if (rhsTok.type === "STRING" || rhsTok.type === "NUMBER") {
        const literalBase = consume().type === "STRING" ? "<str>" : "<num>";
        if (hasPostfixStart(0)) {
          parsePostfixChain(literalBase, depth + 1);
        }
        continue;
      }
      if (rhsTok.type === "IDENT") {
        if (isWalrusAt(0)) {
          markBareOpenIfNeeded(parseWalrusExpr(depth + 1));
        } else {
          markBareOpenIfNeeded(parseExprChain(depth + 1));
        }
        continue;
      }
      if (
        rhsTok.type === "PUNCT" &&
        (rhsTok.value === "(" || rhsTok.value === "[" || rhsTok.value === "{")
      ) {
        const openChar = consume().value;
        markBareOpenIfNeeded(parseGroupExpr(openChar, depth + 1));
        continue;
      }
      break;
    }
    return sawDiv ? { ...leftExpr, hasDiv: true, isBareOpenRef: false } : leftExpr;
  }

  function parseGroupExpr(openChar, depth) {
    const innerExpr = parseNestedGroup(openChar, depth);
    if (hasPostfixStart(0)) {
      if (innerExpr?.isBareOpenRef && peek()?.value !== "(") {
        hasBareOpen = true;
      }
      const expr = parsePostfixChain(innerExpr?.chain ?? "<expr>", depth);
      return parseDivChain(expr, depth);
    }
    return parseDivChain(innerExpr, depth);
  }

  function parseNestedGroup(openChar, depth) {
    if (depth > MAX_AST_DEPTH) {
      throw new Error("Python AST nesting depth exceeded.");
    }
    const closeChar = openChar === "(" ? ")" : openChar === "[" ? "]" : "}";
    const canUnwrap = openChar === "(";
    let singleExpr = null;
    let hasOtherTokens = false;

    const recordInnerExpr = (expr) => {
      if (!canUnwrap) {
        markBareOpenIfNeeded(expr);
        return;
      }
      if (!hasOtherTokens && singleExpr === null && expr !== null) {
        singleExpr = expr;
      } else {
        markBareOpenIfNeeded(singleExpr);
        markBareOpenIfNeeded(expr);
        hasOtherTokens = true;
        singleExpr = null;
      }
    };

    while (pos < tokens.length) {
      const tok = peek();
      if (!tok) break;
      if (tok.type === "PUNCT" && tok.value === closeChar) {
        consume();
        return canUnwrap && !hasOtherTokens ? singleExpr : null;
      }
      if (tok.type === "NEWLINE") {
        consume();
        continue;
      }
      if (tok.type === "STRING" || tok.type === "NUMBER") {
        markBareOpenIfNeeded(singleExpr);
        hasOtherTokens = true;
        singleExpr = null;
        const literalBase = consume().type === "STRING" ? "<str>" : "<num>";
        if (hasPostfixStart(0)) {
          parsePostfixChain(literalBase, depth + 1);
        }
        continue;
      }
      if (tok.type === "IDENT") {
        if (isWalrusAt(0)) {
          const expr = parseWalrusExpr(depth + 1);
          recordInnerExpr(expr);
          continue;
        }
        // Skip default parameter names like `def f(open=None):` inside parenthesized groups.
        if (
          canUnwrap &&
          peek(1)?.type === "PUNCT" &&
          peek(1)?.value === "=" &&
          peek(2)?.value !== "="
        ) {
          markBareOpenIfNeeded(singleExpr);
          hasOtherTokens = true;
          singleExpr = null;
          consume(); // parameter name
          consume(); // '='
          continue;
        }
        const expr = parseExprChain(depth + 1);
        recordInnerExpr(expr);
        continue;
      }
      if (tok.type === "PUNCT" && (tok.value === "(" || tok.value === "[" || tok.value === "{")) {
        const nestedOpen = consume().value;
        const expr = parseGroupExpr(nestedOpen, depth + 1);
        recordInnerExpr(expr);
        continue;
      }
      markBareOpenIfNeeded(singleExpr);
      hasOtherTokens = true;
      singleExpr = null;
      consume();
    }
    markBareOpenIfNeeded(singleExpr);
    return canUnwrap && !hasOtherTokens ? singleExpr : null;
  }

  function extractAssignmentSource(rhsExpr) {
    if (!rhsExpr || !rhsExpr.chain || rhsExpr.chain === "<expr>") return null;
    if (!rhsExpr.hasCall) {
      return rhsExpr.chain;
    }
    if (!rhsExpr.hasSubscript) {
      return rhsExpr.chain;
    }
    return null;
  }

  function isWalrusAt(offset = 0) {
    const first = peek(offset);
    return (
      first?.type === "IDENT" &&
      !PYTHON_KEYWORDS.has(first.value) &&
      peek(offset + 1)?.type === "PUNCT" &&
      peek(offset + 1)?.value === ":" &&
      peek(offset + 2)?.type === "PUNCT" &&
      peek(offset + 2)?.value === "=" &&
      peek(offset + 3)?.value !== "="
    );
  }

  function parseWalrusExpr(depth) {
    if (depth > MAX_AST_DEPTH) {
      throw new Error("Python AST nesting depth exceeded.");
    }
    const target = consume().value;
    consume(); // ':'
    consume(); // '='
    const rhsTok = peek();
    if (!rhsTok) return null;
    if (rhsTok.type === "IDENT") {
      if (isWalrusAt(0)) {
        const nested = parseWalrusExpr(depth + 1);
        markBareOpenIfNeeded(nested);
        const source = extractAssignmentSource(nested);
        if (source !== null) {
          assignments.push({ target, source });
        }
        return nested ? { ...nested, isBareOpenRef: false } : null;
      }
      const rhsExpr = parseExprChain(depth + 1);
      markBareOpenIfNeeded(rhsExpr);
      const source = extractAssignmentSource(rhsExpr);
      if (source !== null) {
        assignments.push({ target, source });
      }
      return rhsExpr ? { ...rhsExpr, isBareOpenRef: false } : null;
    }
    if (rhsTok.type === "STRING" || rhsTok.type === "NUMBER") {
      const literalBase = consume().type === "STRING" ? "<str>" : "<num>";
      if (hasPostfixStart(0)) {
        return parsePostfixChain(literalBase, depth + 1);
      }
      return null;
    }
    if (
      rhsTok.type === "PUNCT" &&
      (rhsTok.value === "(" || rhsTok.value === "[" || rhsTok.value === "{")
    ) {
      const openChar = consume().value;
      const rhsExpr = parseGroupExpr(openChar, depth + 1);
      markBareOpenIfNeeded(rhsExpr);
      const source = extractAssignmentSource(rhsExpr);
      if (source !== null) {
        assignments.push({ target, source });
      }
      return rhsExpr ? { ...rhsExpr, isBareOpenRef: false } : null;
    }
    return null;
  }

  function canStartUnpackingAssignment() {
    let idx = pos;
    let groupDepth = 0;
    let identCount = 0;
    let sawCommaOrGroup = false;
    while (idx < tokens.length) {
      const t = tokens[idx];
      if (!t || t.type === "NEWLINE") return false;
      if (t.type === "PUNCT" && t.value === "=") {
        if (groupDepth !== 0) return false;
        if (tokens[idx + 1]?.type === "PUNCT" && tokens[idx + 1]?.value === "=") {
          return false;
        }
        return identCount >= 1 && sawCommaOrGroup;
      }
      if (t.type === "IDENT") {
        if (PYTHON_KEYWORDS.has(t.value)) return false;
        identCount += 1;
        idx += 1;
        continue;
      }
      if (t.type === "PUNCT" && (t.value === "(" || t.value === "[")) {
        groupDepth += 1;
        if (groupDepth > MAX_AST_DEPTH) {
          throw new Error("Python AST nesting depth exceeded.");
        }
        sawCommaOrGroup = true;
        idx += 1;
        continue;
      }
      if (t.type === "PUNCT" && (t.value === ")" || t.value === "]")) {
        if (groupDepth === 0) return false;
        groupDepth -= 1;
        idx += 1;
        continue;
      }
      if (t.type === "PUNCT" && t.value === ",") {
        sawCommaOrGroup = true;
        idx += 1;
        continue;
      }
      if (t.type === "PUNCT" && t.value === "*") {
        idx += 1;
        continue;
      }
      return false;
    }
    return false;
  }

  function parseUnpackingTargetList(closeChar, depth) {
    if (depth > MAX_AST_DEPTH) {
      throw new Error("Python AST nesting depth exceeded.");
    }
    const items = [];
    while (pos < tokens.length) {
      const t = peek();
      if (!t || t.type === "NEWLINE") break;
      if (closeChar !== null && t.type === "PUNCT" && t.value === closeChar) {
        consume();
        break;
      }
      if (closeChar === null && t.type === "PUNCT" && t.value === "=") {
        break;
      }
      let starred = false;
      if (t.type === "PUNCT" && t.value === "*") {
        starred = true;
        consume();
      }
      const next = peek();
      if (!next) break;
      if (next.type === "IDENT") {
        items.push({ type: "name", name: consume().value, starred });
      } else if (next.type === "PUNCT" && (next.value === "(" || next.value === "[")) {
        const open = consume().value;
        const sub = parseUnpackingTargetList(open === "(" ? ")" : "]", depth + 1);
        items.push(sub);
      } else {
        consume();
      }
      if (peek()?.type === "PUNCT" && peek()?.value === ",") {
        consume();
        continue;
      }
    }
    if (items.length === 1 && items[0].type === "seq" && closeChar === null) {
      return items[0];
    }
    return { type: "seq", items };
  }

  function parseSingleRhsItem(closeChar, depth) {
    if (depth > MAX_AST_DEPTH) {
      throw new Error("Python AST nesting depth exceeded.");
    }
    let singleSource = null;
    let nestedSeq = null;
    let hasOtherTokens = false;

    while (pos < tokens.length) {
      const tok = peek();
      if (!tok) break;
      if (closeChar !== null && tok.type === "PUNCT" && tok.value === closeChar) {
        break;
      }
      if (closeChar === null && tok.type === "NEWLINE") {
        break;
      }
      if (tok.type === "PUNCT" && tok.value === ",") {
        break;
      }
      if (isWalrusAt(0)) {
        const walExpr = parseWalrusExpr(depth + 1);
        const walSource = extractAssignmentSource(walExpr);
        if (!hasOtherTokens && singleSource === null && nestedSeq === null && walSource !== null) {
          singleSource = walSource;
        } else {
          hasOtherTokens = true;
          singleSource = null;
          nestedSeq = null;
        }
        continue;
      }
      if (tok.type === "IDENT") {
        const expr = parseExprChain(depth + 1);
        markBareOpenIfNeeded(expr);
        const src = extractAssignmentSource(expr);
        if (!hasOtherTokens && singleSource === null && nestedSeq === null && src !== null) {
          singleSource = src;
        } else {
          hasOtherTokens = true;
          singleSource = null;
          nestedSeq = null;
        }
        continue;
      }
      if (tok.type === "STRING" || tok.type === "NUMBER") {
        hasOtherTokens = true;
        singleSource = null;
        nestedSeq = null;
        const literalBase = consume().type === "STRING" ? "<str>" : "<num>";
        if (hasPostfixStart(0)) {
          parsePostfixChain(literalBase, depth + 1);
        }
        continue;
      }
      if (tok.type === "PUNCT" && (tok.value === "(" || tok.value === "[")) {
        const openChar = consume().value;
        const subClose = openChar === "(" ? ")" : "]";
        const subItems = parseRhsTupleElements(subClose, depth + 1);
        if (hasPostfixStart(0)) {
          hasOtherTokens = true;
          singleSource = null;
          nestedSeq = null;
          const base =
            openChar === "(" && subItems.type === "expr" && subItems.source !== null
              ? subItems.source
              : "<expr>";
          const postExpr = parsePostfixChain(base, depth + 1);
          parseDivChain(postExpr, depth + 1);
        } else if (!hasOtherTokens && singleSource === null && nestedSeq === null) {
          nestedSeq = subItems;
        } else {
          hasOtherTokens = true;
          singleSource = null;
          nestedSeq = null;
        }
        continue;
      }
      if (tok.type === "PUNCT" && tok.value === "{") {
        hasOtherTokens = true;
        singleSource = null;
        nestedSeq = null;
        consume();
        markBareOpenIfNeeded(parseGroupExpr("{", depth + 1));
        continue;
      }
      hasOtherTokens = true;
      singleSource = null;
      nestedSeq = null;
      consume();
    }

    if (!hasOtherTokens && nestedSeq !== null) {
      return nestedSeq;
    }
    return { type: "expr", source: hasOtherTokens ? null : singleSource };
  }

  function parseRhsTupleElements(closeChar, depth) {
    if (depth > MAX_AST_DEPTH) {
      throw new Error("Python AST nesting depth exceeded.");
    }
    const items = [];
    let sawComma = false;
    while (pos < tokens.length) {
      const tok = peek();
      if (!tok) break;
      if (closeChar !== null && tok.type === "PUNCT" && tok.value === closeChar) {
        consume();
        break;
      }
      if (closeChar === null && tok.type === "NEWLINE") {
        break;
      }
      const beforePos = pos;
      const item = parseSingleRhsItem(closeChar, depth + 1);
      items.push(item);
      if (peek()?.type === "PUNCT" && peek()?.value === ",") {
        sawComma = true;
        consume();
        continue;
      }
      if (closeChar !== null && peek()?.type === "PUNCT" && peek()?.value === closeChar) {
        consume();
        break;
      }
      if (pos === beforePos) {
        consume();
      }
      break;
    }
    if ((closeChar === ")" || closeChar === null) && items.length === 1 && !sawComma) {
      return items[0];
    }
    return { type: "seq", items };
  }

  function collectTargetNames(node, out) {
    if (node.type === "name") {
      if (node.name && node.name !== "_") {
        out.push(node.name);
      }
      return;
    }
    for (const item of node.items) {
      collectTargetNames(item, out);
    }
  }

  function collectRhsSources(node, out) {
    if (node.type === "expr") {
      if (node.source !== null) {
        out.push(node.source);
      }
      return;
    }
    for (const item of node.items) {
      collectRhsSources(item, out);
    }
  }

  function bindUnpackingTargets(targetNode, rhsNode) {
    if (targetNode.type === "name") {
      if (targetNode.name === "_") return;
      if (rhsNode.type === "expr") {
        if (rhsNode.source !== null) {
          assignments.push({ target: targetNode.name, source: rhsNode.source });
        }
      } else {
        const sources = [];
        collectRhsSources(rhsNode, sources);
        for (const source of sources) {
          assignments.push({ target: targetNode.name, source });
        }
      }
      return;
    }
    if (rhsNode.type === "seq") {
      const tItems = targetNode.items;
      const rItems = rhsNode.items;
      const starIndices = [];
      for (let i = 0; i < tItems.length; i += 1) {
        if (tItems[i].type === "name" && tItems[i].starred) {
          starIndices.push(i);
        }
      }
      if (starIndices.length === 0 && tItems.length === rItems.length) {
        for (let i = 0; i < tItems.length; i += 1) {
          bindUnpackingTargets(tItems[i], rItems[i]);
        }
        return;
      }
      if (starIndices.length === 1 && rItems.length >= tItems.length - 1) {
        const starIdx = starIndices[0];
        const suffixCount = tItems.length - 1 - starIdx;
        for (let i = 0; i < starIdx; i += 1) {
          bindUnpackingTargets(tItems[i], rItems[i]);
        }
        for (let i = 0; i < suffixCount; i += 1) {
          bindUnpackingTargets(tItems[tItems.length - 1 - i], rItems[rItems.length - 1 - i]);
        }
        const midEnd = rItems.length - suffixCount;
        for (let i = starIdx; i < midEnd; i += 1) {
          bindUnpackingTargets(tItems[starIdx], rItems[i]);
        }
        return;
      }
    }
    const targetNames = [];
    const rhsSources = [];
    collectTargetNames(targetNode, targetNames);
    collectRhsSources(rhsNode, rhsSources);
    for (const name of targetNames) {
      for (const source of rhsSources) {
        assignments.push({ target: name, source });
      }
    }
  }

  function parseAnnotatedAssignment(target) {
    consume(); // ':'
    while (pos < tokens.length) {
      const t = peek();
      if (!t || t.type === "NEWLINE") break;
      if (t.type === "PUNCT" && t.value === "=" && peek(1)?.value !== "=") {
        consume(); // '='
        const rhsTok = peek();
        if (rhsTok?.type === "IDENT") {
          const rhsExpr = isWalrusAt(0) ? parseWalrusExpr(0) : parseExprChain(0);
          markBareOpenIfNeeded(rhsExpr);
          const source = extractAssignmentSource(rhsExpr);
          if (source !== null) {
            assignments.push({ target, source });
          }
        } else if (
          rhsTok?.type === "PUNCT" &&
          (rhsTok.value === "(" || rhsTok.value === "[" || rhsTok.value === "{")
        ) {
          const openChar = consume().value;
          const rhsExpr = parseGroupExpr(openChar, 0);
          markBareOpenIfNeeded(rhsExpr);
          const source = extractAssignmentSource(rhsExpr);
          if (source !== null) {
            assignments.push({ target, source });
          }
        }
        break;
      }
      if (t.type === "IDENT") {
        if (isWalrusAt(0)) {
          markBareOpenIfNeeded(parseWalrusExpr(0));
        } else {
          markBareOpenIfNeeded(parseExprChain(0));
        }
        continue;
      }
      if (t.type === "STRING" || t.type === "NUMBER") {
        const literalBase = consume().type === "STRING" ? "<str>" : "<num>";
        if (hasPostfixStart(0)) {
          parsePostfixChain(literalBase, 0);
        }
        continue;
      }
      if (t.type === "PUNCT" && (t.value === "(" || t.value === "[" || t.value === "{")) {
        const openChar = consume().value;
        markBareOpenIfNeeded(parseGroupExpr(openChar, 0));
        continue;
      }
      consume();
    }
  }

  function parsePostfixChain(base, depth) {
    if (depth > MAX_AST_DEPTH) {
      throw new Error("Python AST nesting depth exceeded.");
    }
    let chain = base;
    let hasCall = false;
    let hasSubscript = false;

    while (pos < tokens.length) {
      const next = peek();
      if (!next) break;
      if (next.type === "PUNCT" && next.value === "(") {
        hasCall = true;
        consume(); // '('
        const args = parseCallArgs(depth + 1);
        calls.push({ type: "Call", target: chain, args });
        // Support chained method calls, subscripts, or repeated calls like
        // Path("x").write_text("y") or "".__class__.__mro__[1].__subclasses__()[40]
        if (peek()?.type === "PUNCT" && peek()?.value === "." && peek(1)?.type === "IDENT") {
          consume(); // '.'
          const method = readDottedName();
          if (method) {
            chain = `${chain}().${method}`;
            continue;
          }
        }
        if (peek()?.type === "PUNCT" && (peek()?.value === "[" || peek()?.value === "(")) {
          chain = `${chain}()`;
          continue;
        }
        return { chain: `${chain}()`, hasCall, hasSubscript };
      }
      if (next.type === "PUNCT" && next.value === "[") {
        hasSubscript = true;
        consume(); // '['
        const stringKey = parseSubscriptKey(depth + 1);
        chain = stringKey !== null ? `${chain}[${JSON.stringify(stringKey)}]` : `${chain}[]`;
        continue;
      }
      if (next.type === "PUNCT" && next.value === "." && peek(1)?.type === "IDENT") {
        consume();
        const attr = readDottedName();
        if (attr) {
          chain = `${chain}.${attr}`;
          continue;
        }
      }
      break;
    }

    if (chain.includes(".") || hasSubscript) {
      attributes.push({ type: "Attribute", target: chain });
    }
    return { chain, hasCall, hasSubscript };
  }

  function parseExprChain(depth) {
    if (depth > MAX_AST_DEPTH) {
      throw new Error("Python AST nesting depth exceeded.");
    }
    const base = readDottedName();
    if (!base) return null;
    const expr = parsePostfixChain(base, depth);
    const isBareOpenRef = base === "open" && !expr.hasCall && !expr.hasSubscript;
    return parseDivChain(isBareOpenRef ? { ...expr, isBareOpenRef: true } : expr, depth);
  }

  let atStmtStart = true;

  while (pos < tokens.length) {
    const tok = peek();
    if (!tok) break;
    if (tok.type === "NEWLINE") {
      consume();
      atStmtStart = true;
      continue;
    }
    if (tok.type === "IDENT") {
      const startedAtStmt = atStmtStart;
      atStmtStart = false;
      if (startedAtStmt && tok.value === "import") {
        parseImportStmt();
        continue;
      }
      if (startedAtStmt && tok.value === "from") {
        parseImportFromStmt();
        continue;
      }
      if (tok.value === "def" || tok.value === "class") {
        consume();
        if (peek()?.type === "IDENT") consume();
        continue;
      }
      if (isWalrusAt(0)) {
        parseWalrusExpr(0);
        continue;
      }
      // Annotated assignment: ref: TypeExpr = os
      if (
        startedAtStmt &&
        !PYTHON_KEYWORDS.has(tok.value) &&
        peek(1)?.type === "PUNCT" &&
        peek(1)?.value === ":" &&
        peek(2)?.value !== "="
      ) {
        const target = consume().value;
        parseAnnotatedAssignment(target);
        continue;
      }
      // Tuple/list unpacking assignment: a, b = os, 1
      if (startedAtStmt && !PYTHON_KEYWORDS.has(tok.value) && canStartUnpackingAssignment()) {
        const targetNode = parseUnpackingTargetList(null, 0);
        if (peek()?.type === "PUNCT" && peek()?.value === "=") {
          consume(); // '='
          const rhsNode = parseRhsTupleElements(null, 0);
          bindUnpackingTargets(targetNode, rhsNode);
        }
        continue;
      }
      // Simple assignment binding(s): ref = os, fn = os.popen, a = b = os
      if (peek(1)?.type === "PUNCT" && peek(1)?.value === "=" && peek(2)?.value !== "=") {
        const targets = [];
        while (
          peek()?.type === "IDENT" &&
          peek(1)?.type === "PUNCT" &&
          peek(1)?.value === "=" &&
          peek(2)?.value !== "="
        ) {
          targets.push(consume().value);
          consume(); // '='
        }
        const rhsTok = peek();
        if (rhsTok?.type === "IDENT") {
          const rhsExpr = parseExprChain(0);
          markBareOpenIfNeeded(rhsExpr);
          const source = extractAssignmentSource(rhsExpr);
          if (source !== null) {
            for (const target of targets) {
              assignments.push({ target, source });
            }
          }
        } else if (
          rhsTok?.type === "PUNCT" &&
          (rhsTok.value === "(" || rhsTok.value === "[" || rhsTok.value === "{")
        ) {
          const openChar = consume().value;
          const rhsExpr = parseGroupExpr(openChar, 0);
          markBareOpenIfNeeded(rhsExpr);
          const source = extractAssignmentSource(rhsExpr);
          if (source !== null) {
            for (const target of targets) {
              assignments.push({ target, source });
            }
          }
        }
        continue;
      }
      markBareOpenIfNeeded(parseExprChain(0));
      continue;
    }
    if (tok.type === "STRING" || tok.type === "NUMBER") {
      atStmtStart = false;
      const literalBase = consume().type === "STRING" ? "<str>" : "<num>";
      if (hasPostfixStart(0)) {
        parsePostfixChain(literalBase, 0);
      }
      continue;
    }
    if (
      atStmtStart &&
      tok.type === "PUNCT" &&
      (tok.value === "(" || tok.value === "[" || tok.value === "*") &&
      canStartUnpackingAssignment()
    ) {
      atStmtStart = false;
      const targetNode = parseUnpackingTargetList(null, 0);
      if (peek()?.type === "PUNCT" && peek()?.value === "=") {
        consume(); // '='
        const rhsNode = parseRhsTupleElements(null, 0);
        bindUnpackingTargets(targetNode, rhsNode);
      }
      continue;
    }
    if (tok.type === "PUNCT" && (tok.value === "(" || tok.value === "[" || tok.value === "{")) {
      atStmtStart = false;
      const openChar = consume().value;
      markBareOpenIfNeeded(parseGroupExpr(openChar, 0));
      continue;
    }
    const consumed = consume();
    atStmtStart = consumed?.type === "PUNCT" && consumed?.value === ":";
  }

  return { imports, calls, attributes, assignments, hasBareOpen };
}

function extractTargetRoot(str) {
  let end = str.length;
  const dotIdx = str.indexOf(".");
  if (dotIdx !== -1 && dotIdx < end) end = dotIdx;
  const parenIdx = str.indexOf("(");
  if (parenIdx !== -1 && parenIdx < end) end = parenIdx;
  const bracketIdx = str.indexOf("[");
  if (bracketIdx !== -1 && bracketIdx < end) end = bracketIdx;
  return end === str.length ? str : str.slice(0, end);
}

function classifyModuleName(moduleName, cache = null) {
  if (!moduleName) return null;
  if (cache !== null) {
    const cached = cache.get(moduleName);
    if (cached !== undefined) return cached;
  }
  // Strip any call/subscript suffix before checking module prefixes
  let cleanEnd = moduleName.length;
  const parenIdx = moduleName.indexOf("(");
  if (parenIdx !== -1 && parenIdx < cleanEnd) cleanEnd = parenIdx;
  const bracketIdx = moduleName.indexOf("[");
  if (bracketIdx !== -1 && bracketIdx < cleanEnd) cleanEnd = bracketIdx;
  const cleanName = cleanEnd === moduleName.length ? moduleName : moduleName.slice(0, cleanEnd);
  let result = null;
  if (cleanName) {
    const direct = MODULE_CLASSIFICATIONS.get(cleanName);
    if (direct !== undefined) {
      result = direct;
    } else {
      let dotIdx = cleanName.lastIndexOf(".");
      while (dotIdx !== -1) {
        const prefixMatch = MODULE_CLASSIFICATIONS.get(cleanName.slice(0, dotIdx));
        if (prefixMatch !== undefined) {
          result = prefixMatch;
          break;
        }
        dotIdx = cleanName.lastIndexOf(".", dotIdx - 1);
      }
    }
  }
  if (cache !== null) {
    cache.set(moduleName, result);
  }
  return result;
}

function isSensitiveWildcardModule(mod) {
  if (!mod) return false;
  if (classifyModuleName(mod) !== null) return true;
  return (
    OS_LIKE_MODULES.has(mod) ||
    IO_LIKE_MODULES.has(mod) ||
    SENSITIVE_WILDCARD_EXTRA_MODULES.has(mod)
  );
}

function resolveOpenPermissions(args, { modeArgIndex = 1 } = {}) {
  let mode = null;
  let hasUnknownMode = false;
  for (const arg of args) {
    if (arg.keyword === "mode") {
      if (typeof arg.stringValue === "string") {
        mode = arg.stringValue;
      } else {
        hasUnknownMode = true;
      }
      break;
    }
    if (arg.isStarred) {
      hasUnknownMode = true;
    }
  }
  if (mode === null && !hasUnknownMode) {
    if (
      args.length > modeArgIndex &&
      args[modeArgIndex].keyword === null &&
      !args[modeArgIndex].isKwargs
    ) {
      if (typeof args[modeArgIndex].stringValue === "string") {
        mode = args[modeArgIndex].stringValue;
      } else {
        hasUnknownMode = true;
      }
    } else if (args.some((arg) => arg.isKwargs)) {
      hasUnknownMode = true;
    }
  }
  if (mode === null) {
    // open(path) / Path.open() defaults to read mode in Python unless a dynamic mode expression was passed
    if (hasUnknownMode || (modeArgIndex === 1 && args.length >= 2)) {
      return [PERMISSION_FILE_READ, PERMISSION_FILE_WRITE];
    }
    return [PERMISSION_FILE_READ];
  }
  if (/[wax+]/.test(mode)) {
    return [PERMISSION_FILE_WRITE];
  }
  return [PERMISSION_FILE_READ];
}

function isSensitiveNormalizedIdentifier(name) {
  if (!name) return false;
  if (PYTHON_KEYWORDS.has(name)) return true;
  if (
    DYNAMIC_BUILTINS.has(name) ||
    REFLECTION_BUILTINS.has(name) ||
    EXTRA_SENSITIVE_BUILTINS.has(name)
  ) {
    return true;
  }
  if (
    classifyModuleName(name) !== null ||
    OS_LIKE_MODULES.has(name) ||
    IO_LIKE_MODULES.has(name) ||
    SENSITIVE_WILDCARD_EXTRA_MODULES.has(name) ||
    name === "pathlib" ||
    name === "urllib"
  ) {
    return true;
  }
  return name.startsWith("__") && name.endsWith("__") && name.length > 4;
}

function isSensitiveAliasSource(canonical, classifyCache = null) {
  if (!canonical) return false;
  const cleanRoot = extractTargetRoot(canonical);
  if (!cleanRoot) return false;
  if (classifyModuleName(canonical, classifyCache) !== null) return true;
  if (
    OS_LIKE_MODULES.has(cleanRoot) ||
    IO_LIKE_MODULES.has(cleanRoot) ||
    DYNAMIC_BUILTINS.has(cleanRoot) ||
    REFLECTION_BUILTINS.has(cleanRoot) ||
    NAMESPACE_REFLECTION_BUILTINS.has(cleanRoot) ||
    SENSITIVE_WILDCARD_EXTRA_MODULES.has(cleanRoot) ||
    cleanRoot === "open" ||
    cleanRoot === "builtins" ||
    cleanRoot === "__builtins__" ||
    cleanRoot === "pathlib" ||
    cleanRoot === "Path" ||
    cleanRoot === "PosixPath" ||
    cleanRoot === "WindowsPath" ||
    cleanRoot === "urllib"
  ) {
    return true;
  }
  return false;
}

function extractPep263Encoding(source) {
  if (typeof source !== "string" || source.length === 0) return null;
  const normalized = source.startsWith("\uFEFF") ? source.slice(1) : source;
  const lines = normalized.split(/\r\n|\r|\n/, 2);
  for (const line of lines) {
    const match = PEP263_CODING_PATTERN.exec(line);
    if (match) {
      return match[1];
    }
  }
  return null;
}

function isAllowedPep263Encoding(encoding) {
  if (typeof encoding !== "string") return false;
  const normalized = encoding.trim().toLowerCase().replace(/[_-]+/g, "-");
  return ALLOWED_PEP263_ENCODINGS.has(normalized);
}

function extractSensitiveDunderAttr(canonical) {
  if (!canonical || !canonical.includes(".")) return null;
  const segments = canonical.split(".");
  for (let i = 1; i < segments.length; i += 1) {
    const clean = segments[i].split(/[([]/, 1)[0];
    if (SENSITIVE_DUNDER_ATTRS.has(clean) || SENSITIVE_FRAME_ATTRS.has(clean)) {
      return clean;
    }
  }
  return null;
}

function resolveCanonicalTarget(target, aliasMap, visited = null, hops = 0) {
  if (aliasMap.size === 0 || hops >= MAX_ALIAS_HOPS) return target;
  // Handle chained calls like Path().write_text -> pathlib.Path().write_text
  const chainSplit = target.indexOf("().");
  if (chainSplit !== -1) {
    const head = target.slice(0, chainSplit);
    const resolvedHead = resolveCanonicalTarget(head, aliasMap, visited, hops + 1);
    return resolvedHead === head ? target : `${resolvedHead}${target.slice(chainSplit)}`;
  }
  // Handle subscript chains like modules["os"].system -> sys.modules["os"].system
  const bracketSplit = target.indexOf("[");
  if (bracketSplit !== -1) {
    const head = target.slice(0, bracketSplit);
    const resolvedHead = resolveCanonicalTarget(head, aliasMap, visited, hops + 1);
    return resolvedHead === head ? target : `${resolvedHead}${target.slice(bracketSplit)}`;
  }
  // Handle call-result suffixes like g() -> globals()
  if (target.endsWith("()")) {
    const head = target.slice(0, -2);
    const resolvedHead = resolveCanonicalTarget(head, aliasMap, visited, hops + 1);
    return resolvedHead === head ? target : `${resolvedHead}()`;
  }
  const dotIdx = target.indexOf(".");
  const root = dotIdx === -1 ? target : target.slice(0, dotIdx);
  const mapped = aliasMap.get(root);
  if (mapped !== undefined && (visited === null || !visited.has(root))) {
    const expanded = dotIdx === -1 ? mapped : `${mapped}${target.slice(dotIdx)}`;
    if (expanded !== target) {
      const nextVisited = visited === null ? new Set([root]) : new Set(visited);
      if (visited !== null) nextVisited.add(root);
      return resolveCanonicalTarget(expanded, aliasMap, nextVisited, hops + 1);
    }
    return expanded;
  }
  return target;
}

/**
 * Analyzes a single Python source string using the deterministic AST analyzer.
 * @param {string} source
 * @param {string} [entryName]
 * @param {Array<string | { id: string }> | ReadonlySet<string>} [declaredPermissions]
 */
export function scanPythonSource(source, entryName = "<python>", declaredPermissions = []) {
  const declared = normalizeDeclaredPermissions(declaredPermissions);

  const aliasMap = new Map();
  const classifyCache = new Map();
  const wildcardImports = new Set();
  const importedPartialSensitiveModules = new Set();
  const findings = [];
  const findingsByKey = new Map();

  const addFinding = (category, symbol, requiredPermissions) => {
    const key = `${category}|${entryName}|${symbol}`;
    const existing = findingsByKey.get(key);
    if (existing) {
      if (requiredPermissions.length === 0) {
        existing.failClosed = true;
        existing.entry.declaredPermissionMatched = false;
        return;
      }
      let changed = false;
      for (const perm of requiredPermissions) {
        if (!existing.requiredPermissions.includes(perm)) {
          existing.requiredPermissions.push(perm);
          changed = true;
        }
      }
      if (changed && !existing.failClosed) {
        existing.entry.declaredPermissionMatched =
          existing.requiredPermissions.length > 0 &&
          existing.requiredPermissions.every((perm) => declared.has(perm));
      }
      return;
    }
    const failClosed = requiredPermissions.length === 0;
    const declaredPermissionMatched =
      !failClosed && requiredPermissions.every((perm) => declared.has(perm));
    const entry = {
      category,
      className: entryName,
      symbol,
      declaredPermissionMatched,
    };
    findingsByKey.set(key, {
      entry,
      requiredPermissions: [...requiredPermissions],
      failClosed,
    });
    findings.push(entry);
  };

  // Fail-closed on non-UTF-8 PEP 263 source encoding declarations (e.g. unicode_escape,
  // raw_unicode_escape, latin-1) that rewrite the character stream before Python lexing.
  const declaredEncoding = extractPep263Encoding(source);
  if (declaredEncoding !== null && !isAllowedPep263Encoding(declaredEncoding)) {
    addFinding(
      CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION,
      `pep263-encoding (${declaredEncoding})`,
      [],
    );
  }

  let tokens = [];
  let ast;
  try {
    tokens = tokenizePython(source);
    ast = parsePythonAst(tokens);
  } catch (error) {
    // Fail-closed: unparseable or excessively nested Python must never yield an empty audit.
    const reason = error instanceof Error ? error.message : String(error);
    addFinding(
      CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION,
      `ast-parse-error (${reason})`,
      [],
    );
    ast = { imports: [], calls: [], attributes: [], assignments: [], hasBareOpen: false };
  }

  for (const imp of ast.imports) {
    if (imp.type === "Import") {
      for (const item of imp.names) {
        const rootMod = item.name.split(".")[0];
        if (PARTIAL_SENSITIVE_MODULES.has(rootMod)) {
          importedPartialSensitiveModules.add(rootMod);
        }
        const localName = item.asname ?? rootMod;
        aliasMap.set(localName, item.asname ? item.name : rootMod);
        const match = classifyModuleName(item.name, classifyCache);
        if (match) {
          addFinding(match.category, `import ${item.name}`, match.permissions);
        }
      }
    } else if (imp.type === "ImportFrom") {
      const mod = imp.module;
      const rootMod = mod ? mod.split(".")[0] : "";
      if (PARTIAL_SENSITIVE_MODULES.has(rootMod)) {
        importedPartialSensitiveModules.add(rootMod);
      }
      const modMatch = classifyModuleName(mod, classifyCache);
      for (const item of imp.names) {
        const fullName = mod ? `${mod}.${item.name}` : item.name;
        if (item.name === "*") {
          if (mod) {
            wildcardImports.add(mod);
            if (isSensitiveWildcardModule(mod)) {
              addFinding(
                CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION,
                `from ${mod} import *`,
                [PERMISSION_HOST_UNSAFE],
              );
            }
          }
          if (modMatch) {
            addFinding(modMatch.category, fullName, modMatch.permissions);
          }
          continue;
        }
        const localName = item.asname ?? item.name;
        aliasMap.set(localName, fullName);
        const fullMatch = classifyModuleName(fullName, classifyCache);
        if (fullMatch) {
          addFinding(fullMatch.category, fullName, fullMatch.permissions);
        } else if (modMatch) {
          addFinding(modMatch.category, fullName, modMatch.permissions);
        } else if (OS_LIKE_MODULES.has(mod)) {
          if (OS_PROCESS_ATTRS.has(item.name)) {
            addFinding(CAPABILITY_CATEGORIES.PROCESS_EXECUTION, fullName, [PERMISSION_PROCESS_RUN]);
          } else if (OS_WRITE_ATTRS.has(item.name)) {
            addFinding(CAPABILITY_CATEGORIES.FILESYSTEM_IO, fullName, [PERMISSION_FILE_WRITE]);
          } else if (OS_READ_ATTRS.has(item.name)) {
            addFinding(CAPABILITY_CATEGORIES.FILESYSTEM_IO, fullName, [PERMISSION_FILE_READ]);
          }
        } else if (mod === "shutil" && SHUTIL_WRITE_ATTRS.has(item.name)) {
          addFinding(CAPABILITY_CATEGORIES.FILESYSTEM_IO, fullName, [PERMISSION_FILE_WRITE]);
        } else if (IO_LIKE_MODULES.has(mod) && IO_OPEN_ATTRS.has(item.name)) {
          addFinding(CAPABILITY_CATEGORIES.FILESYSTEM_IO, fullName, [
            PERMISSION_FILE_READ,
            PERMISSION_FILE_WRITE,
          ]);
        }
      }
    }
  }

  const hasPartialSensitiveImport = importedPartialSensitiveModules.size > 0;
  const hasSysImport = hasPartialSensitiveImport && importedPartialSensitiveModules.has("sys");
  let hasOsLikeImport = false;
  let hasIoLikeImport = false;
  if (hasPartialSensitiveImport) {
    for (const osMod of OS_LIKE_MODULES) {
      if (importedPartialSensitiveModules.has(osMod)) {
        hasOsLikeImport = true;
        break;
      }
    }
    for (const ioMod of IO_LIKE_MODULES) {
      if (importedPartialSensitiveModules.has(ioMod)) {
        hasIoLikeImport = true;
        break;
      }
    }
  }
  const hasAsyncioImport =
    hasPartialSensitiveImport && importedPartialSensitiveModules.has("asyncio");
  const hasOperatorImport =
    hasPartialSensitiveImport &&
    (importedPartialSensitiveModules.has("operator") ||
      importedPartialSensitiveModules.has("_operator"));
  const hasShutilImport =
    hasPartialSensitiveImport && importedPartialSensitiveModules.has("shutil");
  const hasTempfileImport =
    hasPartialSensitiveImport && importedPartialSensitiveModules.has("tempfile");
  const hasPathlibImport =
    hasPartialSensitiveImport && importedPartialSensitiveModules.has("pathlib");

  // Propagate simple variable assignment aliases (e.g. ref = os; b = ref; fn = os.popen)
  // via bounded fixed-point iteration with cycle protection, shrinking pending bindings each pass.
  if (ast.assignments.length > 0) {
    let pending = ast.assignments;
    for (let pass = 0; pass < MAX_ALIAS_PASSES; pass += 1) {
      let changed = false;
      const nextCandidates = [];
      const pendingTargets = new Set();
      const addedInPass = new Set();
      for (let idx = 0; idx < pending.length; idx += 1) {
        const binding = pending[idx];
        if (aliasMap.has(binding.target)) continue;
        const resolved = resolveCanonicalTarget(binding.source, aliasMap);
        if (resolved === binding.target) continue;
        if (isSensitiveAliasSource(resolved, classifyCache)) {
          aliasMap.set(binding.target, resolved);
          addedInPass.add(binding.target);
          changed = true;
        } else {
          const root = extractTargetRoot(resolved);
          nextCandidates.push({ binding, root });
          pendingTargets.add(binding.target);
        }
      }
      if (!changed || nextCandidates.length === 0) break;
      const pruned = [];
      for (let idx = 0; idx < nextCandidates.length; idx += 1) {
        const candidate = nextCandidates[idx];
        if (aliasMap.has(candidate.binding.target)) continue;
        if (addedInPass.has(candidate.root) || pendingTargets.has(candidate.root)) {
          pruned.push(candidate.binding);
        }
      }
      if (pruned.length === 0) break;
      pending = pruned;
    }
  }

  const isSuspiciousReflectionCall = (args) => {
    if (!Array.isArray(args) || args.length < 2) return true;
    const targetArg = args[0];
    const attrArg = args[1];
    if (targetArg.hasCallOrSubscript) return true;
    if (typeof targetArg.identValue === "string") {
      const targetDot = targetArg.identValue.indexOf(".");
      const targetRoot =
        targetDot === -1 ? targetArg.identValue : targetArg.identValue.slice(0, targetDot);
      if (
        targetRoot === "__builtins__" ||
        targetRoot === "builtins" ||
        aliasMap.has(targetRoot) ||
        OS_LIKE_MODULES.has(targetRoot) ||
        IO_LIKE_MODULES.has(targetRoot) ||
        classifyModuleName(targetArg.identValue, classifyCache) !== null
      ) {
        return true;
      }
    }
    if (typeof attrArg.stringValue !== "string") {
      // Dynamic (non-literal) attribute name
      return true;
    }
    if (
      attrArg.stringValue.startsWith("__") ||
      SENSITIVE_FRAME_ATTRS.has(attrArg.stringValue) ||
      DYNAMIC_BUILTINS.has(attrArg.stringValue) ||
      OS_PROCESS_ATTRS.has(attrArg.stringValue)
    ) {
      return true;
    }
    return false;
  };

  const inspectSymbol = (canonical, args) => {
    // High-risk dunder reflection attributes (e.g. "".__class__.__mro__[1].__subclasses__())
    const sensitiveDunder = extractSensitiveDunderAttr(canonical);
    if (sensitiveDunder !== null) {
      addFinding(CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION, `.${sensitiveDunder}`, [
        PERMISSION_HOST_UNSAFE,
      ]);
    }

    // Subscript access on sys.modules (e.g. sys.modules["os"].system)
    if (canonical.startsWith("sys.modules[")) {
      addFinding(CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION, "sys.modules", [
        PERMISSION_HOST_UNSAFE,
      ]);
      const match = /^sys\.modules\["([^"]+)"\](?:\.(.+))?$/.exec(canonical);
      if (match) {
        const modName = match[1];
        const attrTail = match[2];
        if (attrTail) {
          inspectSymbol(`${modName}.${attrTail}`, args);
        } else {
          const modMatch = classifyModuleName(modName, classifyCache);
          if (modMatch) {
            addFinding(modMatch.category, `sys.modules["${modName}"]`, modMatch.permissions);
          }
        }
      }
      return true;
    }

    // Builtin calls
    if (DYNAMIC_BUILTINS.has(canonical)) {
      addFinding(CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION, canonical, [
        PERMISSION_HOST_UNSAFE,
      ]);
      return false;
    }
    const callChainIdx = canonical.indexOf("()");
    const callChainRoot = callChainIdx === -1 ? canonical : canonical.slice(0, callChainIdx);
    const isNamespaceBuiltinCallOrRef =
      (NAMESPACE_REFLECTION_BUILTINS.has(callChainRoot) &&
        (args !== null || callChainIdx !== -1)) ||
      (callChainRoot.startsWith("builtins.") &&
        NAMESPACE_REFLECTION_BUILTINS.has(callChainRoot.slice(9)));
    if (isNamespaceBuiltinCallOrRef) {
      addFinding(CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION, callChainRoot, [
        PERMISSION_HOST_UNSAFE,
      ]);
      return false;
    }
    if (
      REFLECTION_BUILTINS.has(canonical) ||
      (canonical.startsWith("builtins.") && REFLECTION_BUILTINS.has(canonical.slice(9)))
    ) {
      if (isSuspiciousReflectionCall(args)) {
        addFinding(CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION, canonical, [
          PERMISSION_HOST_UNSAFE,
        ]);
        if (
          Array.isArray(args) &&
          args.length >= 2 &&
          typeof args[0].identValue === "string" &&
          typeof args[1].stringValue === "string"
        ) {
          const resolvedTarget = resolveCanonicalTarget(args[0].identValue, aliasMap);
          inspectSymbol(`${resolvedTarget}.${args[1].stringValue}`, null);
        }
      }
      return true;
    }
    if (
      canonical === "open" ||
      canonical === "io.open" ||
      canonical === "_io.open" ||
      canonical === "builtins.open"
    ) {
      const perms = args
        ? resolveOpenPermissions(args)
        : [PERMISSION_FILE_READ, PERMISSION_FILE_WRITE];
      addFinding(CAPABILITY_CATEGORIES.FILESYSTEM_IO, canonical, perms);
      return true;
    }

    // Chained pathlib.Path(...).method()
    if (callChainIdx !== -1) {
      const chainIdx = canonical.indexOf("().", callChainIdx);
      if (chainIdx !== -1) {
        const receiver = canonical.slice(0, chainIdx);
        if (PATHLIB_PATH_CLASSES.has(receiver)) {
          const lastDotIdx = canonical.lastIndexOf(".");
          const method = extractTargetRoot(canonical.slice(lastDotIdx + 1));
          if (method === "open") {
            const perms = args
              ? resolveOpenPermissions(args, { modeArgIndex: 0 })
              : [PERMISSION_FILE_READ, PERMISSION_FILE_WRITE];
            addFinding(CAPABILITY_CATEGORIES.FILESYSTEM_IO, "pathlib.Path.open", perms);
            return true;
          }
          if (PATHLIB_WRITE_METHODS.has(method)) {
            addFinding(CAPABILITY_CATEGORIES.FILESYSTEM_IO, `pathlib.Path.${method}`, [
              PERMISSION_FILE_WRITE,
            ]);
            return false;
          }
          if (PATHLIB_READ_METHODS.has(method)) {
            addFinding(CAPABILITY_CATEGORIES.FILESYSTEM_IO, `pathlib.Path.${method}`, [
              PERMISSION_FILE_READ,
            ]);
            return false;
          }
        }
      }
    }

    // Bare symbol calls resolved through wildcard imports (e.g. from os import *; system(...))
    const dotIdx = canonical.indexOf(".");
    if (dotIdx === -1) {
      if (wildcardImports.size > 0) {
        for (const wildcardMod of wildcardImports) {
          if (OS_LIKE_MODULES.has(wildcardMod)) {
            if (OS_PROCESS_ATTRS.has(canonical)) {
              addFinding(CAPABILITY_CATEGORIES.PROCESS_EXECUTION, `${wildcardMod}.${canonical}`, [
                PERMISSION_PROCESS_RUN,
              ]);
              return false;
            }
            if (OS_WRITE_ATTRS.has(canonical)) {
              addFinding(CAPABILITY_CATEGORIES.FILESYSTEM_IO, `${wildcardMod}.${canonical}`, [
                PERMISSION_FILE_WRITE,
              ]);
              return false;
            }
            if (OS_READ_ATTRS.has(canonical)) {
              addFinding(CAPABILITY_CATEGORIES.FILESYSTEM_IO, `${wildcardMod}.${canonical}`, [
                PERMISSION_FILE_READ,
              ]);
              return false;
            }
          }
          if (wildcardMod === "shutil" && SHUTIL_WRITE_ATTRS.has(canonical)) {
            addFinding(CAPABILITY_CATEGORIES.FILESYSTEM_IO, `shutil.${canonical}`, [
              PERMISSION_FILE_WRITE,
            ]);
            return false;
          }
          if (IO_LIKE_MODULES.has(wildcardMod) && IO_OPEN_ATTRS.has(canonical)) {
            const perms = args
              ? resolveOpenPermissions(args)
              : [PERMISSION_FILE_READ, PERMISSION_FILE_WRITE];
            addFinding(CAPABILITY_CATEGORIES.FILESYSTEM_IO, `${wildcardMod}.${canonical}`, perms);
            return true;
          }
          if (wildcardMod === "tempfile" && TEMPFILE_WRITE_ATTRS.has(canonical)) {
            addFinding(CAPABILITY_CATEGORIES.FILESYSTEM_IO, `tempfile.${canonical}`, [
              PERMISSION_FILE_WRITE,
            ]);
            return false;
          }
          if (wildcardMod === "asyncio" && ASYNCIO_PROCESS_ATTRS.has(canonical)) {
            addFinding(CAPABILITY_CATEGORIES.PROCESS_EXECUTION, `asyncio.${canonical}`, [
              PERMISSION_PROCESS_RUN,
            ]);
            return false;
          }
          if (wildcardMod === "asyncio" && ASYNCIO_NETWORK_ATTRS.has(canonical)) {
            addFinding(CAPABILITY_CATEGORIES.NETWORK_IO, `asyncio.${canonical}`, [
              PERMISSION_NETWORK_FETCH,
            ]);
            return false;
          }
          if (
            (wildcardMod === "operator" || wildcardMod === "_operator") &&
            OPERATOR_DYNAMIC_ATTRS.has(canonical)
          ) {
            addFinding(
              CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION,
              `${wildcardMod}.${canonical}`,
              [PERMISSION_HOST_UNSAFE],
            );
            return false;
          }
          if (wildcardMod === "sys" && SYS_DYNAMIC_ATTRS.has(canonical)) {
            addFinding(CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION, `sys.${canonical}`, [
              PERMISSION_HOST_UNSAFE,
            ]);
            return false;
          }
        }
      }
      return false;
    }

    // Module-qualified symbols
    const mod = canonical.slice(0, dotIdx);
    let attrEnd = canonical.length;
    const nextDot = canonical.indexOf(".", dotIdx + 1);
    if (nextDot !== -1 && nextDot < attrEnd) attrEnd = nextDot;
    const nextParen = canonical.indexOf("(", dotIdx + 1);
    if (nextParen !== -1 && nextParen < attrEnd) attrEnd = nextParen;
    const nextBracket = canonical.indexOf("[", dotIdx + 1);
    if (nextBracket !== -1 && nextBracket < attrEnd) attrEnd = nextBracket;
    const attr = canonical.slice(dotIdx + 1, attrEnd);

    if (OS_LIKE_MODULES.has(mod)) {
      if (OS_PROCESS_ATTRS.has(attr)) {
        addFinding(CAPABILITY_CATEGORIES.PROCESS_EXECUTION, `${mod}.${attr}`, [
          PERMISSION_PROCESS_RUN,
        ]);
        return false;
      }
      if (OS_WRITE_ATTRS.has(attr)) {
        addFinding(CAPABILITY_CATEGORIES.FILESYSTEM_IO, `${mod}.${attr}`, [PERMISSION_FILE_WRITE]);
        return false;
      }
      if (OS_READ_ATTRS.has(attr)) {
        addFinding(CAPABILITY_CATEGORIES.FILESYSTEM_IO, `${mod}.${attr}`, [PERMISSION_FILE_READ]);
        return false;
      }
    }
    if (IO_LIKE_MODULES.has(mod) && IO_OPEN_ATTRS.has(attr)) {
      const perms = args
        ? resolveOpenPermissions(args)
        : [PERMISSION_FILE_READ, PERMISSION_FILE_WRITE];
      addFinding(CAPABILITY_CATEGORIES.FILESYSTEM_IO, `${mod}.${attr}`, perms);
      return true;
    }
    if (mod === "shutil" && SHUTIL_WRITE_ATTRS.has(attr)) {
      addFinding(CAPABILITY_CATEGORIES.FILESYSTEM_IO, `shutil.${attr}`, [PERMISSION_FILE_WRITE]);
      return false;
    }
    if (mod === "tempfile") {
      addFinding(CAPABILITY_CATEGORIES.FILESYSTEM_IO, `tempfile.${attr}`, [PERMISSION_FILE_WRITE]);
      return false;
    }
    if (mod === "builtins" && DYNAMIC_BUILTINS.has(attr)) {
      addFinding(CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION, `builtins.${attr}`, [
        PERMISSION_HOST_UNSAFE,
      ]);
      return false;
    }
    const modMatch = classifyModuleName(canonical, classifyCache);
    if (modMatch) {
      addFinding(modMatch.category, canonical, modMatch.permissions);
      return false;
    }

    // Unknown-receiver fallback gated on imported partial-sensitive modules (covers both calls and attribute accesses)
    let usedArgs = false;
    if (hasPartialSensitiveImport) {
      const methodName =
        nextDot === -1 ? attr : extractTargetRoot(canonical.slice(canonical.lastIndexOf(".") + 1));

      if (
        hasSysImport &&
        (!SYS_DYNAMIC_ATTRS_IS_MODULES_ONLY || canonical.indexOf(".modules", dotIdx) !== -1)
      ) {
        let segStart = dotIdx + 1;
        while (segStart <= canonical.length) {
          const segDot = canonical.indexOf(".", segStart);
          const segEnd = segDot === -1 ? canonical.length : segDot;
          let cleanEnd = segEnd;
          const segParen = canonical.indexOf("(", segStart);
          if (segParen !== -1 && segParen < cleanEnd) cleanEnd = segParen;
          const segBracket = canonical.indexOf("[", segStart);
          if (segBracket !== -1 && segBracket < cleanEnd) cleanEnd = segBracket;
          if (cleanEnd > segStart) {
            const cleanSeg = canonical.slice(segStart, cleanEnd);
            if (SYS_DYNAMIC_ATTRS.has(cleanSeg)) {
              addFinding(CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION, `*.${cleanSeg}`, [
                PERMISSION_HOST_UNSAFE,
              ]);
            }
          }
          if (segDot === -1) break;
          segStart = segDot + 1;
        }
      }

      if (hasOsLikeImport) {
        if (OS_PROCESS_ATTRS.has(methodName)) {
          addFinding(CAPABILITY_CATEGORIES.PROCESS_EXECUTION, `*.${methodName}`, [
            PERMISSION_PROCESS_RUN,
          ]);
        }
        if (OS_WRITE_ATTRS.has(methodName)) {
          addFinding(CAPABILITY_CATEGORIES.FILESYSTEM_IO, `*.${methodName}`, [
            PERMISSION_FILE_WRITE,
          ]);
        }
        if (OS_READ_ATTRS.has(methodName)) {
          addFinding(CAPABILITY_CATEGORIES.FILESYSTEM_IO, `*.${methodName}`, [
            PERMISSION_FILE_READ,
          ]);
        }
      }

      if (hasAsyncioImport) {
        if (ASYNCIO_PROCESS_ATTRS.has(methodName)) {
          addFinding(CAPABILITY_CATEGORIES.PROCESS_EXECUTION, `*.${methodName}`, [
            PERMISSION_PROCESS_RUN,
          ]);
        }
        if (ASYNCIO_NETWORK_ATTRS.has(methodName)) {
          addFinding(CAPABILITY_CATEGORIES.NETWORK_IO, `*.${methodName}`, [
            PERMISSION_NETWORK_FETCH,
          ]);
        }
      }

      if (hasOperatorImport && OPERATOR_DYNAMIC_ATTRS.has(methodName)) {
        addFinding(CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION, `*.${methodName}`, [
          PERMISSION_HOST_UNSAFE,
        ]);
      }

      if (hasIoLikeImport && IO_OPEN_ATTRS.has(methodName)) {
        usedArgs = true;
        const perms = args
          ? resolveOpenPermissions(args)
          : [PERMISSION_FILE_READ, PERMISSION_FILE_WRITE];
        addFinding(CAPABILITY_CATEGORIES.FILESYSTEM_IO, `*.${methodName}`, perms);
      }

      if (hasShutilImport && SHUTIL_WRITE_ATTRS.has(methodName)) {
        addFinding(CAPABILITY_CATEGORIES.FILESYSTEM_IO, `*.${methodName}`, [PERMISSION_FILE_WRITE]);
      }

      if (hasTempfileImport && TEMPFILE_WRITE_ATTRS.has(methodName)) {
        addFinding(CAPABILITY_CATEGORIES.FILESYSTEM_IO, `*.${methodName}`, [PERMISSION_FILE_WRITE]);
      }

      if (hasPathlibImport) {
        if (methodName === "open") {
          usedArgs = true;
          const perms = args
            ? resolveOpenPermissions(args, { modeArgIndex: 0 })
            : [PERMISSION_FILE_READ, PERMISSION_FILE_WRITE];
          addFinding(CAPABILITY_CATEGORIES.FILESYSTEM_IO, "*.open", perms);
        } else if (PATHLIB_WRITE_METHODS.has(methodName)) {
          addFinding(CAPABILITY_CATEGORIES.FILESYSTEM_IO, `*.${methodName}`, [
            PERMISSION_FILE_WRITE,
          ]);
        } else if (PATHLIB_READ_METHODS.has(methodName)) {
          addFinding(CAPABILITY_CATEGORIES.FILESYSTEM_IO, `*.${methodName}`, [
            PERMISSION_FILE_READ,
          ]);
        }
      }
    }
    return usedArgs;
  };

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token.type !== "IDENT") continue;
    if (token.nonAscii && isSensitiveNormalizedIdentifier(token.value)) {
      addFinding(CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION, `unicode ${token.value}`, [
        PERMISSION_HOST_UNSAFE,
      ]);
    }
    if (!DYNAMIC_IDENTIFIER_TOKENS.has(token.value)) continue;
    const previous = tokens[index - 1];
    if (previous?.type === "PUNCT" && previous.value === ".") continue;
    if (previous?.type === "IDENT" && (previous.value === "def" || previous.value === "class")) {
      continue;
    }
    addFinding(CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION, `token ${token.value}`, [
      PERMISSION_HOST_UNSAFE,
    ]);
  }

  if (ast.hasBareOpen) {
    addFinding(CAPABILITY_CATEGORIES.FILESYSTEM_IO, "open", [
      PERMISSION_FILE_READ,
      PERMISSION_FILE_WRITE,
    ]);
  }

  const resolvedTargetCache = aliasMap.size > 0 ? new Map() : null;
  const resolveCachedTarget = (target) => {
    if (resolvedTargetCache === null) return target;
    let canonical = resolvedTargetCache.get(target);
    if (canonical === undefined) {
      canonical = resolveCanonicalTarget(target, aliasMap);
      resolvedTargetCache.set(target, canonical);
    }
    return canonical;
  };

  const inspectedArgIndependentCallSymbols = new Set();
  for (const call of ast.calls) {
    const canonical = resolveCachedTarget(call.target);
    if (inspectedArgIndependentCallSymbols.has(canonical)) continue;
    if (!inspectSymbol(canonical, call.args)) {
      inspectedArgIndependentCallSymbols.add(canonical);
    }
  }

  const inspectedNullArgSymbols = new Set();
  for (const attr of ast.attributes) {
    const canonical = resolveCachedTarget(attr.target);
    if (inspectedNullArgSymbols.has(canonical)) continue;
    inspectedNullArgSymbols.add(canonical);
    inspectSymbol(canonical, null);
  }

  return { fileName: entryName, findings };
}

const DEFAULT_VENDOR_DIR = PYTHON_AST_QUOTAS.defaultVendorDir;

function normalizeVendorDirPath(rawVendorDir) {
  if (typeof rawVendorDir !== "string") return DEFAULT_VENDOR_DIR;
  const trimmed = rawVendorDir.trim().replace(/\\/g, "/");
  if (!trimmed || trimmed.startsWith("/") || trimmed.includes(":")) {
    return DEFAULT_VENDOR_DIR;
  }
  const segments = trimmed.split("/").filter((seg) => seg.length > 0 && seg !== ".");
  if (segments.length === 0 || segments.some((seg) => seg === "..")) {
    return DEFAULT_VENDOR_DIR;
  }
  return segments.join("/");
}

function resolveVendorPrefix(archive, explicitVendorDir) {
  const manifestEntry =
    archive.getEntry("plugin.json") ??
    archive.entries.find((entry) => /^[^/]+\/plugin\.json$/.test(entry.name));
  const descriptorPrefix =
    manifestEntry && manifestEntry.name.includes("/")
      ? manifestEntry.name.slice(0, manifestEntry.name.lastIndexOf("/") + 1)
      : "";

  let rawVendorDir = explicitVendorDir;
  if (rawVendorDir === undefined && manifestEntry) {
    try {
      const manifestBytes = archive.readEntryBytes(manifestEntry, {
        maxBytes: MAX_PYTHON_MANIFEST_BYTES,
      });
      const parsed = parseStrictJsonBytes(manifestBytes);
      if (
        parsed.ok &&
        parsed.value &&
        typeof parsed.value === "object" &&
        !Array.isArray(parsed.value) &&
        parsed.value.python &&
        typeof parsed.value.python === "object" &&
        !Array.isArray(parsed.value.python) &&
        typeof parsed.value.python.vendorDir === "string"
      ) {
        rawVendorDir = parsed.value.python.vendorDir;
      }
    } catch {
      // Fall back to default vendor directory if manifest cannot be parsed.
    }
  }

  const normalizedVendorDir = normalizeVendorDirPath(rawVendorDir);
  return `${descriptorPrefix}${normalizedVendorDir}/`;
}

function matchNativeExtensionSuffix(entryName) {
  const lower = entryName.toLowerCase();
  for (const suffix of NATIVE_EXTENSION_SUFFIXES) {
    if (lower.endsWith(suffix)) {
      return suffix;
    }
  }
  if (VERSIONED_SO_PATTERN.test(lower)) {
    return ".so";
  }
  return null;
}

function isPythonSourceEntry(entryName) {
  const lower = entryName.toLowerCase();
  return PYTHON_SOURCE_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

/**
 * Scans every .py and .pyw entry (including vendored sources) inside a Python plugin ZIP archive
 * using static AST analysis, and flags native extension binaries (.so/.pyd/.dll/.dylib) as
 * native_or_unsafe. Enforces separate archive quotas for first-party and vendored sources without
 * executing any submitted code.
 *
 * @param {string | Buffer | Uint8Array | import("../zip/archive-reader.mjs").ParsedArchiveContext} zipPathOrBytes
 * @param {Array<string | { id: string }>} [declaredPermissions]
 * @param {{ vendorDir?: string | null, archiveContext?: import("../zip/archive-reader.mjs").ParsedArchiveContext }} [options]
 */
export function scanPythonZip(zipPathOrBytes, declaredPermissions = [], options = {}) {
  const archive = resolveParsedArchiveContext(options?.archiveContext ?? zipPathOrBytes, {
    maxBytes: MAX_ARTIFACT_SIZE,
    maxEntries: MAX_JAR_ENTRIES,
  });
  const { entries } = archive;
  const vendorPrefix = resolveVendorPrefix(archive, options?.vendorDir);
  const permissionSet = normalizeDeclaredPermissions(declaredPermissions);

  let firstPartyBytes = 0;
  let firstPartyFileCount = 0;
  let vendoredBytes = 0;
  let vendoredFileCount = 0;
  const nativeExtensionFiles = [];
  const allFindings = [];
  const decoder = new TextDecoder("utf-8", { fatal: true });

  for (const entry of entries) {
    if (entry.name.endsWith("/")) continue;

    const nativeSuffix = matchNativeExtensionSuffix(entry.name);
    if (nativeSuffix !== null) {
      nativeExtensionFiles.push(entry.name);
      allFindings.push({
        category: CAPABILITY_CATEGORIES.NATIVE_OR_UNSAFE,
        className: entry.name,
        symbol: `native extension (${nativeSuffix})`,
        declaredPermissionMatched: permissionSet.has(PERMISSION_HOST_UNSAFE),
      });
      continue;
    }

    if (!isPythonSourceEntry(entry.name)) continue;

    const isVendored = entry.name.startsWith(vendorPrefix);
    if (entry.uncompressedSize > MAX_PYTHON_FILE_BYTES) {
      throw new Error(
        `Python source entry "${entry.name}" exceeds ${MAX_PYTHON_FILE_BYTES} bytes.`,
      );
    }

    if (isVendored) {
      vendoredFileCount += 1;
      if (vendoredFileCount > MAX_VENDORED_PYTHON_FILES) {
        throw new Error(
          `Vendored Python directory contains more than ${MAX_VENDORED_PYTHON_FILES} Python source files.`,
        );
      }
      vendoredBytes += entry.uncompressedSize;
      if (vendoredBytes > MAX_TOTAL_VENDORED_PYTHON_BYTES) {
        throw new Error(
          `Total decompressed vendored Python source bytes exceed ${MAX_TOTAL_VENDORED_PYTHON_BYTES} bytes.`,
        );
      }
    } else {
      firstPartyFileCount += 1;
      if (firstPartyFileCount > MAX_PYTHON_FILES) {
        throw new Error(`Python archive contains more than ${MAX_PYTHON_FILES} .py files.`);
      }
      firstPartyBytes += entry.uncompressedSize;
      if (firstPartyBytes > MAX_TOTAL_PYTHON_BYTES) {
        throw new Error(
          `Total decompressed Python source bytes exceed ${MAX_TOTAL_PYTHON_BYTES} bytes.`,
        );
      }
    }

    const rawBytes = archive.readEntryBytes(entry, { maxBytes: MAX_PYTHON_FILE_BYTES });
    let source;
    try {
      source = decoder.decode(rawBytes);
    } catch {
      throw new Error(`Python source entry "${entry.name}" is not valid UTF-8.`);
    }
    const scanned = scanPythonSource(source, entry.name, permissionSet);
    allFindings.push(...scanned.findings);
  }

  nativeExtensionFiles.sort();
  const { findings, undeclaredCapabilities, riskLevel } = finalizeCapabilityFindings(allFindings);

  return {
    status: "python-ast",
    scannedClassCount: firstPartyFileCount + vendoredFileCount,
    ...(vendoredFileCount > 0 ? { vendoredFileCount } : {}),
    ...(nativeExtensionFiles.length > 0 ? { nativeExtensionFiles } : {}),
    riskLevel,
    undeclaredCapabilities,
    findings,
  };
}

/**
 * Asynchronously scans every .py and .pyw entry inside a Python plugin ZIP archive using async
 * DEFLATE inflation and cooperative setImmediate event-loop yielding, returning a report
 * identical to scanPythonZip.
 *
 * @param {string | Buffer | Uint8Array | import("../zip/archive-reader.mjs").ParsedArchiveContext} zipPathOrBytes
 * @param {Array<string | { id: string }>} [declaredPermissions]
 * @param {{ vendorDir?: string | null, archiveContext?: import("../zip/archive-reader.mjs").ParsedArchiveContext }} [options]
 */
export async function scanPythonZipAsync(zipPathOrBytes, declaredPermissions = [], options = {}) {
  const archive = resolveParsedArchiveContext(options?.archiveContext ?? zipPathOrBytes, {
    maxBytes: MAX_ARTIFACT_SIZE,
    maxEntries: MAX_JAR_ENTRIES,
  });
  const { entries } = archive;
  const vendorPrefix = resolveVendorPrefix(archive, options?.vendorDir);
  const permissionSet = normalizeDeclaredPermissions(declaredPermissions);

  let firstPartyBytes = 0;
  let firstPartyFileCount = 0;
  let vendoredBytes = 0;
  let vendoredFileCount = 0;
  let bytesSinceYield = 0;
  let entriesSinceYield = 0;
  const nativeExtensionFiles = [];
  const allFindings = [];
  const decoder = new TextDecoder("utf-8", { fatal: true });

  for (const entry of entries) {
    if (entry.name.endsWith("/")) continue;

    const nativeSuffix = matchNativeExtensionSuffix(entry.name);
    if (nativeSuffix !== null) {
      nativeExtensionFiles.push(entry.name);
      allFindings.push({
        category: CAPABILITY_CATEGORIES.NATIVE_OR_UNSAFE,
        className: entry.name,
        symbol: `native extension (${nativeSuffix})`,
        declaredPermissionMatched: permissionSet.has(PERMISSION_HOST_UNSAFE),
      });
      continue;
    }

    if (!isPythonSourceEntry(entry.name)) continue;

    const isVendored = entry.name.startsWith(vendorPrefix);
    if (entry.uncompressedSize > MAX_PYTHON_FILE_BYTES) {
      throw new Error(
        `Python source entry "${entry.name}" exceeds ${MAX_PYTHON_FILE_BYTES} bytes.`,
      );
    }

    if (isVendored) {
      vendoredFileCount += 1;
      if (vendoredFileCount > MAX_VENDORED_PYTHON_FILES) {
        throw new Error(
          `Vendored Python directory contains more than ${MAX_VENDORED_PYTHON_FILES} Python source files.`,
        );
      }
      vendoredBytes += entry.uncompressedSize;
      if (vendoredBytes > MAX_TOTAL_VENDORED_PYTHON_BYTES) {
        throw new Error(
          `Total decompressed vendored Python source bytes exceed ${MAX_TOTAL_VENDORED_PYTHON_BYTES} bytes.`,
        );
      }
    } else {
      firstPartyFileCount += 1;
      if (firstPartyFileCount > MAX_PYTHON_FILES) {
        throw new Error(`Python archive contains more than ${MAX_PYTHON_FILES} .py files.`);
      }
      firstPartyBytes += entry.uncompressedSize;
      if (firstPartyBytes > MAX_TOTAL_PYTHON_BYTES) {
        throw new Error(
          `Total decompressed Python source bytes exceed ${MAX_TOTAL_PYTHON_BYTES} bytes.`,
        );
      }
    }

    const rawBytes = await archive.readEntryBytesAsync(entry, { maxBytes: MAX_PYTHON_FILE_BYTES });
    let source;
    try {
      source = decoder.decode(rawBytes);
    } catch {
      throw new Error(`Python source entry "${entry.name}" is not valid UTF-8.`);
    }
    const scanned = scanPythonSource(source, entry.name, permissionSet);
    allFindings.push(...scanned.findings);

    bytesSinceYield += rawBytes.byteLength;
    entriesSinceYield += 1;
    if (
      bytesSinceYield >= ASYNC_SCAN_YIELD_BYTES ||
      entriesSinceYield >= ASYNC_SCAN_YIELD_ENTRIES
    ) {
      bytesSinceYield = 0;
      entriesSinceYield = 0;
      await new Promise((resolve) => setImmediate(resolve));
    }
  }

  nativeExtensionFiles.sort();
  const { findings, undeclaredCapabilities, riskLevel } = finalizeCapabilityFindings(allFindings);

  return {
    status: "python-ast",
    scannedClassCount: firstPartyFileCount + vendoredFileCount,
    ...(vendoredFileCount > 0 ? { vendoredFileCount } : {}),
    ...(nativeExtensionFiles.length > 0 ? { nativeExtensionFiles } : {}),
    riskLevel,
    undeclaredCapabilities,
    findings,
  };
}
