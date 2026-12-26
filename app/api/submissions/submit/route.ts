import { revalidatePath, revalidateTag } from "next/cache";
import { after, type NextRequest } from "next/server";
import { PLUGIN_VISIBILITY_CACHE_TAG, invalidateLiveDirectorySnapshotCache } from "@/lib/directory";
import { handleSubmissionsSubmit } from "@/lib/submissions/http.mjs";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest): Promise<Response> {
  const response = await handleSubmissionsSubmit(request, {
    scheduleAfter: (task) => after(task),
  });
  if (response.ok) {
    invalidateLiveDirectorySnapshotCache();
    revalidateTag(PLUGIN_VISIBILITY_CACHE_TAG, { expire: 0 });
    revalidatePath("/");
    revalidatePath("/[...slug]", "page");
  }
  return response;
}
