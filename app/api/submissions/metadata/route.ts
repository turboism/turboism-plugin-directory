import { revalidatePath, revalidateTag } from "next/cache";
import type { NextRequest } from "next/server";
import { PLUGIN_VISIBILITY_CACHE_TAG, invalidateLiveDirectorySnapshotCache } from "@/lib/directory";
import { handleSubmissionsMetadata } from "@/lib/submissions/http.mjs";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest): Promise<Response> {
  const response = await handleSubmissionsMetadata(request);
  if (response.ok) {
    invalidateLiveDirectorySnapshotCache();
    revalidateTag(PLUGIN_VISIBILITY_CACHE_TAG, { expire: 0 });
    revalidatePath("/");
    revalidatePath("/[...slug]", "page");
  }
  return response;
}
