import test from "node:test";
import assert from "node:assert/strict";
import {
  JSON_CONTENT_TYPE,
  MAX_PLUGIN_ID_LENGTH,
  NO_STORE_CACHE,
  RE_PLUGIN_ID,
  createJsonResponder,
  invalidPluginIdResponse,
  readBoundedJsonBody,
  requirePluginId,
  validatePluginId,
} from "../lib/http/v2-json.mjs";

test("createJsonResponder builds JSON and error responses with CORS, extraHeaders, and multiple Set-Cookie headers", async () => {
  const corsHeaders = Object.freeze({
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "X-Content-Type-Options": "nosniff",
  });
  const { jsonResponse, errorResponse } = createJsonResponder({ corsHeaders });

  const okRes = jsonResponse(
    { ok: true, count: 3 },
    201,
    { "Cache-Control": "public, s-maxage=30", Vary: "Cookie" },
    ["tb_visitor_id=abc; Path=/; HttpOnly", "tb_pref=1; Path=/"],
  );
  assert.equal(okRes.status, 201);
  assert.equal(okRes.headers.get("content-type"), JSON_CONTENT_TYPE);
  assert.equal(okRes.headers.get("cache-control"), "public, s-maxage=30");
  assert.equal(okRes.headers.get("vary"), "Cookie");
  assert.equal(okRes.headers.get("access-control-allow-origin"), "*");
  assert.equal(okRes.headers.get("x-content-type-options"), "nosniff");
  assert.deepEqual(okRes.headers.getSetCookie(), [
    "tb_visitor_id=abc; Path=/; HttpOnly",
    "tb_pref=1; Path=/",
  ]);
  assert.deepEqual(await okRes.json(), { ok: true, count: 3 });

  const errRes = errorResponse(429, "rate_limited", "Too many requests.", {
    "Retry-After": "12",
  });
  assert.equal(errRes.status, 429);
  assert.equal(errRes.headers.get("content-type"), JSON_CONTENT_TYPE);
  assert.equal(errRes.headers.get("cache-control"), NO_STORE_CACHE);
  assert.equal(errRes.headers.get("retry-after"), "12");
  assert.equal(errRes.headers.get("access-control-allow-methods"), "GET, POST, OPTIONS");
  assert.deepEqual(await errRes.json(), {
    error: { code: "rate_limited", message: "Too many requests." },
  });
});

test("validatePluginId, invalidPluginIdResponse, and requirePluginId enforce reverse-domain rules", async () => {
  assert.equal(MAX_PLUGIN_ID_LENGTH, 128);
  assert.equal(RE_PLUGIN_ID.test("dev.turboism.sample"), true);

  // Valid inputs (including whitespace trimming and exact max length)
  assert.equal(validatePluginId("dev.turboism.sample-plugin"), "dev.turboism.sample-plugin");
  assert.equal(validatePluginId("  org.example.v2.tool  "), "org.example.v2.tool");
  const exactMaxId = `a.${"b".repeat(MAX_PLUGIN_ID_LENGTH - 2)}`;
  assert.equal(exactMaxId.length, MAX_PLUGIN_ID_LENGTH);
  assert.equal(validatePluginId(exactMaxId), exactMaxId);

  // Invalid inputs
  assert.equal(validatePluginId(null), "");
  assert.equal(validatePluginId(123), "");
  assert.equal(validatePluginId(""), "");
  assert.equal(validatePluginId("   "), "");
  assert.equal(validatePluginId("single-segment"), "");
  assert.equal(validatePluginId("Dev.Turboism.Uppercase"), "");
  assert.equal(validatePluginId("dev.turboism..double-dot"), "");
  assert.equal(validatePluginId("123.numeric.start"), "");
  assert.equal(validatePluginId(`a.${"b".repeat(MAX_PLUGIN_ID_LENGTH - 1)}`), "");

  const { errorResponse } = createJsonResponder();
  const validCheck = requirePluginId(" dev.turboism.ok ", errorResponse);
  assert.deepEqual(validCheck, { ok: true, pluginId: "dev.turboism.ok" });

  const invalidCheck = requirePluginId("bad_id", errorResponse);
  assert.equal(invalidCheck.ok, false);
  assert.equal(invalidCheck.response.status, 400);
  assert.deepEqual(await invalidCheck.response.json(), {
    error: {
      code: "invalid_plugin_id",
      message: "A valid reverse-domain pluginId is required.",
    },
  });

  const customInvalidRes = invalidPluginIdResponse(
    errorResponse,
    "A valid reverse-domain pluginId query parameter is required.",
  );
  assert.equal(customInvalidRes.status, 400);
  assert.deepEqual(await customInvalidRes.json(), {
    error: {
      code: "invalid_plugin_id",
      message: "A valid reverse-domain pluginId query parameter is required.",
    },
  });
});

test("readBoundedJsonBody handles valid objects, 400/413 size limits, UTF-8 byte counts, empty/non-object/invalid JSON, and read errors", async () => {
  const makeReq = (body) =>
    new Request("https://plugins.turboism.dev/api/v2/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    });

  // Valid JSON object
  const valid = await readBoundedJsonBody(makeReq('{"pluginId":"dev.turboism.demo"}'), {
    maxBytes: 1024,
  });
  assert.deepEqual(valid, { ok: true, body: { pluginId: "dev.turboism.demo" } });

  // Oversized with tooLargeStatus: 400 (metrics contract)
  const tooLarge400 = await readBoundedJsonBody(makeReq(`{"x":"${"a".repeat(120)}"}`), {
    maxBytes: 64,
    tooLargeStatus: 400,
    tooLargeErrorMessage: "Request body must be a bounded non-empty JSON object.",
    emptyErrorMessage: "Request body must be a bounded non-empty JSON object.",
  });
  assert.deepEqual(tooLarge400, {
    ok: false,
    status: 400,
    error: "Request body must be a bounded non-empty JSON object.",
  });

  // Oversized with tooLargeStatus: 413 (reviews contract)
  const tooLarge413 = await readBoundedJsonBody(makeReq(`{"x":"${"a".repeat(120)}"}`), {
    maxBytes: 64,
    tooLargeStatus: 413,
    tooLargeErrorMessage: "Request body must not exceed 64 bytes.",
    emptyErrorMessage: "Request body must be a non-empty JSON object.",
  });
  assert.deepEqual(tooLarge413, {
    ok: false,
    status: 413,
    error: "Request body must not exceed 64 bytes.",
  });

  // Multi-byte UTF-8 characters (Chinese + emoji) counted by UTF-8 bytes, not UTF-16 code units
  const multibyteBody = JSON.stringify({ text: "插件很棒🎉".repeat(6) });
  assert.ok(multibyteBody.length < 64);
  assert.ok(Buffer.byteLength(multibyteBody, "utf8") > 64);
  const multibyteTooLarge = await readBoundedJsonBody(makeReq(multibyteBody), {
    maxBytes: 64,
    tooLargeStatus: 413,
    tooLargeErrorMessage: "Request body must not exceed 64 bytes.",
  });
  assert.deepEqual(multibyteTooLarge, {
    ok: false,
    status: 413,
    error: "Request body must not exceed 64 bytes.",
  });

  // Oversized whitespace-only body must trigger size check (413) before empty check (400)
  const oversizedWhitespace = await readBoundedJsonBody(makeReq(" ".repeat(100)), {
    maxBytes: 64,
    tooLargeStatus: 413,
    tooLargeErrorMessage: "Request body must not exceed 64 bytes.",
    emptyErrorMessage: "Request body must be a non-empty JSON object.",
  });
  assert.deepEqual(oversizedWhitespace, {
    ok: false,
    status: 413,
    error: "Request body must not exceed 64 bytes.",
  });

  // Empty and whitespace-only bodies within limit return 400 with emptyErrorMessage
  const emptyBody = await readBoundedJsonBody(makeReq("   "), {
    maxBytes: 64,
    emptyErrorMessage: "Custom empty error.",
  });
  assert.deepEqual(emptyBody, {
    ok: false,
    status: 400,
    error: "Custom empty error.",
  });

  // Invalid JSON syntax
  const invalidJson = await readBoundedJsonBody(makeReq("{not-json"), { maxBytes: 64 });
  assert.deepEqual(invalidJson, {
    ok: false,
    status: 400,
    error: "Request body is not valid JSON.",
  });

  // JSON array, null, and primitives must be rejected as non-objects
  for (const payload of ["[1,2,3]", "null", '"hello"', "42", "true"]) {
    const nonObject = await readBoundedJsonBody(makeReq(payload), { maxBytes: 64 });
    assert.deepEqual(nonObject, {
      ok: false,
      status: 400,
      error: "Request body must be a JSON object.",
    });
  }

  // request.text() rejection returns 400 with "Request body could not be read."
  const unreadableRequest = {
    async text() {
      throw new Error("stream aborted");
    },
  };
  const unreadable = await readBoundedJsonBody(unreadableRequest, { maxBytes: 64 });
  assert.deepEqual(unreadable, {
    ok: false,
    status: 400,
    error: "Request body could not be read.",
  });
});

test("readBoundedJsonBody enforces application/json Content-Type when requireJsonContentType is true", async () => {
  const makeTypedReq = (body, contentType) => {
    const headers = new Headers();
    if (contentType !== undefined) headers.set("Content-Type", contentType);
    return new Request("https://turboism.dev/plugins/api/v2/reviews", {
      method: "POST",
      headers,
      body,
    });
  };

  for (const contentType of [
    "application/json",
    "application/json; charset=utf-8",
    "APPLICATION/JSON; Charset=UTF-8",
  ]) {
    const res = await readBoundedJsonBody(makeTypedReq('{"ok":true}', contentType), {
      maxBytes: 256,
      requireJsonContentType: true,
    });
    assert.deepEqual(res, { ok: true, body: { ok: true } });
  }

  for (const contentType of [
    undefined,
    "",
    "text/plain",
    "text/plain; charset=utf-8",
    "application/x-www-form-urlencoded",
    "multipart/form-data; boundary=abc",
  ]) {
    const res = await readBoundedJsonBody(makeTypedReq('{"ok":true}', contentType), {
      maxBytes: 256,
      requireJsonContentType: true,
    });
    assert.deepEqual(res, {
      ok: false,
      status: 415,
      code: "unsupported_media_type",
      error: "Content-Type must be application/json.",
    });
  }

  // Default behavior (requireJsonContentType omitted) remains backwards-compatible
  const legacyRes = await readBoundedJsonBody(makeTypedReq('{"ok":true}', "text/plain"), {
    maxBytes: 256,
  });
  assert.deepEqual(legacyRes, { ok: true, body: { ok: true } });
});
