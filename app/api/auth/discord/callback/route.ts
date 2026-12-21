import type { NextRequest } from "next/server";
import { handleAuthDiscordCallback } from "@/lib/submissions/http.mjs";

export const dynamic = "force-dynamic";

export function GET(request: NextRequest): Promise<Response> {
  return handleAuthDiscordCallback(request);
}
