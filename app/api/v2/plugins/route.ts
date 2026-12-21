import type { NextRequest } from "next/server";
import { serveLiveSearch } from "@/lib/catalog-v2/http.mjs";

// Discovery-only search endpoint (contract 6). Reads the same verified catalog
// bytes the complete catalog endpoint serves.
export const dynamic = "force-dynamic";

export function GET(request: NextRequest): Promise<Response> {
  return serveLiveSearch(request, {}, false);
}

export function HEAD(request: NextRequest): Promise<Response> {
  return serveLiveSearch(request, {}, true);
}
