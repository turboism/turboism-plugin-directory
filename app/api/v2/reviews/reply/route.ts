import type { NextRequest } from "next/server";
import {
  handleDeletePluginReviewReply,
  handleReviewsOptions,
  handleUpsertPluginReviewReply,
} from "@/lib/reviews/http.mjs";

export const dynamic = "force-dynamic";

export function POST(request: NextRequest): Promise<Response> {
  return handleUpsertPluginReviewReply(request);
}

export function PUT(request: NextRequest): Promise<Response> {
  return handleUpsertPluginReviewReply(request);
}

export function DELETE(request: NextRequest): Promise<Response> {
  return handleDeletePluginReviewReply(request);
}

export function OPTIONS(): Response {
  return handleReviewsOptions();
}
