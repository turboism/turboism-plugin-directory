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
import {
  loadPluginMetrics,
  prefetchPluginMedia,
  prefetchPluginMetrics,
} from "@/lib/storage/neon-store.mjs";
import { deriveGitRefFromReleaseUrl } from "@/lib/readme-renderer";
import { renderDefaultLocalizedDocCached } from "@/lib/rendered-doc-cache.mjs";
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

function toAbsoluteMediaUrl(url: string): string {
  if (url.startsWith("https://")) return url;
  return `${SITE_ORIGIN}${url.startsWith("/") ? url : `/${url}`}`;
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
  const primaryImage = detail.plugin.media?.cover ?? detail.plugin.media?.screenshots?.[0] ?? null;
  const primaryImageUrl = primaryImage ? toAbsoluteMediaUrl(primaryImage.url) : null;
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
      ...(primaryImage && primaryImageUrl
        ? {
            images: [
              {
                url: primaryImageUrl,
                width: primaryImage.width,
                height: primaryImage.height,
                alt: primaryImage.altText || detail.plugin.name,
              },
            ],
          }
        : {}),
    },
    twitter: {
      card: primaryImageUrl ? "summary_large_image" : "summary",
      title: displayTitle,
      description: detail.plugin.summary,
      ...(primaryImageUrl ? { images: [primaryImageUrl] } : {}),
    },
  };
}

export default async function PluginDetailPage({ params }: { params: Promise<PluginRouteParams> }) {
  const frameworkChannelsPromise = loadFrameworkChannelHeads();
  prefetchPluginMetrics();
  prefetchPluginMedia();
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
    dependencyPlugins,
    verifiedOwnerLogin,
    sameAuthorPlugins,
    relatedPlugins,
  } = detail;
  const [frameworkChannels, initialMetric] = await Promise.all([
    frameworkChannelsPromise,
    loadPluginMetrics(plugin.id).catch(() => ({ downloads: 0, likes: 0 })),
  ]);
  const readmes = getPluginReadmes(plugin.id, plugin.recommendedVersion, { generationId });
  const changelogs = getPluginChangelogs(plugin.id, plugin.recommendedVersion, { generationId });
  const recommendedRelease =
    plugin.releases.find((release) => release.version === plugin.recommendedVersion) ??
    plugin.releases[0];
  const recommendedGitRef = deriveGitRefFromReleaseUrl(
    plugin.repository,
    recommendedRelease?.releaseUrl,
    recommendedRelease?.sourceRevision,
  );
  const readmesHtml = renderDefaultLocalizedDocCached({
    docs: readmes,
    generationId,
    kind: "readme",
    pluginId: plugin.id,
    version: plugin.recommendedVersion,
    idPrefix: "readme-",
    repository: plugin.repository,
    gitRef: recommendedGitRef,
  });
  const changelogsHtml = renderDefaultLocalizedDocCached({
    docs: changelogs,
    generationId,
    kind: "changelog",
    pluginId: plugin.id,
    version: plugin.recommendedVersion,
    idPrefix: "changelog-",
    repository: plugin.repository,
    gitRef: recommendedGitRef,
  });
  const canonicalPath =
    segments.length === 1
      ? `${BASE_PATH}/${plugin.slug}`
      : `${BASE_PATH}${resolvePluginPublicRoutePath(plugin, verifiedOwnerLogin ?? segments[0])}`;
  const primaryMediaImage = plugin.media?.cover ?? plugin.media?.screenshots?.[0] ?? null;
  const screenshotUrls = (plugin.media?.screenshots ?? []).map((item) =>
    toAbsoluteMediaUrl(item.url),
  );
  const pluginJsonLd = serializeJsonLd(
    buildPluginJsonLd({
      name: plugin.name,
      summary: plugin.summary,
      canonicalPath,
      recommendedVersion: plugin.recommendedVersion,
      ...(primaryMediaImage ? { image: toAbsoluteMediaUrl(primaryMediaImage.url) } : {}),
      ...(screenshotUrls.length > 0 ? { screenshots: screenshotUrls } : {}),
    }),
  );

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: pluginJsonLd }} />
      <PluginDetailView
        plugin={plugin}
        canonicalPath={canonicalPath}
        readmesHtml={readmesHtml}
        changelogsHtml={changelogsHtml}
        generationId={generationId}
        frameworkChannels={frameworkChannels}
        dependencyPlugins={dependencyPlugins}
        verifiedOwnerLogin={verifiedOwnerLogin}
        initialMetric={initialMetric}
        sameAuthorPlugins={sameAuthorPlugins}
        relatedPlugins={relatedPlugins}
      />
    </>
  );
}
