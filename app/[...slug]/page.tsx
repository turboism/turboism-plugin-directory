import { cache } from "react";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { PluginDetailView } from "@/components/plugin-detail-view";
import {
  getDirectoryPlugins,
  getLivePluginDetail,
  getLivePluginDetailByOwnerAndSlug,
  getPluginChangelogs,
  getPluginReadmes,
  getThirdPartyOwnerSlugParams,
} from "@/lib/directory";
import { loadFrameworkChannelHeads } from "@/lib/framework-channels.mjs";
import { loadPluginMetrics, prefetchPluginMetrics } from "@/lib/storage/neon-store.mjs";
import { resolvePluginPublicRoutePath } from "@/lib/submissions/slug-namespace.mjs";
import {
  BASE_PATH,
  SHORT_SITE_NAME,
  SITE_NAME,
  SITE_ORIGIN,
  buildPluginJsonLd,
  serializeJsonLd,
} from "@/lib/seo";

type PluginRouteParams = { slug: string[] };

export const dynamicParams = true;
export const revalidate = 60;

export function generateStaticParams(): PluginRouteParams[] {
  return [
    ...getDirectoryPlugins().map((plugin) => ({ slug: [plugin.slug] })),
    ...getThirdPartyOwnerSlugParams().map((param) => ({ slug: [param.owner, param.slug] })),
  ];
}

const getCachedLivePluginDetail = cache((slug: string) => getLivePluginDetail(slug));

const getCachedLivePluginDetailByOwnerAndSlug = cache((owner: string, slug: string) =>
  getLivePluginDetailByOwnerAndSlug(owner, slug),
);

function resolveDetail(segments: string[]) {
  if (segments.length === 1) return getCachedLivePluginDetail(segments[0]);
  if (segments.length === 2)
    return getCachedLivePluginDetailByOwnerAndSlug(segments[0], segments[1]);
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
      ? `${BASE_PATH}/${detail.plugin.slug}`
      : `${BASE_PATH}${resolvePluginPublicRoutePath(detail.plugin, detail.verifiedOwnerLogin ?? segments[0])}`;
  const displayTitle = `${detail.plugin.name} · ${SHORT_SITE_NAME}`;
  return {
    title: detail.plugin.name,
    description: detail.plugin.summary,
    alternates: { canonical: canonicalPath },
    openGraph: {
      type: "website",
      siteName: SITE_NAME,
      title: displayTitle,
      description: detail.plugin.summary,
      url: `${SITE_ORIGIN}${canonicalPath}`,
    },
    twitter: {
      card: "summary",
      title: displayTitle,
      description: detail.plugin.summary,
    },
  };
}

export default async function PluginDetailPage({ params }: { params: Promise<PluginRouteParams> }) {
  const frameworkChannelsPromise = loadFrameworkChannelHeads();
  prefetchPluginMetrics();
  const { slug } = await params;
  const segments = Array.isArray(slug) ? slug : [];
  const detail = await resolveDetail(segments);
  if (!detail) {
    void frameworkChannelsPromise.catch(() => {});
    notFound();
  }

  const {
    plugin,
    generationId,
    readmeBasePath,
    changelogBasePath,
    dependencyPlugins,
    verifiedOwnerLogin,
  } = detail;
  const [frameworkChannels, initialMetric] = await Promise.all([
    frameworkChannelsPromise,
    loadPluginMetrics(plugin.id).catch(() => ({ downloads: 0, likes: 0 })),
  ]);
  const readmes = getPluginReadmes(plugin.id, plugin.recommendedVersion, { generationId });
  const changelogs = getPluginChangelogs(plugin.id, plugin.recommendedVersion, { generationId });
  const canonicalPath =
    segments.length === 1
      ? `${BASE_PATH}/${plugin.slug}`
      : `${BASE_PATH}${resolvePluginPublicRoutePath(plugin, verifiedOwnerLogin ?? segments[0])}`;
  const pluginJsonLd = serializeJsonLd(
    buildPluginJsonLd({
      name: plugin.name,
      summary: plugin.summary,
      canonicalPath,
      recommendedVersion: plugin.recommendedVersion,
    }),
  );

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: pluginJsonLd }} />
      <PluginDetailView
        plugin={plugin}
        readmes={readmes}
        changelogs={changelogs}
        frameworkChannels={frameworkChannels}
        readmeBasePath={readmeBasePath}
        changelogBasePath={changelogBasePath}
        dependencyPlugins={dependencyPlugins}
        verifiedOwnerLogin={verifiedOwnerLogin}
        initialMetric={initialMetric}
      />
    </>
  );
}
