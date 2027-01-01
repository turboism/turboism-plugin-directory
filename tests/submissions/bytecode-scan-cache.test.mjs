import test from "node:test";
import assert from "node:assert/strict";
import { makeZip } from "../catalog-v2/fixtures.mjs";
import {
  scanClassBytes,
  scanJarBytecode,
  scanJarBytecodeAsync,
} from "../../lib/submissions/bytecode-scan.mjs";

function createClassBuilder() {
  const cpEntries = [];
  let nextSlot = 1;

  const addRawEntry = (buf, slots = 1) => {
    const index = nextSlot;
    cpEntries.push(buf);
    nextSlot += slots;
    return index;
  };

  const addUtf8 = (text) => {
    const strBuf = Buffer.from(text, "utf8");
    const header = Buffer.alloc(3);
    header.writeUInt8(1, 0);
    header.writeUInt16BE(strBuf.byteLength, 1);
    return addRawEntry(Buffer.concat([header, strBuf]));
  };

  const addLong = (value = 0n) => {
    const buf = Buffer.alloc(9);
    buf.writeUInt8(5, 0);
    buf.writeBigInt64BE(value, 1);
    return addRawEntry(buf, 2);
  };

  const addDouble = (value = 3.14) => {
    const buf = Buffer.alloc(9);
    buf.writeUInt8(6, 0);
    buf.writeDoubleBE(value, 1);
    return addRawEntry(buf, 2);
  };

  const addClass = (internalName) => {
    const nameIdx = addUtf8(internalName);
    const buf = Buffer.alloc(3);
    buf.writeUInt8(7, 0);
    buf.writeUInt16BE(nameIdx, 1);
    return addRawEntry(buf);
  };

  const addNameAndType = (name, descriptor) => {
    const nameIdx = addUtf8(name);
    const descIdx = addUtf8(descriptor);
    const buf = Buffer.alloc(5);
    buf.writeUInt8(12, 0);
    buf.writeUInt16BE(nameIdx, 1);
    buf.writeUInt16BE(descIdx, 3);
    return addRawEntry(buf);
  };

  const addRawNameAndType = (nameIdx, descIdx) => {
    const buf = Buffer.alloc(5);
    buf.writeUInt8(12, 0);
    buf.writeUInt16BE(nameIdx, 1);
    buf.writeUInt16BE(descIdx, 3);
    return addRawEntry(buf);
  };

  const addMemberRef = (tag, classIdx, natIdx) => {
    const buf = Buffer.alloc(5);
    buf.writeUInt8(tag, 0);
    buf.writeUInt16BE(classIdx, 1);
    buf.writeUInt16BE(natIdx, 3);
    return addRawEntry(buf);
  };

  const build = ({
    thisClassIdx,
    superClassIdx,
    nativeMethodName = null,
    overrideCpCount = null,
  }) => {
    const cpCount = overrideCpCount ?? nextSlot;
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
      const nativeNameIdx = addUtf8(nativeMethodName);
      const nativeDescIdx = addUtf8("(I)V");
      header.writeUInt16BE(overrideCpCount ?? nextSlot, 8);
      methodsBuf = Buffer.alloc(10);
      methodsBuf.writeUInt16BE(1, 0);
      methodsBuf.writeUInt16BE(0x0101, 2); // ACC_PUBLIC | ACC_NATIVE
      methodsBuf.writeUInt16BE(nativeNameIdx, 4);
      methodsBuf.writeUInt16BE(nativeDescIdx, 6);
      methodsBuf.writeUInt16BE(0, 8);
    } else {
      methodsBuf = Buffer.alloc(2);
      methodsBuf.writeUInt16BE(0, 0);
    }

    const classAttrs = Buffer.alloc(2);
    classAttrs.writeUInt16BE(0, 0);

    return Buffer.concat([header, ...cpEntries, afterCp, methodsBuf, classAttrs]);
  };

  return {
    addUtf8,
    addLong,
    addDouble,
    addClass,
    addNameAndType,
    addRawNameAndType,
    addMemberRef,
    build,
  };
}

test("CP_TAG_LONG and CP_TAG_DOUBLE two-slot entries preserve slot alignment for subsequent sensitive refs and reject bounds overflow", () => {
  const b = createClassBuilder();
  const thisClassIdx = b.addClass("com/acme/plugin/TwoSlotAlignment");
  const superClassIdx = b.addClass("java/lang/Object");

  // Two-slot Long immediately followed by a sensitive Class & Methodref
  b.addLong(123456789n);
  const runtimeClassIdx = b.addClass("java/lang/Runtime");
  // Two-slot Double immediately followed by NameAndType & Methodref
  b.addDouble(2.71828);
  const execNatIdx = b.addNameAndType("exec", "(Ljava/lang/String;)Ljava/lang/Process;");
  b.addMemberRef(10, runtimeClassIdx, execNatIdx);
  // Another two-slot Long immediately followed by a class-only sensitive ref
  b.addLong(-1n);
  b.addClass("sun/misc/Unsafe");

  const bytes = b.build({ thisClassIdx, superClassIdx });
  const result = scanClassBytes(bytes, "com/acme/plugin/TwoSlotAlignment.class", [
    "turboism.process.run",
  ]);

  assert.equal(result.className, "com/acme/plugin/TwoSlotAlignment");
  assert.deepEqual(result.findings, [
    {
      category: "process_execution",
      className: "com/acme/plugin/TwoSlotAlignment",
      symbol: "java/lang/Runtime.exec",
      declaredPermissionMatched: true,
    },
    {
      category: "native_or_unsafe",
      className: "com/acme/plugin/TwoSlotAlignment",
      symbol: "sun/misc/Unsafe",
      declaredPermissionMatched: false,
    },
  ]);

  // Verify two-slot overflow at cpCount boundary still throws
  const overflowBuilder = createClassBuilder();
  const ovThis = overflowBuilder.addClass("com/acme/plugin/Overflow");
  const ovSuper = overflowBuilder.addClass("java/lang/Object");
  const longSlot = overflowBuilder.addLong(42n);
  // Set cpCount to longSlot + 1 so the second slot of CP_TAG_LONG exceeds cpCount
  const overflowBytes = overflowBuilder.build({
    thisClassIdx: ovThis,
    superClassIdx: ovSuper,
    overrideCpCount: longSlot + 1,
  });
  assert.throws(
    () => scanClassBytes(overflowBytes, "Overflow.class"),
    /Two-slot constant exceeds pool bounds/,
  );
});

test("shared sensitive classIndex caches rules across multiple member refs, deduplicates findings, and suppresses class-level fallback", () => {
  const b = createClassBuilder();
  const thisClassIdx = b.addClass("com/acme/plugin/SharedClassIndex");
  const superClassIdx = b.addClass("java/lang/Object");

  // Single CP_TAG_CLASS slot for java/awt/Desktop referenced by 5 member refs
  const desktopIdx = b.addClass("java/awt/Desktop");
  b.addMemberRef(10, desktopIdx, b.addNameAndType("open", "(Ljava/io/File;)V"));
  b.addMemberRef(10, desktopIdx, b.addNameAndType("browse", "(Ljava/net/URI;)V"));
  b.addMemberRef(10, desktopIdx, b.addNameAndType("moveToTrash", "(Ljava/io/File;)Z"));
  // Duplicate member ref should be deduplicated
  b.addMemberRef(10, desktopIdx, b.addNameAndType("browse", "(Ljava/net/URI;)V"));
  // Non-sensitive Desktop method should not produce a finding
  b.addMemberRef(10, desktopIdx, b.addNameAndType("isDesktopSupported", "()Z"));

  // Single CP_TAG_CLASS slot for java/nio/file/Files with methodref + fieldref + interface methodref
  const filesIdx = b.addClass("java/nio/file/Files");
  b.addMemberRef(
    10,
    filesIdx,
    b.addNameAndType("readString", "(Ljava/nio/file/Path;)Ljava/lang/String;"),
  );
  b.addMemberRef(
    11,
    filesIdx,
    b.addNameAndType(
      "writeString",
      "(Ljava/nio/file/Path;Ljava/lang/CharSequence;)Ljava/nio/file/Path;",
    ),
  );
  // Malformed NameAndType with non-UTF8 descriptorIndex must be safely skipped
  const badNatIdx = b.addRawNameAndType(b.addUtf8("delete"), filesIdx);
  b.addMemberRef(9, filesIdx, badNatIdx);

  // Class-only reference with no member findings should still trigger class-level fallback
  b.addClass("java/net/Socket");

  const bytes = b.build({ thisClassIdx, superClassIdx });
  const result = scanClassBytes(
    bytes,
    "com/acme/plugin/SharedClassIndex.class",
    new Set(["turboism.network.fetch", "turboism.file.read"]),
  );

  const summary = result.findings.map(
    (f) => `${f.category}:${f.symbol}:${f.declaredPermissionMatched}`,
  );
  assert.deepEqual(summary, [
    "process_execution:java/awt/Desktop.open:false",
    "network_io:java/awt/Desktop.browse:true",
    "filesystem_io:java/awt/Desktop.moveToTrash:false",
    "filesystem_io:java/nio/file/Files.readString:true",
    "filesystem_io:java/nio/file/Files.writeString:false",
    "network_io:java/net/Socket:true",
  ]);
});

test("lazy descriptor decoding accurately enforces descriptorPrefixes for Scanner and ImageIO", () => {
  const b = createClassBuilder();
  const thisClassIdx = b.addClass("com/acme/plugin/DescriptorGating");
  const superClassIdx = b.addClass("java/lang/Object");

  const scannerIdx = b.addClass("java/util/Scanner");
  // Non-matching method (descriptor should not even need matching)
  b.addMemberRef(10, scannerIdx, b.addNameAndType("nextLine", "()Ljava/lang/String;"));
  // Non-matching constructor descriptor (in-memory String)
  b.addMemberRef(10, scannerIdx, b.addNameAndType("<init>", "(Ljava/lang/String;)V"));
  // Matching constructor descriptor (File)
  b.addMemberRef(10, scannerIdx, b.addNameAndType("<init>", "(Ljava/io/File;)V"));

  const imageIoIdx = b.addClass("javax/imageio/ImageIO");
  // Non-matching in-memory InputStream read
  b.addMemberRef(
    10,
    imageIoIdx,
    b.addNameAndType("read", "(Ljava/io/InputStream;)Ljava/awt/image/BufferedImage;"),
  );
  // Matching URL read (network_io)
  b.addMemberRef(
    10,
    imageIoIdx,
    b.addNameAndType("read", "(Ljava/net/URL;)Ljava/awt/image/BufferedImage;"),
  );
  // Matching File read (filesystem_io, file.read)
  b.addMemberRef(
    10,
    imageIoIdx,
    b.addNameAndType("read", "(Ljava/io/File;)Ljava/awt/image/BufferedImage;"),
  );
  // Matching File write (filesystem_io, file.write)
  b.addMemberRef(
    10,
    imageIoIdx,
    b.addNameAndType("write", "(Ljava/awt/image/RenderedImage;Ljava/lang/String;Ljava/io/File;)Z"),
  );

  const bytes = b.build({ thisClassIdx, superClassIdx });
  const result = scanClassBytes(bytes, "com/acme/plugin/DescriptorGating.class", [
    "turboism.file.read",
  ]);

  const summary = result.findings.map(
    (f) => `${f.category}:${f.symbol}:${f.declaredPermissionMatched}`,
  );
  assert.deepEqual(summary, [
    "filesystem_io:java/util/Scanner.<init>:true",
    "network_io:javax/imageio/ImageIO.read:false",
    "filesystem_io:javax/imageio/ImageIO.read:true",
    "filesystem_io:javax/imageio/ImageIO.write:false",
  ]);
});

test("thisClassIndex is excluded from class-level fallback while preserving member refs and native-only classes", () => {
  // 1. thisClass itself is java/net/Socket with no member refs -> no class-level finding
  const b1 = createClassBuilder();
  const socketSelfIdx = b1.addClass("java/net/Socket");
  const superIdx1 = b1.addClass("java/lang/Object");
  const selfOnly = scanClassBytes(
    b1.build({ thisClassIdx: socketSelfIdx, superClassIdx: superIdx1 }),
    "java/net/Socket.class",
  );
  assert.equal(selfOnly.className, "java/net/Socket");
  assert.deepEqual(selfOnly.findings, []);

  // 2. thisClass is java/net/Socket WITH a member ref on thisClassIndex -> member finding emitted
  const b2 = createClassBuilder();
  const socketSelfIdx2 = b2.addClass("java/net/Socket");
  const superIdx2 = b2.addClass("java/lang/Object");
  b2.addMemberRef(10, socketSelfIdx2, b2.addNameAndType("connect", "(Ljava/net/SocketAddress;)V"));
  const selfWithMember = scanClassBytes(
    b2.build({ thisClassIdx: socketSelfIdx2, superClassIdx: superIdx2 }),
    "java/net/Socket.class",
  );
  assert.deepEqual(selfWithMember.findings, [
    {
      category: "network_io",
      className: "java/net/Socket",
      symbol: "java/net/Socket.connect",
      declaredPermissionMatched: false,
    },
  ]);

  // 3. Clean class with no sensitive CP_TAG_CLASS entries but with an ACC_NATIVE method
  const b3 = createClassBuilder();
  const nativeThisIdx = b3.addClass("org/acme/plugin/NativeBridge");
  const superIdx3 = b3.addClass("java/lang/Object");
  const nativeOnly = scanClassBytes(
    b3.build({
      thisClassIdx: nativeThisIdx,
      superClassIdx: superIdx3,
      nativeMethodName: "callNative",
    }),
    "org/acme/plugin/NativeBridge.class",
    new Set(["turboism.host.unsafe"]),
  );
  assert.deepEqual(nativeOnly.findings, [
    {
      category: "native_or_unsafe",
      className: "org/acme/plugin/NativeBridge",
      symbol: "org/acme/plugin/NativeBridge.callNative(I)V",
      declaredPermissionMatched: true,
    },
  ]);
});

test("scanJarBytecode and scanJarBytecodeAsync reuse normalized permission Sets and match field-for-field", async () => {
  const bA = createClassBuilder();
  const thisA = bA.addClass("com/acme/jar/Alpha");
  const superA = bA.addClass("java/lang/Object");
  bA.addLong(999n);
  const httpIdx = bA.addClass("java/net/http/HttpClient");
  bA.addMemberRef(10, httpIdx, bA.addNameAndType("newHttpClient", "()Ljava/net/http/HttpClient;"));

  const bB = createClassBuilder();
  const thisB = bB.addClass("com/acme/jar/Beta");
  const superB = bB.addClass("java/lang/Object");
  const scannerIdx = bB.addClass("java/util/Scanner");
  bB.addMemberRef(10, scannerIdx, bB.addNameAndType("<init>", "(Ljava/nio/file/Path;)V"));

  const jarBytes = makeZip([
    {
      name: "com/acme/jar/Alpha.class",
      data: bA.build({ thisClassIdx: thisA, superClassIdx: superA }),
      method: 8,
    },
    {
      name: "com/acme/jar/Beta.class",
      data: bB.build({ thisClassIdx: thisB, superClassIdx: superB }),
      method: 8,
    },
  ]);

  const arrayPerms = [{ id: "  turboism.network.fetch  " }, "turboism.file.read"];
  const setPerms = new Set(["turboism.network.fetch", "turboism.file.read"]);

  const syncFromArray = scanJarBytecode(jarBytes, arrayPerms);
  const syncFromSet = scanJarBytecode(jarBytes, setPerms);
  const asyncFromArray = await scanJarBytecodeAsync(jarBytes, arrayPerms);
  const asyncFromSet = await scanJarBytecodeAsync(jarBytes, setPerms);

  assert.deepEqual(syncFromSet, syncFromArray);
  assert.deepEqual(asyncFromArray, syncFromArray);
  assert.deepEqual(asyncFromSet, syncFromArray);
  assert.equal(syncFromArray.scannedClassCount, 2);
  assert.deepEqual(syncFromArray.undeclaredCapabilities, []);
  assert.equal(syncFromArray.riskLevel, "medium");
});
