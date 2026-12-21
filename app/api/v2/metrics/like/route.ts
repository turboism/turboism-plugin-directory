import type { NextRequest } from "next/server";
import { handleMetricsOptions, handleTogglePluginLike } from "@/lib/metrics/http.mjs";

export const dynamic = "force-dynamic";

export function POST(request: NextRequest): Promise<Response> {
  return handleTogglePluginLike(request);
}

export function OPTIONS(): Response {
  return handleMetricsOptions();
}
