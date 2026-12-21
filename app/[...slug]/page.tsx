import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { PluginDetailView } from "@/components/directory-browser";
import {
  getDirectoryPlugins,
  getLivePluginDetail,
  getLivePluginDetailByOwnerAndSlug,
  getPluginReadmes,
  getThirdPartyOwnerSlugParams,
} from "@/lib/directory";
import { loadFrameworkChannelHeads } from "@/lib/framework-channels.mjs";
import { loadPluginMetricsMap } from "@/lib/storage/neon-store.mjs";
import { resolvePluginPublicRoutePath } from "@/lib/submissions/slug-namespace.mjs";

type PluginRouteParams = { slug: string[] };

export const dynamicParams = true;
export const revalidate = 60;

export function generateStaticParams(): PluginRouteParams[] {
  return [
    ...getDirectoryPlugins().map((plugin) => ({ slug: [plugin.slug] })),
    ...getThirdPartyOwnerSlugParams().map((param) => ({ slug: [param.owner, param.slug] })),
  ];
}

function resolveDetail(segments: string[]) {
  if (segments.length === 1) return getLivePluginDetail(segments[0]);
  if (segments.length === 2) return getLivePluginDetailByOwnerAndSlug(segments[0], segments[1]);
  return Promise.resolve(null);
}

export async function generateMetadata({
  params,
}: {
  params: Promise<PluginRouteParams>;
}): Promise<Metadata> {
  const { slug } = await params;
  const segments = Array.isArray(slug) ? slug : [];
  const detail = await resolveDetail(segments);
  if (!detail) return {};
  const canonicalPath =
    segments.length === 1
      ? `/plugins/${detail.plugin.slug}`
      : `/plugins${resolvePluginPublicRoutePath(detail.plugin, detail.verifiedOwnerLogin ?? segments[0])}`;
  return {
    title: detail.plugin.name,
    description: detail.plugin.summary,
    alternates: { canonical: canonicalPath },
  };
}

export default async function PluginDetailPage({
  params,
}: {
  params: Promise<PluginRouteParams>;
}) {
  const { slug } = await params;
  const segments = Array.isArray(slug) ? slug : [];
  const detail = await resolveDetail(segments);
  if (!detail) notFound();

  const { plugin, readmeBasePath, dependencyPlugins, verifiedOwnerLogin } = detail;
  const [frameworkChannels, metricsMap] = await Promise.all([
    loadFrameworkChannelHeads(),
    loadPluginMetricsMap().catch(() => ({} as Record<string, { downloads: number; likes: number }>)),
  ]);
  const readmes = getPluginReadmes(plugin.id, plugin.recommendedVersion);
  const initialMetric = metricsMap[plugin.id] ?? { downloads: 0, likes: 0 };

  return (
    <PluginDetailView
      plugin={plugin}
      readmes={readmes}
      frameworkChannels={frameworkChannels}
      readmeBasePath={readmeBasePath}
      dependencyPlugins={dependencyPlugins}
      verifiedOwnerLogin={verifiedOwnerLogin}
      initialMetric={initialMetric}
    />
  );
}
