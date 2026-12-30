import type { NextRequest } from "next/server";
import { resolveVisiblePluginRelease } from "@/lib/directory";
import { serveRenderedVersionedDoc } from "@/lib/versioned-doc-http.mjs";

export const dynamic = "force-dynamic";

export function GET(request: NextRequest): Promise<Response> {
  return serveRenderedVersionedDoc(request, { resolveRelease: resolveVisiblePluginRelease }, false);
}

export function HEAD(request: NextRequest): Promise<Response> {
  return serveRenderedVersionedDoc(request, { resolveRelease: resolveVisiblePluginRelease }, true);
}
