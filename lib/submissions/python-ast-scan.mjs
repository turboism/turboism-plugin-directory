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

const MAX_PYTHON_FILE_BYTES = 2 * 1024 * 1024;
const MAX_TOTAL_PYTHON_BYTES = 16 * 1024 * 1024;
const MAX_PYTHON_FILES = 512;
const MAX_VENDORED_PYTHON_FILES = 1024;
const MAX_TOTAL_VENDORED_PYTHON_BYTES = 32 * 1024 * 1024;
const MAX_AST_DEPTH = 128;

const NATIVE_EXTENSION_SUFFIXES = Object.freeze([
  ...publishContract.artifacts.python.nativeExtensionSuffixes,
]);
const VERSIONED_SO_PATTERN = /\.so\.\d+(?:\.\d+)*$/;

const PROCESS_MODULES = new Set([
  "subprocess",
  "pty",
  "_posixsubprocess",
  "asyncio.subprocess",
  "asyncio.create_subprocess_shell",
  "asyncio.create_subprocess_exec",
]);
const OS_LIKE_MODULES = new Set(["os", "posix", "nt"]);
const IO_LIKE_MODULES = new Set(["io", "_io"]);
const IO_OPEN_ATTRS = new Set(["open", "FileIO", "open_code"]);
const ASYNCIO_PROCESS_ATTRS = new Set(["create_subprocess_shell", "create_subprocess_exec"]);
const TEMPFILE_WRITE_ATTRS = new Set([
  "TemporaryFile",
  "NamedTemporaryFile",
  "SpooledTemporaryFile",
  "TemporaryDirectory",
  "mkstemp",
  "mkdtemp",
]);
const OS_PROCESS_ATTRS = new Set([
  "system",
  "popen",
  "fork",
  "forkpty",
  "spawnl",
  "spawnle",
  "spawnlp",
  "spawnlpe",
  "spawnv",
  "spawnve",
  "spawnvp",
  "spawnvpe",
  "posix_spawn",
  "posix_spawnp",
  "execl",
  "execle",
  "execlp",
  "execlpe",
  "execv",
  "execve",
  "execvp",
  "execvpe",
]);

const NETWORK_MODULES = new Set([
  "socket",
  "ssl",
  "http",
  "http.client",
  "http.server",
  "urllib.request",
  "urllib3",
  "requests",
  "httpx",
  "aiohttp",
  "ftplib",
  "smtplib",
  "poplib",
  "imaplib",
  "telnetlib",
  "xmlrpc",
  "xmlrpc.client",
  "xmlrpc.server",
  "websockets",
  "webbrowser",
]);

const NATIVE_UNSAFE_MODULES = new Set([
  "ctypes",
  "_ctypes",
  "cffi",
  "mmap",
  "fcntl",
  "winreg",
  "msvcrt",
]);

const DYNAMIC_MODULES = new Set([
  "importlib",
  "importlib.util",
  "runpy",
  "pickle",
  "marshal",
  "builtins",
  "operator.attrgetter",
  "sys.modules",
]);

const DYNAMIC_BUILTINS = new Set(["eval", "exec", "compile", "__import__"]);
const REFLECTION_BUILTINS = new Set(["getattr", "setattr", "delattr"]);

const OS_WRITE_ATTRS = new Set([
  "remove",
  "unlink",
  "rmdir",
  "removedirs",
  "mkdir",
  "makedirs",
  "rename",
  "renames",
  "replace",
  "chmod",
  "chown",
  "symlink",
  "link",
  "truncate",
  "open",
]);

const OS_READ_ATTRS = new Set(["listdir", "scandir", "walk"]);

const SHUTIL_WRITE_ATTRS = new Set([
  "rmtree",
  "copy",
  "copy2",
  "copyfile",
  "copytree",
  "move",
  "make_archive",
  "unpack_archive",
  "chown",
]);

const PATHLIB_WRITE_METHODS = new Set([
  "write_text",
  "write_bytes",
  "unlink",
  "rmdir",
  "mkdir",
  "rename",
  "replace",
  "touch",
  "chmod",
  "symlink_to",
  "hardlink_to",
]);

const PATHLIB_READ_METHODS = new Set([
  "read_text",
  "read_bytes",
  "open",
  "iterdir",
  "glob",
  "rglob",
]);

const STRING_PREFIX_CHARS = new Set(["r", "R", "u", "U", "b", "B", "f", "F"]);

function isIdentStart(ch) {
  return (ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || ch === "_";
}

function isIdentPart(ch) {
  return isIdentStart(ch) || (ch >= "0" && ch <= "9");
}

// Extracts executable expression segments from an f-string body. Nested replacement
// fields and quoted strings stay balanced so hidden calls cannot be skipped as literals.
function extractFStringExpressions(text) {
  const expressions = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "{") {
      if (text[i + 1] === "{") {
        i += 2;
        continue;
      }
      const start = i + 1;
      let j = start;
      let depth = 1;
      let quote = null;
      let triple = false;
      let escaped = false;
      while (j < text.length && depth > 0) {
        const current = text[j];
        if (quote !== null) {
          if (escaped) {
            escaped = false;
            j += 1;
            continue;
          }
          if (current === "\\") {
            escaped = true;
            j += 1;
            continue;
          }
          if (triple) {
            if (current === quote && text[j + 1] === quote && text[j + 2] === quote) {
              j += 3;
              quote = null;
              triple = false;
              continue;
            }
          } else if (current === quote) {
            quote = null;
            j += 1;
            continue;
          }
          j += 1;
          continue;
        }
        if (current === "'" || current === '"') {
          quote = current;
          triple = text[j + 1] === current && text[j + 2] === current;
          j += triple ? 3 : 1;
          continue;
        }
        if (current === "{") depth += 1;
        else if (current === "}") {
          depth -= 1;
          if (depth === 0) break;
        }
        j += 1;
      }
      if (depth === 0) {
        expressions.push(text.slice(start, j));
        i = j + 1;
      } else {
        expressions.push(text.slice(start));
        break;
      }
      continue;
    }
    if (ch === "}" && text[i + 1] === "}") {
      i += 2;
      continue;
    }
    i += 1;
  }
  return expressions;
}

/**
 * Deterministic Python tokenizer that accurately skips comments and string literals
 * while preserving line boundaries, identifiers, dots, parentheses, commas, and string values.
 * @param {string} source
 * @returns {Array<{ type: string, value: string }>}
 */
function tokenizePython(source) {
  const tokens = [];
  const len = source.length;
  let i = 0;
  let parenDepth = 0;

  while (i < len) {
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

    // Newline (only significant outside (), [], {})
    if (ch === "\n") {
      if (parenDepth === 0) {
        if (tokens.length > 0 && tokens[tokens.length - 1].type !== "NEWLINE") {
          tokens.push({ type: "NEWLINE", value: "\n" });
        }
      }
      i += 1;
      continue;
    }

    // Comment
    if (ch === "#") {
      while (i < len && source[i] !== "\n") {
        i += 1;
      }
      continue;
    }

    // String literal (with optional 1-2 char prefix like r, f, b, u, rb, fr)
    let strPrefixLen = 0;
    if (STRING_PREFIX_CHARS.has(ch) && (source[i + 1] === "'" || source[i + 1] === '"')) {
      strPrefixLen = 1;
    } else if (
      STRING_PREFIX_CHARS.has(ch) &&
      STRING_PREFIX_CHARS.has(source[i + 1]) &&
      (source[i + 2] === "'" || source[i + 2] === '"')
    ) {
      strPrefixLen = 2;
    }

    if (ch === "'" || ch === '"' || strPrefixLen > 0) {
      const quoteStart = i + strPrefixLen;
      const prefix = source.slice(i, quoteStart).toLowerCase();
      const isFString = prefix.includes("f");
      const quote = source[quoteStart];
      const triple = source[quoteStart + 1] === quote && source[quoteStart + 2] === quote;
      const delimLen = triple ? 3 : 1;
      const delim = triple ? (quote === '"' ? '"""' : "'''") : quote;
      const bodyStart = quoteStart + delimLen;
      let j = bodyStart;
      let bodyEnd = len;
      let chunkStart = bodyStart;
      let contentParts = null;
      let nextDelim = source.indexOf(delim, j);
      let nextSlash = source.indexOf("\\", j);
      let nextNewline = triple ? -1 : source.indexOf("\n", j);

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
      if (isFString) {
        const rawContent = source.slice(bodyStart, bodyEnd);
        for (const expression of extractFStringExpressions(rawContent)) {
          if (expression.trim().length > 0) {
            const subTokens = tokenizePython(expression);
            for (let k = 0; k < subTokens.length; k += 1) {
              tokens.push(subTokens[k]);
            }
          }
        }
      }
      i = j;
      continue;
    }

    // Identifiers and keywords
    if (isIdentStart(ch)) {
      let j = i + 1;
      while (j < len && isIdentPart(source[j])) {
        j += 1;
      }
      tokens.push({ type: "IDENT", value: source.slice(i, j) });
      i = j;
      continue;
    }

    // Numbers
    if (ch >= "0" && ch <= "9") {
      let j = i + 1;
      while (j < len && (isIdentPart(source[j]) || source[j] === ".")) {
        j += 1;
      }
      tokens.push({ type: "NUMBER", value: source.slice(i, j) });
      i = j;
      continue;
    }

    // Grouping delimiters
    if (ch === "(" || ch === "[" || ch === "{") {
      parenDepth += 1;
      tokens.push({ type: "PUNCT", value: ch });
      i += 1;
      continue;
    }
    if (ch === ")" || ch === "]" || ch === "}") {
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
 *
 * @param {Array<{ type: string, value: string }>} tokens
 */
function parsePythonAst(tokens) {
  const imports = [];
  const calls = [];
  const attributes = [];
  let pos = 0;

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
    // Skip relative leading dots
    while (peek()?.type === "PUNCT" && peek()?.value === ".") {
      consume();
    }
    const modName = readDottedName() ?? "";
    if (!(peek()?.type === "IDENT" && peek()?.value === "import")) {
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
    let currentString = null;
    let currentIdent = null;
    let argHasCallOrSubscript = false;
    let argHasOtherTokens = false;

    const flushArg = () => {
      if (
        currentKeyword !== null ||
        currentString !== null ||
        currentIdent !== null ||
        argHasOtherTokens
      ) {
        args.push({
          keyword: currentKeyword,
          stringValue: !argHasOtherTokens && currentIdent === null ? currentString : null,
          identValue: !argHasOtherTokens && currentString === null ? currentIdent : null,
          hasCallOrSubscript: argHasCallOrSubscript,
        });
      }
      currentKeyword = null;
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
        currentIdent === null
      ) {
        currentString = consume().value;
        continue;
      }
      if (tok.type === "IDENT") {
        const expr = parseExprChain(depth + 1);
        if (expr?.hasCall || expr?.hasSubscript) {
          argHasCallOrSubscript = true;
        }
        if (
          !argHasOtherTokens &&
          currentString === null &&
          currentIdent === null &&
          expr &&
          !expr.hasCall &&
          !expr.hasSubscript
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
        consume();
        parseNestedGroup(tok.value, depth + 1);
        continue;
      }
      argHasOtherTokens = true;
      currentIdent = null;
      consume();
    }
    return args;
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
      if (tok.type === "STRING" && !hasOtherTokens && singleString === null) {
        singleString = consume().value;
        continue;
      }
      hasOtherTokens = true;
      if (tok.type === "IDENT") {
        parseExprChain(depth + 1);
        continue;
      }
      if (tok.type === "PUNCT" && (tok.value === "(" || tok.value === "[" || tok.value === "{")) {
        consume();
        parseNestedGroup(tok.value, depth + 1);
        continue;
      }
      consume();
    }
    return hasOtherTokens ? null : singleString;
  }

  function parseNestedGroup(openChar, depth) {
    if (depth > MAX_AST_DEPTH) {
      throw new Error("Python AST nesting depth exceeded.");
    }
    const closeChar = openChar === "(" ? ")" : openChar === "[" ? "]" : "}";
    while (pos < tokens.length) {
      const tok = peek();
      if (!tok) break;
      if (tok.type === "PUNCT" && tok.value === closeChar) {
        consume();
        return;
      }
      if (tok.type === "IDENT") {
        parseExprChain(depth + 1);
        continue;
      }
      if (tok.type === "PUNCT" && (tok.value === "(" || tok.value === "[" || tok.value === "{")) {
        consume();
        parseNestedGroup(tok.value, depth + 1);
        continue;
      }
      consume();
    }
  }

  function parseExprChain(depth) {
    if (depth > MAX_AST_DEPTH) {
      throw new Error("Python AST nesting depth exceeded.");
    }
    const base = readDottedName();
    if (!base) return null;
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
        // Support chained method calls like Path("x").write_text("y")
        if (peek()?.type === "PUNCT" && peek()?.value === "." && peek(1)?.type === "IDENT") {
          consume(); // '.'
          const method = readDottedName();
          if (method) {
            chain = `${chain}().${method}`;
            continue;
          }
        }
        return { chain, hasCall, hasSubscript };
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

  while (pos < tokens.length) {
    const tok = peek();
    if (!tok) break;
    if (tok.type === "NEWLINE") {
      consume();
      continue;
    }
    if (tok.type === "IDENT") {
      if (tok.value === "import") {
        parseImportStmt();
        continue;
      }
      if (tok.value === "from") {
        parseImportFromStmt();
        continue;
      }
      if (tok.value === "def" || tok.value === "class") {
        consume();
        if (peek()?.type === "IDENT") consume();
        continue;
      }
      parseExprChain(0);
      continue;
    }
    if (tok.type === "PUNCT" && (tok.value === "(" || tok.value === "[" || tok.value === "{")) {
      consume();
      parseNestedGroup(tok.value, 0);
      continue;
    }
    consume();
  }

  return { imports, calls, attributes };
}

function classifyModuleName(moduleName) {
  if (!moduleName) return null;
  // Strip any call/subscript suffix before splitting module prefixes
  const cleanName = moduleName.split(/[([]/, 1)[0];
  if (!cleanName) return null;
  const parts = cleanName.split(".");
  for (let len = parts.length; len >= 1; len -= 1) {
    const prefix = parts.slice(0, len).join(".");
    if (PROCESS_MODULES.has(prefix)) {
      return {
        category: CAPABILITY_CATEGORIES.PROCESS_EXECUTION,
        permissions: [PERMISSION_PROCESS_RUN],
      };
    }
    if (NATIVE_UNSAFE_MODULES.has(prefix)) {
      return {
        category: CAPABILITY_CATEGORIES.NATIVE_OR_UNSAFE,
        permissions: [PERMISSION_HOST_UNSAFE],
      };
    }
    if (DYNAMIC_MODULES.has(prefix)) {
      return {
        category: CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION,
        permissions: [PERMISSION_HOST_UNSAFE],
      };
    }
    if (NETWORK_MODULES.has(prefix)) {
      return {
        category: CAPABILITY_CATEGORIES.NETWORK_IO,
        permissions: [PERMISSION_NETWORK_FETCH],
      };
    }
  }
  return null;
}

function isSensitiveWildcardModule(mod) {
  if (!mod) return false;
  if (classifyModuleName(mod) !== null) return true;
  return (
    OS_LIKE_MODULES.has(mod) ||
    IO_LIKE_MODULES.has(mod) ||
    mod === "shutil" ||
    mod === "tempfile" ||
    mod === "asyncio" ||
    mod === "sys" ||
    mod === "operator"
  );
}

function resolveOpenPermissions(args) {
  let mode = null;
  for (const arg of args) {
    if (arg.keyword === "mode" && typeof arg.stringValue === "string") {
      mode = arg.stringValue;
      break;
    }
  }
  if (
    mode === null &&
    args.length >= 2 &&
    args[1].keyword === null &&
    typeof args[1].stringValue === "string"
  ) {
    mode = args[1].stringValue;
  }
  if (mode === null) {
    // open(path) defaults to read mode in Python unless a dynamic mode expression was passed
    if (args.length >= 2) {
      return [PERMISSION_FILE_READ, PERMISSION_FILE_WRITE];
    }
    return [PERMISSION_FILE_READ];
  }
  if (/[wax+]/.test(mode)) {
    return [PERMISSION_FILE_WRITE];
  }
  return [PERMISSION_FILE_READ];
}

function resolveCanonicalTarget(target, aliasMap) {
  // Handle chained calls like Path().write_text -> pathlib.Path().write_text
  const chainSplit = target.indexOf("().");
  if (chainSplit !== -1) {
    const head = target.slice(0, chainSplit);
    const tail = target.slice(chainSplit);
    return `${resolveCanonicalTarget(head, aliasMap)}${tail}`;
  }
  // Handle subscript chains like modules["os"].system -> sys.modules["os"].system
  const bracketSplit = target.indexOf("[");
  if (bracketSplit !== -1) {
    const head = target.slice(0, bracketSplit);
    const tail = target.slice(bracketSplit);
    return `${resolveCanonicalTarget(head, aliasMap)}${tail}`;
  }
  const parts = target.split(".");
  if (aliasMap.has(parts[0])) {
    const mapped = aliasMap.get(parts[0]);
    return parts.length === 1 ? mapped : `${mapped}.${parts.slice(1).join(".")}`;
  }
  return target;
}

/**
 * Analyzes a single Python source string using the deterministic AST analyzer.
 * @param {string} source
 * @param {string} [entryName]
 * @param {Array<string | { id: string }>} [declaredPermissions]
 */
export function scanPythonSource(source, entryName = "<python>", declaredPermissions = []) {
  const declared = normalizeDeclaredPermissions(declaredPermissions);
  const tokens = tokenizePython(source);
  const ast = parsePythonAst(tokens);

  const aliasMap = new Map();
  const wildcardImports = new Set();
  const findings = [];
  const seen = new Set();

  const addFinding = (category, symbol, requiredPermissions) => {
    const key = `${category}|${entryName}|${symbol}`;
    if (seen.has(key)) return;
    seen.add(key);
    const declaredPermissionMatched =
      requiredPermissions.length > 0 && requiredPermissions.every((perm) => declared.has(perm));
    findings.push({
      category,
      className: entryName,
      symbol,
      declaredPermissionMatched,
    });
  };

  for (const imp of ast.imports) {
    if (imp.type === "Import") {
      for (const item of imp.names) {
        const localName = item.asname ?? item.name.split(".")[0];
        aliasMap.set(localName, item.asname ? item.name : item.name.split(".")[0]);
        const match = classifyModuleName(item.name);
        if (match) {
          addFinding(match.category, `import ${item.name}`, match.permissions);
        }
      }
    } else if (imp.type === "ImportFrom") {
      const mod = imp.module;
      const modMatch = classifyModuleName(mod);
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
        const fullMatch = classifyModuleName(fullName);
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

  const isSuspiciousReflectionCall = (args) => {
    if (!Array.isArray(args) || args.length < 2) return true;
    const targetArg = args[0];
    const attrArg = args[1];
    if (targetArg.hasCallOrSubscript) return true;
    if (typeof targetArg.identValue === "string") {
      const targetRoot = targetArg.identValue.split(".")[0];
      if (
        targetRoot === "__builtins__" ||
        targetRoot === "builtins" ||
        aliasMap.has(targetRoot) ||
        OS_LIKE_MODULES.has(targetRoot) ||
        IO_LIKE_MODULES.has(targetRoot) ||
        classifyModuleName(targetArg.identValue) !== null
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
      DYNAMIC_BUILTINS.has(attrArg.stringValue) ||
      OS_PROCESS_ATTRS.has(attrArg.stringValue)
    ) {
      return true;
    }
    return false;
  };

  const inspectSymbol = (canonical, args) => {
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
          const modMatch = classifyModuleName(modName);
          if (modMatch) {
            addFinding(modMatch.category, `sys.modules["${modName}"]`, modMatch.permissions);
          }
        }
      }
      return;
    }

    // Builtin calls
    if (DYNAMIC_BUILTINS.has(canonical)) {
      addFinding(CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION, canonical, [
        PERMISSION_HOST_UNSAFE,
      ]);
      return;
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
      return;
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
      return;
    }

    // Chained pathlib.Path(...).method()
    const chainIdx = canonical.indexOf("().");
    if (chainIdx !== -1) {
      const receiver = canonical.slice(0, chainIdx);
      const method = canonical.slice(chainIdx + 3).split(".")[0];
      if (receiver === "pathlib.Path" || receiver === "Path") {
        if (PATHLIB_WRITE_METHODS.has(method)) {
          addFinding(CAPABILITY_CATEGORIES.FILESYSTEM_IO, `pathlib.Path.${method}`, [
            PERMISSION_FILE_WRITE,
          ]);
          return;
        }
        if (PATHLIB_READ_METHODS.has(method)) {
          addFinding(CAPABILITY_CATEGORIES.FILESYSTEM_IO, `pathlib.Path.${method}`, [
            PERMISSION_FILE_READ,
          ]);
          return;
        }
      }
    }

    // Bare symbol calls resolved through wildcard imports (e.g. from os import *; system(...))
    const dotIdx = canonical.indexOf(".");
    if (dotIdx === -1 && wildcardImports.size > 0) {
      for (const wildcardMod of wildcardImports) {
        if (OS_LIKE_MODULES.has(wildcardMod)) {
          if (OS_PROCESS_ATTRS.has(canonical)) {
            addFinding(CAPABILITY_CATEGORIES.PROCESS_EXECUTION, `${wildcardMod}.${canonical}`, [
              PERMISSION_PROCESS_RUN,
            ]);
            return;
          }
          if (OS_WRITE_ATTRS.has(canonical)) {
            addFinding(CAPABILITY_CATEGORIES.FILESYSTEM_IO, `${wildcardMod}.${canonical}`, [
              PERMISSION_FILE_WRITE,
            ]);
            return;
          }
          if (OS_READ_ATTRS.has(canonical)) {
            addFinding(CAPABILITY_CATEGORIES.FILESYSTEM_IO, `${wildcardMod}.${canonical}`, [
              PERMISSION_FILE_READ,
            ]);
            return;
          }
        }
        if (wildcardMod === "shutil" && SHUTIL_WRITE_ATTRS.has(canonical)) {
          addFinding(CAPABILITY_CATEGORIES.FILESYSTEM_IO, `shutil.${canonical}`, [
            PERMISSION_FILE_WRITE,
          ]);
          return;
        }
        if (IO_LIKE_MODULES.has(wildcardMod) && IO_OPEN_ATTRS.has(canonical)) {
          const perms = args
            ? resolveOpenPermissions(args)
            : [PERMISSION_FILE_READ, PERMISSION_FILE_WRITE];
          addFinding(CAPABILITY_CATEGORIES.FILESYSTEM_IO, `${wildcardMod}.${canonical}`, perms);
          return;
        }
        if (wildcardMod === "tempfile" && TEMPFILE_WRITE_ATTRS.has(canonical)) {
          addFinding(CAPABILITY_CATEGORIES.FILESYSTEM_IO, `tempfile.${canonical}`, [
            PERMISSION_FILE_WRITE,
          ]);
          return;
        }
        if (wildcardMod === "asyncio" && ASYNCIO_PROCESS_ATTRS.has(canonical)) {
          addFinding(CAPABILITY_CATEGORIES.PROCESS_EXECUTION, `asyncio.${canonical}`, [
            PERMISSION_PROCESS_RUN,
          ]);
          return;
        }
        if (wildcardMod === "operator" && canonical === "attrgetter") {
          addFinding(CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION, "operator.attrgetter", [
            PERMISSION_HOST_UNSAFE,
          ]);
          return;
        }
        if (wildcardMod === "sys" && canonical === "modules") {
          addFinding(CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION, "sys.modules", [
            PERMISSION_HOST_UNSAFE,
          ]);
          return;
        }
      }
    }

    // Module-qualified symbols
    if (dotIdx !== -1) {
      const mod = canonical.slice(0, dotIdx);
      const attr = canonical.slice(dotIdx + 1).split(/[.([]/, 1)[0];
      if (OS_LIKE_MODULES.has(mod)) {
        if (OS_PROCESS_ATTRS.has(attr)) {
          addFinding(CAPABILITY_CATEGORIES.PROCESS_EXECUTION, `${mod}.${attr}`, [
            PERMISSION_PROCESS_RUN,
          ]);
          return;
        }
        if (OS_WRITE_ATTRS.has(attr)) {
          addFinding(CAPABILITY_CATEGORIES.FILESYSTEM_IO, `${mod}.${attr}`, [
            PERMISSION_FILE_WRITE,
          ]);
          return;
        }
        if (OS_READ_ATTRS.has(attr)) {
          addFinding(CAPABILITY_CATEGORIES.FILESYSTEM_IO, `${mod}.${attr}`, [PERMISSION_FILE_READ]);
          return;
        }
      }
      if (IO_LIKE_MODULES.has(mod) && IO_OPEN_ATTRS.has(attr)) {
        const perms = args
          ? resolveOpenPermissions(args)
          : [PERMISSION_FILE_READ, PERMISSION_FILE_WRITE];
        addFinding(CAPABILITY_CATEGORIES.FILESYSTEM_IO, `${mod}.${attr}`, perms);
        return;
      }
      if (mod === "shutil" && SHUTIL_WRITE_ATTRS.has(attr)) {
        addFinding(CAPABILITY_CATEGORIES.FILESYSTEM_IO, `shutil.${attr}`, [PERMISSION_FILE_WRITE]);
        return;
      }
      if (mod === "tempfile") {
        addFinding(CAPABILITY_CATEGORIES.FILESYSTEM_IO, `tempfile.${attr}`, [
          PERMISSION_FILE_WRITE,
        ]);
        return;
      }
      if (mod === "builtins" && DYNAMIC_BUILTINS.has(attr)) {
        addFinding(CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION, `builtins.${attr}`, [
          PERMISSION_HOST_UNSAFE,
        ]);
        return;
      }
      const modMatch = classifyModuleName(canonical);
      if (modMatch) {
        addFinding(modMatch.category, canonical, modMatch.permissions);
        return;
      }
    }

    // Direct call on a Path method when bound to a variable (e.g. p.write_text(...))
    if (dotIdx !== -1 && args !== null) {
      const lastDot = canonical.lastIndexOf(".");
      const methodName = canonical.slice(lastDot + 1);
      if (PATHLIB_WRITE_METHODS.has(methodName)) {
        addFinding(CAPABILITY_CATEGORIES.FILESYSTEM_IO, `*.${methodName}`, [PERMISSION_FILE_WRITE]);
      } else if (methodName === "read_text" || methodName === "read_bytes") {
        addFinding(CAPABILITY_CATEGORIES.FILESYSTEM_IO, `*.${methodName}`, [PERMISSION_FILE_READ]);
      }
    }
  };

  const dynamicIdentifierTokens = new Set([...DYNAMIC_BUILTINS, "__builtins__"]);
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token.type !== "IDENT" || !dynamicIdentifierTokens.has(token.value)) continue;
    const previous = tokens[index - 1];
    if (previous?.type === "PUNCT" && previous.value === ".") continue;
    if (previous?.type === "IDENT" && (previous.value === "def" || previous.value === "class")) {
      continue;
    }
    addFinding(CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION, `token ${token.value}`, [
      PERMISSION_HOST_UNSAFE,
    ]);
  }

  for (const call of ast.calls) {
    const canonical = resolveCanonicalTarget(call.target, aliasMap);
    inspectSymbol(canonical, call.args);
  }

  for (const attr of ast.attributes) {
    const canonical = resolveCanonicalTarget(attr.target, aliasMap);
    inspectSymbol(canonical, null);
  }

  return { fileName: entryName, findings };
}

const DEFAULT_VENDOR_DIR = "vendor";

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
  return lower.endsWith(".py") || lower.endsWith(".pyw");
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
    const scanned = scanPythonSource(source, entry.name, declaredPermissions);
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
