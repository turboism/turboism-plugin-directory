import { Suspense } from "react";
import { DirectoryBrowser } from "@/components/directory-browser";
import { DirectoryLoadingSkeleton } from "@/components/route-loading-skeleton";
import { getLiveDirectoryListingPlugins } from "@/lib/directory";
import { loadFrameworkChannelHeads } from "@/lib/framework-channels.mjs";
import { loadPluginMetricsMap } from "@/lib/storage/neon-store.mjs";

export const revalidate = 60;

export default async function HomePage() {
  const [frameworkChannels, plugins, initialMetrics] = await Promise.all([
    loadFrameworkChannelHeads(),
    getLiveDirectoryListingPlugins(),
    loadPluginMetricsMap().catch(() => ({})),
  ]);
  return (
    <Suspense fallback={<DirectoryLoadingSkeleton />}>
      <DirectoryBrowser
        plugins={plugins}
        frameworkChannels={frameworkChannels}
        initialMetrics={initialMetrics}
      />
    </Suspense>
  );
}
