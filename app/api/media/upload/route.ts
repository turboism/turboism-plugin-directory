import type { NextRequest } from "next/server";
import { handleMediaUpload } from "@/lib/submissions/http.mjs";

export const dynamic = "force-dynamic";

export function POST(request: NextRequest): Promise<Response> {
  return handleMediaUpload(request);
}
