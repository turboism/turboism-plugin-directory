// Pure JavaScript JVM .class constant-pool and method-flag static scanner for plugin JARs.
// Detects sensitive runtime capabilities and compares them against declared plugin.json permissions.
import { MAX_ARTIFACT_SIZE, MAX_JAR_ENTRIES } from "../catalog-v2/catalog.mjs";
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
  RISK_LEVELS,
  finalizeCapabilityFindings,
  normalizeDeclaredPermissions,
} from "./capability-scoring.mjs";

export { CAPABILITY_CATEGORIES, RISK_LEVELS };

const CLASS_MAGIC = 0xcafebabe;
const ACC_NATIVE = 0x0100;
const MIN_CLASS_BYTES = 10;
const MAX_CLASS_BYTES = 4 * 1024 * 1024;
const MAX_TOTAL_CLASS_BYTES = 32 * 1024 * 1024;
const ASYNC_SCAN_YIELD_BYTES = 256 * 1024;
const ASYNC_SCAN_YIELD_ENTRIES = 8;

const CP_TAG_UTF8 = 1;
const CP_TAG_INTEGER = 3;
const CP_TAG_FLOAT = 4;
const CP_TAG_LONG = 5;
const CP_TAG_DOUBLE = 6;
const CP_TAG_CLASS = 7;
const CP_TAG_STRING = 8;
const CP_TAG_FIELDREF = 9;
const CP_TAG_METHODREF = 10;
const CP_TAG_INTERFACE_METHODREF = 11;
const CP_TAG_NAME_AND_TYPE = 12;
const CP_TAG_METHOD_HANDLE = 15;
const CP_TAG_METHOD_TYPE = 16;
const CP_TAG_DYNAMIC = 17;
const CP_TAG_INVOKE_DYNAMIC = 18;
const CP_TAG_MODULE = 19;
const CP_TAG_PACKAGE = 20;

const FIXED_CP_TAG_SIZES = Object.freeze({
  [CP_TAG_INTEGER]: 4,
  [CP_TAG_FLOAT]: 4,
  [CP_TAG_CLASS]: 2,
  [CP_TAG_STRING]: 2,
  [CP_TAG_FIELDREF]: 4,
  [CP_TAG_METHODREF]: 4,
  [CP_TAG_INTERFACE_METHODREF]: 4,
  [CP_TAG_NAME_AND_TYPE]: 4,
  [CP_TAG_METHOD_HANDLE]: 3,
  [CP_TAG_METHOD_TYPE]: 2,
  [CP_TAG_DYNAMIC]: 4,
  [CP_TAG_INVOKE_DYNAMIC]: 4,
  [CP_TAG_MODULE]: 2,
  [CP_TAG_PACKAGE]: 2,
});

const FILES_WRITE_METHODS = new Set([
  "write",
  "writeString",
  "delete",
  "deleteIfExists",
  "move",
  "copy",
  "createDirectory",
  "createDirectories",
  "createFile",
  "createTempFile",
  "createTempDirectory",
  "newOutputStream",
  "newBufferedWriter",
  "setAttribute",
  "setPosixFilePermissions",
  "setLastModifiedTime",
  "setOwner",
  "createLink",
  "createSymbolicLink",
]);

const FILE_SYSTEM_PROVIDER_WRITE_METHODS = new Set([
  "newOutputStream",
  "newFileChannel",
  "newAsynchronousFileChannel",
  "newByteChannel",
  "createDirectory",
  "createSymbolicLink",
  "createLink",
  "delete",
  "deleteIfExists",
  "copy",
  "move",
  "setAttribute",
]);

const FILE_CHANNEL_WRITE_METHODS = new Set([
  "write",
  "truncate",
  "force",
  "transferFrom",
  "lock",
  "tryLock",
]);

const FILE_READ_METHODS = new Set(["list", "listFiles", "listRoots"]);
const FILE_WRITE_METHODS = new Set([
  "delete",
  "deleteOnExit",
  "renameTo",
  "mkdir",
  "mkdirs",
  "createNewFile",
  "createTempFile",
  "setWritable",
  "setExecutable",
  "setReadable",
  "setReadOnly",
  "setLastModified",
]);
const FILE_SENSITIVE_METHODS = new Set([...FILE_READ_METHODS, ...FILE_WRITE_METHODS]);

const CONSTRUCTOR_METHODS = new Set(["<init>"]);
const SCANNER_FILE_DESCRIPTORS = Object.freeze(["(Ljava/io/File;", "(Ljava/nio/file/Path;"]);
const PRINT_FILE_DESCRIPTORS = Object.freeze(["(Ljava/io/File;", "(Ljava/lang/String;"]);
const IMAGEIO_URL_READ_METHODS = new Set(["read"]);
const IMAGEIO_URL_DESCRIPTORS = Object.freeze(["(Ljava/net/URL;"]);
const IMAGEIO_FILE_READ_METHODS = new Set(["read", "createImageInputStream"]);
const IMAGEIO_FILE_READ_DESCRIPTORS = Object.freeze(["(Ljava/io/File;"]);
const IMAGEIO_FILE_WRITE_METHODS = new Set(["write", "createImageOutputStream"]);
const IMAGEIO_FILE_WRITE_DESCRIPTORS = Object.freeze([
  "(Ljava/awt/image/RenderedImage;Ljava/lang/String;Ljava/io/File;)",
  "(Ljava/io/File;",
]);
const FILE_SYSTEMS_METHODS = new Set(["newFileSystem", "getFileSystem"]);
const JEDITORPANE_URL_METHODS = new Set(["<init>", "setPage"]);
const JEDITORPANE_URL_DESCRIPTORS = Object.freeze(["(Ljava/lang/String;)", "(Ljava/net/URL;)"]);
const XML_PARSE_METHODS = new Set(["parse"]);
const XML_PARSE_NETWORK_DESCRIPTORS = Object.freeze([
  "(Ljava/lang/String;",
  "(Lorg/xml/sax/InputSource;",
]);
const XML_PARSE_FILE_DESCRIPTORS = Object.freeze(["(Ljava/io/File;"]);
const STREAM_SYSTEM_ID_METHODS = new Set(["<init>", "setSystemId"]);
const STREAM_FILE_DESCRIPTORS = Object.freeze(["(Ljava/io/File;", "(Ljava/lang/String;"]);

const DESKTOP_PROCESS_METHODS = new Set(["open", "edit", "print", "browseFileDirectory"]);
const DESKTOP_NETWORK_METHODS = new Set(["browse", "mail"]);
const DESKTOP_FILE_WRITE_METHODS = new Set(["moveToTrash"]);

const SYSTEM_NATIVE_LOAD_METHODS = new Set(["load", "loadLibrary"]);
const RUNTIME_PROCESS_METHODS = new Set(["exec"]);
const URL_NETWORK_METHODS = new Set(["openConnection", "openStream", "getContent"]);
const CLASS_REFLECTION_METHODS = new Set(["forName"]);

export const CAPABILITY_RULES = Object.freeze([
  {
    category: CAPABILITY_CATEGORIES.PROCESS_EXECUTION,
    matchType: "exact",
    owner: "java/lang/ProcessBuilder",
    methods: null,
    permissions: Object.freeze([PERMISSION_PROCESS_RUN]),
  },
  {
    category: CAPABILITY_CATEGORIES.PROCESS_EXECUTION,
    matchType: "exact",
    owner: "java/lang/Runtime",
    methods: RUNTIME_PROCESS_METHODS,
    permissions: Object.freeze([PERMISSION_PROCESS_RUN]),
  },
  {
    category: CAPABILITY_CATEGORIES.PROCESS_EXECUTION,
    matchType: "exact",
    owner: "java/awt/Desktop",
    methods: DESKTOP_PROCESS_METHODS,
    permissions: Object.freeze([PERMISSION_PROCESS_RUN]),
  },
  {
    category: CAPABILITY_CATEGORIES.NETWORK_IO,
    matchType: "prefix",
    owner: "java/net/http/",
    methods: null,
    permissions: Object.freeze([PERMISSION_NETWORK_FETCH]),
  },
  {
    category: CAPABILITY_CATEGORIES.NETWORK_IO,
    matchType: "exact",
    owner: "java/net/Socket",
    methods: null,
    permissions: Object.freeze([PERMISSION_NETWORK_FETCH]),
  },
  {
    category: CAPABILITY_CATEGORIES.NETWORK_IO,
    matchType: "exact",
    owner: "java/net/ServerSocket",
    methods: null,
    permissions: Object.freeze([PERMISSION_NETWORK_FETCH]),
  },
  {
    category: CAPABILITY_CATEGORIES.NETWORK_IO,
    matchType: "exact",
    owner: "java/net/DatagramSocket",
    methods: null,
    permissions: Object.freeze([PERMISSION_NETWORK_FETCH]),
  },
  {
    category: CAPABILITY_CATEGORIES.NETWORK_IO,
    matchType: "exact",
    owner: "java/net/MulticastSocket",
    methods: null,
    permissions: Object.freeze([PERMISSION_NETWORK_FETCH]),
  },
  {
    category: CAPABILITY_CATEGORIES.NETWORK_IO,
    matchType: "exact",
    owner: "java/net/URLConnection",
    methods: null,
    permissions: Object.freeze([PERMISSION_NETWORK_FETCH]),
  },
  {
    category: CAPABILITY_CATEGORIES.NETWORK_IO,
    matchType: "exact",
    owner: "java/net/HttpURLConnection",
    methods: null,
    permissions: Object.freeze([PERMISSION_NETWORK_FETCH]),
  },
  {
    category: CAPABILITY_CATEGORIES.NETWORK_IO,
    matchType: "exact",
    owner: "java/nio/channels/SocketChannel",
    methods: null,
    permissions: Object.freeze([PERMISSION_NETWORK_FETCH]),
  },
  {
    category: CAPABILITY_CATEGORIES.NETWORK_IO,
    matchType: "exact",
    owner: "java/nio/channels/ServerSocketChannel",
    methods: null,
    permissions: Object.freeze([PERMISSION_NETWORK_FETCH]),
  },
  {
    category: CAPABILITY_CATEGORIES.NETWORK_IO,
    matchType: "exact",
    owner: "java/nio/channels/DatagramChannel",
    methods: null,
    permissions: Object.freeze([PERMISSION_NETWORK_FETCH]),
  },
  {
    category: CAPABILITY_CATEGORIES.NETWORK_IO,
    matchType: "exact",
    owner: "java/nio/channels/AsynchronousSocketChannel",
    methods: null,
    permissions: Object.freeze([PERMISSION_NETWORK_FETCH]),
  },
  {
    category: CAPABILITY_CATEGORIES.NETWORK_IO,
    matchType: "exact",
    owner: "java/nio/channels/AsynchronousServerSocketChannel",
    methods: null,
    permissions: Object.freeze([PERMISSION_NETWORK_FETCH]),
  },
  {
    category: CAPABILITY_CATEGORIES.NETWORK_IO,
    matchType: "exact",
    owner: "javax/net/SocketFactory",
    methods: null,
    permissions: Object.freeze([PERMISSION_NETWORK_FETCH]),
  },
  {
    category: CAPABILITY_CATEGORIES.NETWORK_IO,
    matchType: "exact",
    owner: "javax/net/ServerSocketFactory",
    methods: null,
    permissions: Object.freeze([PERMISSION_NETWORK_FETCH]),
  },
  {
    category: CAPABILITY_CATEGORIES.NETWORK_IO,
    matchType: "prefix",
    owner: "javax/net/ssl/",
    methods: null,
    permissions: Object.freeze([PERMISSION_NETWORK_FETCH]),
  },
  {
    category: CAPABILITY_CATEGORIES.NETWORK_IO,
    matchType: "prefix",
    owner: "com/sun/net/httpserver/",
    methods: null,
    permissions: Object.freeze([PERMISSION_NETWORK_FETCH]),
  },
  {
    category: CAPABILITY_CATEGORIES.NETWORK_IO,
    matchType: "exact",
    owner: "java/net/URL",
    methods: URL_NETWORK_METHODS,
    permissions: Object.freeze([PERMISSION_NETWORK_FETCH]),
  },
  {
    category: CAPABILITY_CATEGORIES.NETWORK_IO,
    matchType: "exact",
    owner: "javax/imageio/ImageIO",
    methods: IMAGEIO_URL_READ_METHODS,
    descriptorPrefixes: IMAGEIO_URL_DESCRIPTORS,
    permissions: Object.freeze([PERMISSION_NETWORK_FETCH]),
  },
  {
    category: CAPABILITY_CATEGORIES.NETWORK_IO,
    matchType: "exact",
    owner: "java/awt/Desktop",
    methods: DESKTOP_NETWORK_METHODS,
    permissions: Object.freeze([PERMISSION_NETWORK_FETCH]),
  },
  {
    category: CAPABILITY_CATEGORIES.NETWORK_IO,
    matchType: "exact",
    owner: "java/net/InetAddress",
    methods: null,
    permissions: Object.freeze([PERMISSION_NETWORK_FETCH]),
  },
  {
    category: CAPABILITY_CATEGORIES.NETWORK_IO,
    matchType: "exact",
    owner: "javax/swing/JEditorPane",
    methods: JEDITORPANE_URL_METHODS,
    descriptorPrefixes: JEDITORPANE_URL_DESCRIPTORS,
    permissions: Object.freeze([PERMISSION_NETWORK_FETCH]),
  },
  {
    category: CAPABILITY_CATEGORIES.NETWORK_IO,
    matchType: "exact",
    owner: "javax/xml/parsers/DocumentBuilder",
    methods: XML_PARSE_METHODS,
    descriptorPrefixes: XML_PARSE_NETWORK_DESCRIPTORS,
    permissions: Object.freeze([PERMISSION_NETWORK_FETCH]),
  },
  {
    category: CAPABILITY_CATEGORIES.NETWORK_IO,
    matchType: "exact",
    owner: "javax/xml/parsers/SAXParser",
    methods: XML_PARSE_METHODS,
    descriptorPrefixes: XML_PARSE_NETWORK_DESCRIPTORS,
    permissions: Object.freeze([PERMISSION_NETWORK_FETCH]),
  },
  {
    category: CAPABILITY_CATEGORIES.FILESYSTEM_IO,
    matchType: "exact",
    owner: "java/nio/file/Files",
    methods: null,
    permissions: Object.freeze([PERMISSION_FILE_READ, PERMISSION_FILE_WRITE]),
  },
  {
    category: CAPABILITY_CATEGORIES.FILESYSTEM_IO,
    matchType: "exact",
    owner: "java/nio/file/spi/FileSystemProvider",
    methods: null,
    permissions: Object.freeze([PERMISSION_FILE_READ, PERMISSION_FILE_WRITE]),
  },
  {
    category: CAPABILITY_CATEGORIES.FILESYSTEM_IO,
    matchType: "exact",
    owner: "java/io/FileInputStream",
    methods: null,
    permissions: Object.freeze([PERMISSION_FILE_READ]),
  },
  {
    category: CAPABILITY_CATEGORIES.FILESYSTEM_IO,
    matchType: "exact",
    owner: "java/io/FileReader",
    methods: null,
    permissions: Object.freeze([PERMISSION_FILE_READ]),
  },
  {
    category: CAPABILITY_CATEGORIES.FILESYSTEM_IO,
    matchType: "exact",
    owner: "java/io/FileOutputStream",
    methods: null,
    permissions: Object.freeze([PERMISSION_FILE_WRITE]),
  },
  {
    category: CAPABILITY_CATEGORIES.FILESYSTEM_IO,
    matchType: "exact",
    owner: "java/io/FileWriter",
    methods: null,
    permissions: Object.freeze([PERMISSION_FILE_WRITE]),
  },
  {
    category: CAPABILITY_CATEGORIES.FILESYSTEM_IO,
    matchType: "exact",
    owner: "java/io/RandomAccessFile",
    methods: null,
    permissions: Object.freeze([PERMISSION_FILE_READ, PERMISSION_FILE_WRITE]),
  },
  {
    category: CAPABILITY_CATEGORIES.FILESYSTEM_IO,
    matchType: "exact",
    owner: "java/nio/channels/FileChannel",
    methods: null,
    permissions: Object.freeze([PERMISSION_FILE_READ, PERMISSION_FILE_WRITE]),
  },
  {
    category: CAPABILITY_CATEGORIES.FILESYSTEM_IO,
    matchType: "exact",
    owner: "java/nio/channels/AsynchronousFileChannel",
    methods: null,
    permissions: Object.freeze([PERMISSION_FILE_READ, PERMISSION_FILE_WRITE]),
  },
  {
    category: CAPABILITY_CATEGORIES.FILESYSTEM_IO,
    matchType: "exact",
    owner: "java/io/File",
    methods: FILE_SENSITIVE_METHODS,
    permissions: Object.freeze([PERMISSION_FILE_READ, PERMISSION_FILE_WRITE]),
  },
  {
    category: CAPABILITY_CATEGORIES.FILESYSTEM_IO,
    matchType: "exact",
    owner: "java/util/Scanner",
    methods: CONSTRUCTOR_METHODS,
    descriptorPrefixes: SCANNER_FILE_DESCRIPTORS,
    permissions: Object.freeze([PERMISSION_FILE_READ]),
  },
  {
    category: CAPABILITY_CATEGORIES.FILESYSTEM_IO,
    matchType: "exact",
    owner: "java/io/PrintWriter",
    methods: CONSTRUCTOR_METHODS,
    descriptorPrefixes: PRINT_FILE_DESCRIPTORS,
    permissions: Object.freeze([PERMISSION_FILE_WRITE]),
  },
  {
    category: CAPABILITY_CATEGORIES.FILESYSTEM_IO,
    matchType: "exact",
    owner: "java/io/PrintStream",
    methods: CONSTRUCTOR_METHODS,
    descriptorPrefixes: PRINT_FILE_DESCRIPTORS,
    permissions: Object.freeze([PERMISSION_FILE_WRITE]),
  },
  {
    category: CAPABILITY_CATEGORIES.FILESYSTEM_IO,
    matchType: "exact",
    owner: "java/util/Formatter",
    methods: CONSTRUCTOR_METHODS,
    descriptorPrefixes: PRINT_FILE_DESCRIPTORS,
    permissions: Object.freeze([PERMISSION_FILE_WRITE]),
  },
  {
    category: CAPABILITY_CATEGORIES.FILESYSTEM_IO,
    matchType: "exact",
    owner: "java/util/zip/ZipFile",
    methods: null,
    permissions: Object.freeze([PERMISSION_FILE_READ]),
  },
  {
    category: CAPABILITY_CATEGORIES.FILESYSTEM_IO,
    matchType: "exact",
    owner: "java/util/jar/JarFile",
    methods: null,
    permissions: Object.freeze([PERMISSION_FILE_READ]),
  },
  {
    category: CAPABILITY_CATEGORIES.FILESYSTEM_IO,
    matchType: "exact",
    owner: "javax/imageio/ImageIO",
    methods: IMAGEIO_FILE_READ_METHODS,
    descriptorPrefixes: IMAGEIO_FILE_READ_DESCRIPTORS,
    permissions: Object.freeze([PERMISSION_FILE_READ]),
  },
  {
    category: CAPABILITY_CATEGORIES.FILESYSTEM_IO,
    matchType: "exact",
    owner: "javax/imageio/ImageIO",
    methods: IMAGEIO_FILE_WRITE_METHODS,
    descriptorPrefixes: IMAGEIO_FILE_WRITE_DESCRIPTORS,
    permissions: Object.freeze([PERMISSION_FILE_WRITE]),
  },
  {
    category: CAPABILITY_CATEGORIES.FILESYSTEM_IO,
    matchType: "exact",
    owner: "java/awt/Desktop",
    methods: DESKTOP_FILE_WRITE_METHODS,
    permissions: Object.freeze([PERMISSION_FILE_WRITE]),
  },
  {
    category: CAPABILITY_CATEGORIES.FILESYSTEM_IO,
    matchType: "exact",
    owner: "java/util/logging/FileHandler",
    methods: null,
    permissions: Object.freeze([PERMISSION_FILE_WRITE]),
  },
  {
    category: CAPABILITY_CATEGORIES.FILESYSTEM_IO,
    matchType: "exact",
    owner: "javax/imageio/stream/FileImageInputStream",
    methods: null,
    permissions: Object.freeze([PERMISSION_FILE_READ]),
  },
  {
    category: CAPABILITY_CATEGORIES.FILESYSTEM_IO,
    matchType: "exact",
    owner: "javax/imageio/stream/FileImageOutputStream",
    methods: null,
    permissions: Object.freeze([PERMISSION_FILE_WRITE]),
  },
  {
    category: CAPABILITY_CATEGORIES.FILESYSTEM_IO,
    matchType: "exact",
    owner: "java/nio/file/FileSystems",
    methods: FILE_SYSTEMS_METHODS,
    permissions: Object.freeze([PERMISSION_FILE_READ, PERMISSION_FILE_WRITE]),
  },
  {
    category: CAPABILITY_CATEGORIES.FILESYSTEM_IO,
    matchType: "exact",
    owner: "javax/xml/parsers/DocumentBuilder",
    methods: XML_PARSE_METHODS,
    descriptorPrefixes: XML_PARSE_FILE_DESCRIPTORS,
    permissions: Object.freeze([PERMISSION_FILE_READ]),
  },
  {
    category: CAPABILITY_CATEGORIES.FILESYSTEM_IO,
    matchType: "exact",
    owner: "javax/xml/parsers/SAXParser",
    methods: XML_PARSE_METHODS,
    descriptorPrefixes: XML_PARSE_FILE_DESCRIPTORS,
    permissions: Object.freeze([PERMISSION_FILE_READ]),
  },
  {
    category: CAPABILITY_CATEGORIES.FILESYSTEM_IO,
    matchType: "exact",
    owner: "javax/xml/transform/stream/StreamSource",
    methods: STREAM_SYSTEM_ID_METHODS,
    descriptorPrefixes: STREAM_FILE_DESCRIPTORS,
    permissions: Object.freeze([PERMISSION_FILE_READ]),
  },
  {
    category: CAPABILITY_CATEGORIES.FILESYSTEM_IO,
    matchType: "exact",
    owner: "javax/xml/transform/stream/StreamResult",
    methods: STREAM_SYSTEM_ID_METHODS,
    descriptorPrefixes: STREAM_FILE_DESCRIPTORS,
    permissions: Object.freeze([PERMISSION_FILE_WRITE]),
  },
  {
    category: CAPABILITY_CATEGORIES.NATIVE_OR_UNSAFE,
    matchType: "exact",
    owner: "sun/misc/Unsafe",
    methods: null,
    permissions: Object.freeze([PERMISSION_HOST_UNSAFE]),
  },
  {
    category: CAPABILITY_CATEGORIES.NATIVE_OR_UNSAFE,
    matchType: "exact",
    owner: "jdk/internal/misc/Unsafe",
    methods: null,
    permissions: Object.freeze([PERMISSION_HOST_UNSAFE]),
  },
  {
    category: CAPABILITY_CATEGORIES.NATIVE_OR_UNSAFE,
    matchType: "prefix",
    owner: "java/lang/foreign/",
    methods: null,
    permissions: Object.freeze([PERMISSION_HOST_UNSAFE]),
  },
  {
    category: CAPABILITY_CATEGORIES.NATIVE_OR_UNSAFE,
    matchType: "exact",
    owner: "java/lang/System",
    methods: SYSTEM_NATIVE_LOAD_METHODS,
    permissions: Object.freeze([PERMISSION_HOST_UNSAFE]),
  },
  {
    category: CAPABILITY_CATEGORIES.NATIVE_OR_UNSAFE,
    matchType: "exact",
    owner: "java/lang/Runtime",
    methods: SYSTEM_NATIVE_LOAD_METHODS,
    permissions: Object.freeze([PERMISSION_HOST_UNSAFE]),
  },
  {
    category: CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION,
    matchType: "exact",
    owner: "java/net/URLClassLoader",
    methods: null,
    permissions: Object.freeze([PERMISSION_HOST_UNSAFE]),
  },
  {
    category: CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION,
    matchType: "exact",
    owner: "java/lang/ClassLoader",
    methods: null,
    permissions: Object.freeze([PERMISSION_HOST_UNSAFE]),
  },
  {
    category: CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION,
    matchType: "prefix",
    owner: "java/lang/reflect/",
    methods: null,
    permissions: Object.freeze([PERMISSION_HOST_UNSAFE]),
  },
  {
    category: CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION,
    matchType: "exact",
    owner: "java/lang/invoke/MethodHandles$Lookup",
    methods: null,
    permissions: Object.freeze([PERMISSION_HOST_UNSAFE]),
  },
  {
    category: CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION,
    matchType: "prefix",
    owner: "javax/script/",
    methods: null,
    permissions: Object.freeze([PERMISSION_HOST_UNSAFE]),
  },
  {
    category: CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION,
    matchType: "exact",
    owner: "java/lang/Class",
    methods: CLASS_REFLECTION_METHODS,
    permissions: Object.freeze([PERMISSION_HOST_UNSAFE]),
  },
  {
    category: CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION,
    matchType: "exact",
    owner: "java/beans/Expression",
    methods: null,
    permissions: Object.freeze([PERMISSION_HOST_UNSAFE]),
  },
  {
    category: CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION,
    matchType: "exact",
    owner: "java/beans/Statement",
    methods: null,
    permissions: Object.freeze([PERMISSION_HOST_UNSAFE]),
  },
  {
    category: CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION,
    matchType: "exact",
    owner: "java/beans/XMLDecoder",
    methods: null,
    permissions: Object.freeze([PERMISSION_HOST_UNSAFE]),
  },
  {
    category: CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION,
    matchType: "exact",
    owner: "javax/tools/ToolProvider",
    methods: null,
    permissions: Object.freeze([PERMISSION_HOST_UNSAFE]),
  },
  {
    category: CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION,
    matchType: "prefix",
    owner: "javax/naming/",
    methods: null,
    permissions: Object.freeze([PERMISSION_HOST_UNSAFE]),
  },
  {
    category: CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION,
    matchType: "exact",
    owner: "javax/xml/transform/Transformer",
    methods: null,
    permissions: Object.freeze([PERMISSION_HOST_UNSAFE]),
  },
  {
    category: CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION,
    matchType: "exact",
    owner: "javax/xml/transform/TransformerFactory",
    methods: null,
    permissions: Object.freeze([PERMISSION_HOST_UNSAFE]),
  },
  {
    category: CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION,
    matchType: "prefix",
    owner: "jdk/jshell/",
    methods: null,
    permissions: Object.freeze([PERMISSION_HOST_UNSAFE]),
  },
]);

function buildCapabilityRuleIndexes(rules) {
  const exactMutable = new Map();
  const prefixRules = [];
  for (const rule of rules) {
    const frozenRule = Object.freeze(rule);
    if (frozenRule.matchType === "prefix") {
      prefixRules.push(frozenRule);
    } else {
      let list = exactMutable.get(frozenRule.owner);
      if (!list) {
        list = [];
        exactMutable.set(frozenRule.owner, list);
      }
      list.push(frozenRule);
    }
  }
  const exactByOwner = new Map();
  for (const [owner, list] of exactMutable.entries()) {
    exactByOwner.set(owner, Object.freeze(list));
  }
  return {
    exactByOwner,
    prefixRules: Object.freeze(prefixRules),
  };
}

const { exactByOwner: EXACT_CAPABILITY_RULES_BY_OWNER, prefixRules: PREFIX_CAPABILITY_RULES } =
  buildCapabilityRuleIndexes(CAPABILITY_RULES);

export { EXACT_CAPABILITY_RULES_BY_OWNER, PREFIX_CAPABILITY_RULES };

class ClassReader {
  constructor(bytes, label) {
    this.bytes = bytes;
    this.label = label;
    this.offset = 0;
  }

  ensure(length) {
    if (this.offset + length > this.bytes.byteLength) {
      throw new Error(`Truncated class file "${this.label}" at byte ${this.offset}.`);
    }
  }

  u1() {
    this.ensure(1);
    const value = this.bytes.readUInt8(this.offset);
    this.offset += 1;
    return value;
  }

  u2() {
    this.ensure(2);
    const value = this.bytes.readUInt16BE(this.offset);
    this.offset += 2;
    return value;
  }

  u4() {
    this.ensure(4);
    const value = this.bytes.readUInt32BE(this.offset);
    this.offset += 4;
    return value;
  }

  skip(length) {
    this.ensure(length);
    this.offset += length;
  }

  utf8(length) {
    this.ensure(length);
    const slice = this.bytes.subarray(this.offset, this.offset + length);
    this.offset += length;
    return slice.toString("utf8");
  }
}

function resolveUtf8(pool, index) {
  const entry = pool[index];
  if (!entry || entry.tag !== CP_TAG_UTF8) return null;
  return entry.value;
}

function resolveClassName(pool, classIndex) {
  const entry = pool[classIndex];
  if (!entry || entry.tag !== CP_TAG_CLASS) return null;
  return resolveUtf8(pool, entry.nameIndex);
}

function resolveNameAndType(pool, index) {
  const entry = pool[index];
  if (!entry || entry.tag !== CP_TAG_NAME_AND_TYPE) return null;
  const name = resolveUtf8(pool, entry.nameIndex);
  const descriptor = resolveUtf8(pool, entry.descriptorIndex);
  if (name === null || descriptor === null) return null;
  return { name, descriptor };
}

function requiredPermissionsForFinding(rule, memberName) {
  if (rule.owner === "java/nio/file/Files" && memberName !== null) {
    if (FILES_WRITE_METHODS.has(memberName)) {
      return [PERMISSION_FILE_WRITE];
    }
  }
  if (rule.owner === "java/nio/file/spi/FileSystemProvider" && memberName !== null) {
    if (FILE_SYSTEM_PROVIDER_WRITE_METHODS.has(memberName)) {
      return [PERMISSION_FILE_WRITE];
    }
    return [PERMISSION_FILE_READ];
  }
  if (rule.owner === "java/nio/file/FileSystems" && memberName !== null) {
    if (memberName === "newFileSystem") {
      return [PERMISSION_FILE_READ, PERMISSION_FILE_WRITE];
    }
    return [PERMISSION_FILE_READ];
  }
  if (
    (rule.owner === "java/nio/channels/FileChannel" ||
      rule.owner === "java/nio/channels/AsynchronousFileChannel") &&
    memberName !== null &&
    FILE_CHANNEL_WRITE_METHODS.has(memberName)
  ) {
    return [PERMISSION_FILE_WRITE];
  }
  if (rule.owner === "java/io/File" && memberName !== null) {
    if (FILE_WRITE_METHODS.has(memberName)) {
      return [PERMISSION_FILE_WRITE];
    }
    if (FILE_READ_METHODS.has(memberName)) {
      return [PERMISSION_FILE_READ];
    }
  }
  if (rule.owner === "java/io/RandomAccessFile") {
    return [PERMISSION_FILE_WRITE];
  }
  return rule.permissions;
}

function matchesRuleConstraints(rule, memberName, descriptor = null) {
  if (rule.methods !== null) {
    if (memberName === null || !rule.methods.has(memberName)) return false;
  }
  if (rule.descriptorPrefixes) {
    if (typeof descriptor !== "string") return false;
    return rule.descriptorPrefixes.some((prefix) => descriptor.startsWith(prefix));
  }
  return true;
}

/**
 * Parses a JVM .class buffer, extracts sensitive constant-pool references and ACC_NATIVE methods,
 * and evaluates them against declared plugin.json permission identifiers.
 * @param {Buffer | Uint8Array} classBytes
 * @param {string} [entryName]
 * @param {Array<string | { id: string }>} [declaredPermissions]
 * @returns {{ className: string, findings: Array<{ category: string, className: string, symbol: string, declaredPermissionMatched: boolean }> }}
 */
export function scanClassBytes(classBytes, entryName = "<class>", declaredPermissions = []) {
  const bytes = Buffer.isBuffer(classBytes) ? classBytes : Buffer.from(classBytes);
  if (bytes.byteLength < MIN_CLASS_BYTES || bytes.byteLength > MAX_CLASS_BYTES) {
    throw new Error(`Invalid class size for "${entryName}": ${bytes.byteLength} bytes.`);
  }
  const reader = new ClassReader(bytes, entryName);
  const magic = reader.u4();
  if (magic !== CLASS_MAGIC) {
    throw new Error(`Invalid JVM class magic in "${entryName}".`);
  }
  reader.u2(); // minor_version
  reader.u2(); // major_version
  const cpCount = reader.u2();
  if (cpCount < 1) {
    throw new Error(`Invalid constant pool count in "${entryName}".`);
  }

  const pool = new Array(cpCount).fill(null);
  for (let i = 1; i < cpCount; i += 1) {
    const tag = reader.u1();
    if (tag === CP_TAG_UTF8) {
      const length = reader.u2();
      pool[i] = { tag, value: reader.utf8(length) };
      continue;
    }
    if (tag === CP_TAG_LONG || tag === CP_TAG_DOUBLE) {
      reader.skip(8);
      pool[i] = { tag };
      // JVMS 4.4.5: Long and Double constants occupy two constant-pool slots.
      i += 1;
      if (i >= cpCount) {
        throw new Error(`Two-slot constant exceeds pool bounds in "${entryName}".`);
      }
      continue;
    }
    if (tag === CP_TAG_CLASS) {
      pool[i] = { tag, nameIndex: reader.u2() };
      continue;
    }
    if (tag === CP_TAG_FIELDREF || tag === CP_TAG_METHODREF || tag === CP_TAG_INTERFACE_METHODREF) {
      pool[i] = { tag, classIndex: reader.u2(), nameAndTypeIndex: reader.u2() };
      continue;
    }
    if (tag === CP_TAG_NAME_AND_TYPE) {
      pool[i] = { tag, nameIndex: reader.u2(), descriptorIndex: reader.u2() };
      continue;
    }
    const fixedSize = FIXED_CP_TAG_SIZES[tag];
    if (fixedSize === undefined) {
      throw new Error(`Unsupported constant pool tag ${tag} in "${entryName}".`);
    }
    reader.skip(fixedSize);
    pool[i] = { tag };
  }

  reader.u2(); // access_flags
  const thisClassIndex = reader.u2();
  const className = resolveClassName(pool, thisClassIndex) ?? entryName.replace(/\.class$/, "");
  reader.u2(); // super_class

  const interfacesCount = reader.u2();
  reader.skip(interfacesCount * 2);

  const fieldsCount = reader.u2();
  for (let i = 0; i < fieldsCount; i += 1) {
    reader.u2();
    reader.u2();
    reader.u2();
    const attrCount = reader.u2();
    for (let a = 0; a < attrCount; a += 1) {
      reader.u2();
      const attrLen = reader.u4();
      reader.skip(attrLen);
    }
  }

  const nativeMethodSymbols = [];
  const methodsCount = reader.u2();
  for (let i = 0; i < methodsCount; i += 1) {
    const accessFlags = reader.u2();
    const nameIndex = reader.u2();
    const descriptorIndex = reader.u2();
    if ((accessFlags & ACC_NATIVE) !== 0) {
      const methodName = resolveUtf8(pool, nameIndex) ?? "<unknown>";
      const methodDesc = resolveUtf8(pool, descriptorIndex) ?? "";
      nativeMethodSymbols.push(`${className}.${methodName}${methodDesc}`);
    }
    const attrCount = reader.u2();
    for (let a = 0; a < attrCount; a += 1) {
      reader.u2();
      const attrLen = reader.u4();
      reader.skip(attrLen);
    }
  }

  const permissionSet = normalizeDeclaredPermissions(declaredPermissions);
  const findings = [];
  const seenKeys = new Set();
  const ownersWithMemberFindings = new Set();

  const addFinding = (category, symbol, requiredPermissions) => {
    const key = `${category}\u0000${className}\u0000${symbol}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    const declaredPermissionMatched = requiredPermissions.some((perm) => permissionSet.has(perm));
    findings.push({ category, className, symbol, declaredPermissionMatched });
  };

  for (const symbol of nativeMethodSymbols) {
    addFinding(CAPABILITY_CATEGORIES.NATIVE_OR_UNSAFE, symbol, [PERMISSION_HOST_UNSAFE]);
  }

  for (let i = 1; i < cpCount; i += 1) {
    const entry = pool[i];
    if (!entry) continue;
    if (
      entry.tag === CP_TAG_METHODREF ||
      entry.tag === CP_TAG_INTERFACE_METHODREF ||
      entry.tag === CP_TAG_FIELDREF
    ) {
      const owner = resolveClassName(pool, entry.classIndex);
      const nameAndType = resolveNameAndType(pool, entry.nameAndTypeIndex);
      if (!owner || !nameAndType) continue;
      const exactRules = EXACT_CAPABILITY_RULES_BY_OWNER.get(owner);
      if (exactRules) {
        for (const rule of exactRules) {
          if (matchesRuleConstraints(rule, nameAndType.name, nameAndType.descriptor)) {
            ownersWithMemberFindings.add(owner);
            addFinding(
              rule.category,
              `${owner}.${nameAndType.name}`,
              requiredPermissionsForFinding(rule, nameAndType.name),
            );
          }
        }
      }
      for (const rule of PREFIX_CAPABILITY_RULES) {
        if (
          owner.startsWith(rule.owner) &&
          matchesRuleConstraints(rule, nameAndType.name, nameAndType.descriptor)
        ) {
          ownersWithMemberFindings.add(owner);
          addFinding(
            rule.category,
            `${owner}.${nameAndType.name}`,
            requiredPermissionsForFinding(rule, nameAndType.name),
          );
        }
      }
    }
  }

  for (let i = 1; i < cpCount; i += 1) {
    const entry = pool[i];
    if (!entry || entry.tag !== CP_TAG_CLASS || i === thisClassIndex) continue;
    const owner = resolveUtf8(pool, entry.nameIndex);
    if (!owner || ownersWithMemberFindings.has(owner)) continue;
    const exactRules = EXACT_CAPABILITY_RULES_BY_OWNER.get(owner);
    if (exactRules) {
      for (const rule of exactRules) {
        if (matchesRuleConstraints(rule, null)) {
          addFinding(rule.category, owner, requiredPermissionsForFinding(rule, null));
        }
      }
    }
    for (const rule of PREFIX_CAPABILITY_RULES) {
      if (owner.startsWith(rule.owner) && matchesRuleConstraints(rule, null)) {
        addFinding(rule.category, owner, requiredPermissionsForFinding(rule, null));
      }
    }
  }

  return { className, findings };
}

/**
 * Scans every .class entry inside a plugin JAR and builds a structured capability audit report.
 * @param {string | Buffer | Uint8Array | import("../zip/archive-reader.mjs").ParsedArchiveContext} jarPathOrBytes
 * @param {Array<string | { id: string }>} [declaredPermissions]
 * @returns {{ scannedClassCount: number, riskLevel: "low" | "medium" | "high", undeclaredCapabilities: string[], findings: Array<{ category: string, className: string, symbol: string, declaredPermissionMatched: boolean }> }}
 */
export function scanJarBytecode(jarPathOrBytes, declaredPermissions = []) {
  const archive = resolveParsedArchiveContext(jarPathOrBytes, {
    maxBytes: MAX_ARTIFACT_SIZE,
    maxEntries: MAX_JAR_ENTRIES,
  });
  const { entries } = archive;

  let totalDecompressedClassBytes = 0;
  let scannedClassCount = 0;
  const allFindings = [];

  for (const entry of entries) {
    if (!entry.name.endsWith(".class")) continue;
    if (entry.uncompressedSize > MAX_CLASS_BYTES) {
      throw new Error(`Class entry "${entry.name}" exceeds ${MAX_CLASS_BYTES} bytes.`);
    }
    totalDecompressedClassBytes += entry.uncompressedSize;
    if (totalDecompressedClassBytes > MAX_TOTAL_CLASS_BYTES) {
      throw new Error(`Total decompressed class bytes exceed ${MAX_TOTAL_CLASS_BYTES} bytes.`);
    }
    const classBytes = archive.readEntryBytes(entry, { maxBytes: MAX_CLASS_BYTES });
    const scanned = scanClassBytes(classBytes, entry.name, declaredPermissions);
    scannedClassCount += 1;
    allFindings.push(...scanned.findings);
  }

  const { findings, undeclaredCapabilities, riskLevel } = finalizeCapabilityFindings(allFindings);

  return {
    scannedClassCount,
    riskLevel,
    undeclaredCapabilities,
    findings,
  };
}

/**
 * Asynchronously scans every .class entry inside a plugin JAR using async DEFLATE inflation and
 * cooperative setImmediate event-loop yielding, returning a report identical to scanJarBytecode.
 * @param {string | Buffer | Uint8Array | import("../zip/archive-reader.mjs").ParsedArchiveContext} jarPathOrBytes
 * @param {Array<string | { id: string }>} [declaredPermissions]
 * @returns {Promise<{ scannedClassCount: number, riskLevel: "low" | "medium" | "high", undeclaredCapabilities: string[], findings: Array<{ category: string, className: string, symbol: string, declaredPermissionMatched: boolean }> }>}
 */
export async function scanJarBytecodeAsync(jarPathOrBytes, declaredPermissions = []) {
  const archive = resolveParsedArchiveContext(jarPathOrBytes, {
    maxBytes: MAX_ARTIFACT_SIZE,
    maxEntries: MAX_JAR_ENTRIES,
  });
  const { entries } = archive;

  let totalDecompressedClassBytes = 0;
  let scannedClassCount = 0;
  let bytesSinceYield = 0;
  let entriesSinceYield = 0;
  const allFindings = [];

  for (const entry of entries) {
    if (!entry.name.endsWith(".class")) continue;
    if (entry.uncompressedSize > MAX_CLASS_BYTES) {
      throw new Error(`Class entry "${entry.name}" exceeds ${MAX_CLASS_BYTES} bytes.`);
    }
    totalDecompressedClassBytes += entry.uncompressedSize;
    if (totalDecompressedClassBytes > MAX_TOTAL_CLASS_BYTES) {
      throw new Error(`Total decompressed class bytes exceed ${MAX_TOTAL_CLASS_BYTES} bytes.`);
    }
    const classBytes = await archive.readEntryBytesAsync(entry, { maxBytes: MAX_CLASS_BYTES });
    const scanned = scanClassBytes(classBytes, entry.name, declaredPermissions);
    scannedClassCount += 1;
    allFindings.push(...scanned.findings);

    bytesSinceYield += classBytes.byteLength;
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

  const { findings, undeclaredCapabilities, riskLevel } = finalizeCapabilityFindings(allFindings);

  return {
    scannedClassCount,
    riskLevel,
    undeclaredCapabilities,
    findings,
  };
}

function escapeMarkdownCell(value) {
  return String(value).replace(/\|/g, "\\|").replace(/`/g, "\\`").replace(/\r?\n/g, " ");
}

/**
 * Formats a bytecode audit report as a Markdown summary and table for PR review.
 * @param {{ scannedClassCount: number, riskLevel: string, undeclaredCapabilities: string[], findings: Array<{ category: string, className: string, symbol: string, declaredPermissionMatched: boolean }> }} report
 * @returns {string}
 */
export function formatBytecodeAuditMarkdown(report) {
  const isPythonAst = report.status === "python-ast";
  const undeclaredLabel =
    report.undeclaredCapabilities.length > 0 ? report.undeclaredCapabilities.join(", ") : "none";
  const lines = [
    isPythonAst ? "### Python AST Static Audit" : "### Bytecode Static Audit",
    "",
    `- **${isPythonAst ? "Scanned Python files" : "Scanned classes"}**: ${report.scannedClassCount}`,
    ...(isPythonAst && typeof report.vendoredFileCount === "number" && report.vendoredFileCount > 0
      ? [`- **Scanned vendored Python files**: ${report.vendoredFileCount}`]
      : []),
    ...(isPythonAst &&
    Array.isArray(report.nativeExtensionFiles) &&
    report.nativeExtensionFiles.length > 0
      ? [
          `- **Native extension binaries**: ${report.nativeExtensionFiles.map((file) => `\`${escapeMarkdownCell(file)}\``).join(", ")}`,
        ]
      : []),
    `- **Risk level**: \`${report.riskLevel}\``,
    `- **Undeclared capabilities**: ${undeclaredLabel}`,
    "",
  ];
  if (report.findings.length === 0) {
    lines.push(
      isPythonAst
        ? "No sensitive Python API imports or dynamic execution calls were detected."
        : "No sensitive JVM API references or native methods were detected.",
    );
    return lines.join("\n");
  }
  lines.push(
    isPythonAst
      ? "| Category | File | Symbol | Declared Permission |"
      : "| Category | Class | Symbol | Declared Permission |",
  );
  lines.push("|---|---|---|---|");
  for (const finding of report.findings) {
    const matched = finding.declaredPermissionMatched ? "yes" : "no";
    lines.push(
      `| \`${escapeMarkdownCell(finding.category)}\` | \`${escapeMarkdownCell(finding.className)}\` | \`${escapeMarkdownCell(finding.symbol)}\` | ${matched} |`,
    );
  }
  return lines.join("\n");
}
