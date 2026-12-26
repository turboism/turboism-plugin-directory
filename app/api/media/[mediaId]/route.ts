import type { NextRequest } from "next/server";
import { isValidMediaId } from "@/lib/media/manifest.mjs";
import { loadPluginMediaBlob } from "@/lib/storage/neon-store.mjs";

export const dynamic = "force-dynamic";

const MEDIA_CACHE_CONTROL = "public, max-age=31536000, immutable";
const MEDIA_CSP = "default-src 'none'; sandbox";

function securityHeaders(extra?: Record<string, string>): HeadersInit {
  return {
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": MEDIA_CSP,
    ...extra,
  };
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ mediaId: string }> },
): Promise<Response> {
  const { mediaId } = await context.params;
  if (!isValidMediaId(mediaId)) {
    return new Response("Not Found", {
      status: 404,
      headers: securityHeaders({ "Cache-Control": "no-store" }),
    });
  }

  const blob = await loadPluginMediaBlob(mediaId);
  if (!blob) {
    return new Response("Not Found", {
      status: 404,
      headers: securityHeaders({ "Cache-Control": "no-store" }),
    });
  }

  const etag = `"${blob.sha256}"`;
  const ifNoneMatch = request.headers.get("if-none-match");
  if (ifNoneMatch && ifNoneMatch.split(",").some((tag) => tag.trim() === etag)) {
    return new Response(null, {
      status: 304,
      headers: securityHeaders({
        ETag: etag,
        "Cache-Control": MEDIA_CACHE_CONTROL,
      }),
    });
  }

  return new Response(new Uint8Array(blob.bytes), {
    status: 200,
    headers: securityHeaders({
      "Content-Type": blob.contentType,
      "Content-Length": String(blob.byteSize),
      ETag: etag,
      "Cache-Control": MEDIA_CACHE_CONTROL,
      "Cross-Origin-Resource-Policy": "cross-origin",
    }),
  });
}
