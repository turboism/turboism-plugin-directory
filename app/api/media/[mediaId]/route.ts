import type { NextRequest } from "next/server";
import { handleMediaServe } from "@/lib/submissions/http.mjs";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ mediaId: string }> },
): Promise<Response> {
  const { mediaId } = await context.params;
  return handleMediaServe(request, mediaId);
}
