import type { NextRequest } from "next/server";
import { serveLiveSignature } from "@/lib/catalog-v2/http.mjs";

// Read-only detached-signature envelope endpoint (contract 3). Prefers the
// verified Neon snapshot when configured and falls back to public/api/v2/.
export const dynamic = "force-dynamic";

export function GET(request: NextRequest): Promise<Response> {
  return serveLiveSignature(request, {}, false);
}

export function HEAD(request: NextRequest): Promise<Response> {
  return serveLiveSignature(request, {}, true);
}
