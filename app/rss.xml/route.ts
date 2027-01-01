import { getLiveDirectoryListingPlugins } from "@/lib/directory";
import { createDirectoryRssResponse, createDirectoryRssUnavailableResponse } from "@/lib/rss";

export const dynamic = "force-dynamic";

async function serveDirectoryRss(request: Request, headOnly: boolean): Promise<Response> {
  try {
    const plugins = await getLiveDirectoryListingPlugins();
    return createDirectoryRssResponse(request, plugins, { headOnly });
  } catch {
    return createDirectoryRssUnavailableResponse(headOnly);
  }
}

export function GET(request: Request): Promise<Response> {
  return serveDirectoryRss(request, false);
}

export function HEAD(request: Request): Promise<Response> {
  return serveDirectoryRss(request, true);
}
