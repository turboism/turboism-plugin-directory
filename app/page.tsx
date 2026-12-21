import { Suspense } from "react";
import { DirectoryBrowser } from "@/components/directory-browser";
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
    <Suspense fallback={<div className="container mx-auto px-4 pt-24 min-h-screen" />}>
      <DirectoryBrowser
        plugins={plugins}
        frameworkChannels={frameworkChannels}
        initialMetrics={initialMetrics}
      />
    </Suspense>
  );
}
