import type { NextRequest } from "next/server";
import { handleGetDirectoryPage } from "@/lib/directory";

export const dynamic = "force-dynamic";

export function GET(request: NextRequest): Promise<Response> {
  return handleGetDirectoryPage(request);
}
