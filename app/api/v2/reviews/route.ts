import type { NextRequest } from "next/server";
import {
  handleDeletePluginReview,
  handleGetPluginReviews,
  handleReviewsOptions,
  handleUpsertPluginReview,
} from "@/lib/reviews/http.mjs";

export const dynamic = "force-dynamic";

export function GET(request: NextRequest): Promise<Response> {
  return handleGetPluginReviews(request);
}

export function POST(request: NextRequest): Promise<Response> {
  return handleUpsertPluginReview(request);
}

export function PUT(request: NextRequest): Promise<Response> {
  return handleUpsertPluginReview(request);
}

export function DELETE(request: NextRequest): Promise<Response> {
  return handleDeletePluginReview(request);
}

export function OPTIONS(): Response {
  return handleReviewsOptions();
}
