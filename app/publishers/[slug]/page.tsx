import { cache, Suspense } from "react";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { PublisherProfileView } from "@/components/publisher-profile-view";
import { DirectoryLoadingSkeleton } from "@/components/route-loading-skeleton";
import { getDirectoryPublishers, getLivePublisherProfile } from "@/lib/directory";
import { loadFrameworkChannelHeads } from "@/lib/framework-channels.mjs";
import { prefetchPluginMedia, prefetchPluginMetrics } from "@/lib/storage/neon-store.mjs";
import {
  BASE_PATH,
  SHORT_SITE_NAME,
  SITE_NAME,
  SITE_ORIGIN,
  buildPublisherJsonLd,
  buildPublisherRssAlternates,
  serializeJsonLd,
} from "@/lib/seo";

type PublisherRouteParams = { slug: string };

export const dynamicParams = true;
export const revalidate = 60;

export function generateStaticParams(): PublisherRouteParams[] {
  return getDirectoryPublishers().map((publisher) => ({ slug: publisher.slug }));
}

const getCachedLivePublisherProfile = cache((slug: string) => getLivePublisherProfile(slug));

function toAbsoluteMediaUrl(url: string): string {
  if (url.startsWith("https://")) return url;
  return `${SITE_ORIGIN}${url.startsWith("/") ? url : `/${url}`}`;
}

function buildPublisherMetaDescription(
  kind: "official" | "verified-creator",
  displayName: string,
  verifiedOwnerLogin: string | null,
  pluginCount: number,
): string {
  const countLabel = pluginCount === 1 ? "1 plugin" : `${pluginCount} plugins`;
  if (kind === "official") {
    return `Official Turboism plugins maintained by the ${displayName} team (${countLabel}).`;
  }
  const handle = verifiedOwnerLogin ? ` (@${verifiedOwnerLogin})` : "";
  return `Turboism plugins published by ${displayName}${handle} (${countLabel}).`;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<PublisherRouteParams>;
}): Promise<Metadata> {
  const { slug } = await params;
  const resolved = await getCachedLivePublisherProfile(slug);
  if (!resolved) return {};

  const { profile } = resolved;
  const canonicalPath = `${BASE_PATH}/publishers/${encodeURIComponent(profile.slug)}`;
  const pageTitle =
    profile.kind === "official"
      ? `${profile.displayName} Official`
      : profile.verifiedOwnerLogin
        ? `${profile.displayName} (@${profile.verifiedOwnerLogin})`
        : profile.displayName;
  const displayTitle = `${pageTitle} · ${SHORT_SITE_NAME}`;
  const description = buildPublisherMetaDescription(
    profile.kind,
    profile.displayName,
    profile.verifiedOwnerLogin,
    profile.metrics.pluginCount,
  );
  const primaryCover = profile.plugins.find((plugin) => plugin.cover)?.cover ?? null;
  const primaryImageUrl = primaryCover ? toAbsoluteMediaUrl(primaryCover.url) : null;

  return {
    title: pageTitle,
    description,
    alternates: {
      canonical: canonicalPath,
      types: buildPublisherRssAlternates(profile.slug, profile.displayName),
    },
    openGraph: {
      type: "profile",
      siteName: SITE_NAME,
      title: displayTitle,
      description,
      url: `${SITE_ORIGIN}${canonicalPath}`,
      ...(primaryCover && primaryImageUrl
        ? {
            images: [
              {
                url: primaryImageUrl,
                width: primaryCover.width,
                height: primaryCover.height,
                alt: primaryCover.altText || profile.displayName,
              },
            ],
          }
        : {}),
    },
    twitter: {
      card: primaryImageUrl ? "summary_large_image" : "summary",
      title: displayTitle,
      description,
      ...(primaryImageUrl ? { images: [primaryImageUrl] } : {}),
    },
  };
}

export default async function PublisherProfilePage({
  params,
}: {
  params: Promise<PublisherRouteParams>;
}) {
  const frameworkChannelsPromise = loadFrameworkChannelHeads();
  prefetchPluginMetrics();
  prefetchPluginMedia();

  const { slug } = await params;
  const resolved = await getCachedLivePublisherProfile(slug);
  if (!resolved) {
    void frameworkChannelsPromise.catch(() => {});
    notFound();
  }

  const frameworkChannels = await frameworkChannelsPromise;
  const { profile, pluginMetrics } = resolved;
  const canonicalPath = `${BASE_PATH}/publishers/${encodeURIComponent(profile.slug)}`;
  const description = buildPublisherMetaDescription(
    profile.kind,
    profile.displayName,
    profile.verifiedOwnerLogin,
    profile.metrics.pluginCount,
  );
  const publisherJsonLd = serializeJsonLd(
    buildPublisherJsonLd({
      displayName: profile.displayName,
      description,
      canonicalPath,
      kind: profile.kind,
      githubUrl: profile.githubUrl,
      verifiedOwnerLogin: profile.verifiedOwnerLogin,
      aliases: profile.aliases,
    }),
  );

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: publisherJsonLd }} />
      <Suspense fallback={<DirectoryLoadingSkeleton variant="route" />}>
        <PublisherProfileView
          profile={profile}
          frameworkChannels={frameworkChannels}
          initialMetrics={pluginMetrics}
        />
      </Suspense>
    </>
  );
}
