import type { NextRequest } from "next/server";
import { handleGetPluginMetrics, handleMetricsOptions } from "@/lib/metrics/http.mjs";

export const dynamic = "force-dynamic";

export function GET(request: NextRequest): Promise<Response> {
  return handleGetPluginMetrics(request);
}

export function OPTIONS(): Response {
  return handleMetricsOptions();
}
