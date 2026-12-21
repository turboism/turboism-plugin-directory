import { Suspense } from "react";
import { DirectoryBrowser } from "@/components/directory-browser";
import { getLiveDirectoryListingPlugins } from "@/lib/directory";
import { loadFrameworkChannelHeads } from "@/lib/framework-channels.mjs";

export const revalidate = 60;

export default async function HomePage() {
  const [frameworkChannels, plugins] = await Promise.all([
    loadFrameworkChannelHeads(),
    getLiveDirectoryListingPlugins(),
  ]);
  return (
    <Suspense fallback={<div className="container mx-auto px-4 pt-24 min-h-screen" />}>
      <DirectoryBrowser plugins={plugins} frameworkChannels={frameworkChannels} />
    </Suspense>
  );
}
