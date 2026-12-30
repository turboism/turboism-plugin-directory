import type { NextRequest } from "next/server";
import {
  handleGetAuthorProfile,
  handleUpsertAuthorProfile,
} from "@/lib/profile/author-profile.mjs";

export const dynamic = "force-dynamic";

export function GET(request: NextRequest): Promise<Response> {
  return handleGetAuthorProfile(request);
}

export function PUT(request: NextRequest): Promise<Response> {
  return handleUpsertAuthorProfile(request);
}

export function POST(request: NextRequest): Promise<Response> {
  return handleUpsertAuthorProfile(request);
}
