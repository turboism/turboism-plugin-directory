import { revalidatePath, revalidateTag } from "next/cache";
import type { NextRequest } from "next/server";
import {
  PLUGIN_VISIBILITY_CACHE_TAG,
  applyLocalVisibilityOverride,
} from "@/lib/directory";
import { handleSubmissionsVisibility } from "@/lib/submissions/http.mjs";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest): Promise<Response> {
  const response = await handleSubmissionsVisibility(request);
  if (response.ok) {
    try {
      const payload = (await response.clone().json()) as {
        pluginId?: unknown;
        hidden?: unknown;
      };
      if (typeof payload.pluginId === "string" && typeof payload.hidden === "boolean") {
        applyLocalVisibilityOverride(payload.pluginId, payload.hidden);
      }
    } catch {
      // Ignore body parse errors and still revalidate directory routes.
    }
    revalidateTag(PLUGIN_VISIBILITY_CACHE_TAG, { expire: 0 });
    revalidatePath("/");
    revalidatePath("/[...slug]", "page");
  }
  return response;
}
