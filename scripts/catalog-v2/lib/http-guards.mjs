// Shared zero-dependency CLI flag, SSRF host allowlist, GitHub release URL validation,
// and bounded HTTP response helpers for scripts/catalog-v2/ (Node 22 built-ins only).

export const DEFAULT_API_URL = "https://api.github.com";
export const DEFAULT_ASSET_BASE = "https://github.com";
export const GITHUB_UPLOAD_HOST = "uploads.github.com";

export function fail(message) {
  const error = new Error(message);
  error.exited = true;
  throw error;
}

export function usageError(message) {
  const error = new Error(message);
  error.usage = true;
  throw error;
}

export function parseFlags(argv, { strings = [], booleans = [] } = {}) {
  const flags = {};
  const known = new Set([...strings, ...booleans]);
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith("--")) usageError(`unexpected positional argument "${arg}"`);
    const name = arg.slice(2);
    if (!known.has(name)) usageError(`unknown flag --${name}`);
    if (booleans.includes(name)) {
      flags[name] = true;
    } else {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--"))
        usageError(`flag --${name} requires a value`);
      flags[name] = value;
      i += 1;
    }
  }
  return flags;
}

export function requireFlag(flags, name, { requireString = false } = {}) {
  const val = flags[name];
  if (requireString) {
    if (typeof val !== "string" || val.length === 0) usageError(`missing required flag --${name}`);
  } else if (val === undefined || val === null || val === "") {
    usageError(`missing required flag --${name}`);
  }
  return val;
}

export function allowedRequestHosts(...values) {
  const hosts = new Set();
  let allowHttp = false;
  for (const value of values) {
    let parsed;
    try {
      parsed = new URL(value);
    } catch {
      usageError(`network base URL ${JSON.stringify(value)} must be absolute`);
    }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      usageError(`network base URL ${JSON.stringify(value)} must use HTTP or HTTPS`);
    }
    if (parsed.username !== "" || parsed.password !== "") {
      usageError(`network base URL ${JSON.stringify(value)} must not contain credentials`);
    }
    if (
      parsed.protocol === "http:" &&
      parsed.hostname !== "127.0.0.1" &&
      parsed.hostname !== "localhost"
    ) {
      usageError(
        `network base URL ${JSON.stringify(value)} may use HTTP only for a local test endpoint`,
      );
    }
    hosts.add(parsed.host);
    if (parsed.protocol === "http:") allowHttp = true;
  }
  return { hosts, allowHttp };
}

export function uploadTarget(
  uploadUrlTemplate,
  owner,
  repository,
  assetName,
  apiUrl,
  {
    defaultApiUrl = DEFAULT_API_URL,
    githubUploadHost = GITHUB_UPLOAD_HOST,
    invalidEndpointLabel = "valid https upload endpoint",
  } = {},
) {
  if (typeof uploadUrlTemplate !== "string" || uploadUrlTemplate.length === 0) {
    fail("release response is missing upload_url");
  }
  const template = uploadUrlTemplate.replace(/\{[^}]*\}$/, "");
  let parsed;
  try {
    parsed = new URL(template);
  } catch {
    parsed = null;
  }
  // Production requires https; local test stubs (http api-url) may use http.
  const apiIsHttp = typeof apiUrl === "string" && apiUrl.startsWith("http://");
  const expectedPrefix = `/repos/${owner}/${repository}/releases/`;
  if (
    parsed === null ||
    (parsed.protocol !== "https:" && !(apiIsHttp && parsed.protocol === "http:")) ||
    !parsed.pathname.startsWith(expectedPrefix) ||
    !parsed.pathname.endsWith("/assets")
  ) {
    fail(`release upload_url "${uploadUrlTemplate}" is not a ${invalidEndpointLabel}`);
  }
  const expectedHost = apiUrl === defaultApiUrl ? githubUploadHost : new URL(apiUrl).host;
  if (parsed.host !== expectedHost || parsed.username !== "" || parsed.password !== "") {
    fail(
      `release upload_url host "${parsed.host}" is not the approved upload host "${expectedHost}"`,
    );
  }
  return `${template}?name=${encodeURIComponent(assetName)}`;
}

export function downloadTarget(
  url,
  assetBase,
  { defaultAssetBase = DEFAULT_ASSET_BASE, allowAlreadyRemapped = false } = {},
) {
  if (assetBase === defaultAssetBase) return url;
  if (allowAlreadyRemapped && (url.startsWith(`${assetBase}/`) || url === assetBase)) return url;
  if (!url.startsWith(`${defaultAssetBase}/`)) fail(`cannot remap download URL ${url}`);
  return assetBase + url.slice(defaultAssetBase.length);
}

const DEFAULT_BOUNDED_READ_MESSAGES = {
  invalidContentLength: (url) => `response from ${url} has an invalid Content-Length`,
  declaredExceedsCap: (declared, cap, url) =>
    `download from ${url} declares ${declared} bytes, exceeding the ${cap}-byte cap`,
  missingBody: (url) => `response body is missing for ${url}`,
  streamExceedsCap: (cap, url) => `download from ${url} exceeded the ${cap}-byte cap`,
  streamFailed: (url, error) => `download from ${url} failed mid-stream: ${error.message}`,
};

export async function readResponseBounded(
  response,
  cap,
  url,
  { allowNullBody = true, wrapStreamError = true, messages = {} } = {},
) {
  const fmt = { ...DEFAULT_BOUNDED_READ_MESSAGES, ...messages };
  const declaredText = response.headers.get("content-length");
  if (declaredText !== null) {
    const declared = Number(declaredText);
    if (!Number.isSafeInteger(declared) || declared < 0) {
      await response.body?.cancel().catch(() => {});
      fail(fmt.invalidContentLength(url));
    }
    if (declared > cap) {
      await response.body?.cancel().catch(() => {});
      fail(fmt.declaredExceedsCap(declared, cap, url));
    }
  }
  if (!response.body) {
    if (allowNullBody) return Buffer.alloc(0);
    fail(fmt.missingBody(url));
  }
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      let chunk;
      try {
        chunk = await reader.read();
      } catch (error) {
        if (wrapStreamError) {
          fail(fmt.streamFailed(url, error));
        }
        throw error;
      }
      if (chunk.done) break;
      total += chunk.value.byteLength;
      if (total > cap) {
        fail(fmt.streamExceedsCap(cap, url));
      }
      chunks.push(Buffer.from(chunk.value));
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  }
  return Buffer.concat(chunks, total);
}

export async function fetchBounded(
  url,
  cap,
  {
    fetchImpl = fetch,
    fetchOptions,
    formatStatusError = (response, targetUrl) =>
      `download failed: ${response.status} ${response.statusText} for ${targetUrl}`,
    readOptions,
    ...restFetchOptions
  } = {},
) {
  const response = await fetchImpl(url, fetchOptions ?? restFetchOptions);
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    fail(formatStatusError(response, url));
  }
  return readResponseBounded(response, cap, url, readOptions);
}
