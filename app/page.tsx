import { Suspense } from "react";
import { DirectoryBrowser } from "@/components/directory-browser";
import { DirectoryLoadingSkeleton } from "@/components/route-loading-skeleton";
import { getLiveDirectoryPage } from "@/lib/directory";
import { loadFrameworkChannelHeads } from "@/lib/framework-channels.mjs";

export const revalidate = 60;

export default async function HomePage() {
  const [frameworkChannels, initialPage] = await Promise.all([
    loadFrameworkChannelHeads(),
    getLiveDirectoryPage(),
  ]);
  return (
    <Suspense fallback={<DirectoryLoadingSkeleton />}>
      <DirectoryBrowser initialPage={initialPage} frameworkChannels={frameworkChannels} />
    </Suspense>
  );
}
