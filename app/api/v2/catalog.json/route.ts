import type { NextRequest } from "next/server";
import { serveLiveCatalog } from "@/lib/catalog-v2/http.mjs";

// Read-only complete catalog endpoint (contract 3). Prefers the verified Neon
// snapshot when configured and falls back to public/api/v2/, failing closed
// with 503 catalog_unavailable if neither is available.
export const dynamic = "force-dynamic";

export function GET(request: NextRequest): Promise<Response> {
  return serveLiveCatalog(request, {}, false);
}

export function HEAD(request: NextRequest): Promise<Response> {
  return serveLiveCatalog(request, {}, true);
}
