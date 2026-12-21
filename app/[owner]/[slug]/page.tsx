import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { PluginDetailView } from "@/components/directory-browser";
import {
  getPluginDetailByOwnerAndSlug,
  getPluginReadmes,
  getThirdPartyOwnerSlugParams,
} from "@/lib/directory";
import { loadFrameworkChannelHeads } from "@/lib/framework-channels.mjs";
import { resolvePluginPublicRoutePath } from "@/lib/submissions/slug-namespace.mjs";

export const dynamicParams = true;

export function generateStaticParams() {
  return getThirdPartyOwnerSlugParams();
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ owner: string; slug: string }>;
}): Promise<Metadata> {
  const { owner, slug } = await params;
  const detail = getPluginDetailByOwnerAndSlug(owner, slug);
  if (!detail) return {};
  const publicPath = resolvePluginPublicRoutePath(detail.plugin, detail.verifiedOwnerLogin ?? owner);
  return {
    title: detail.plugin.name,
    description: detail.plugin.summary,
    alternates: { canonical: `/plugins${publicPath}` },
  };
}

export default async function NamespacedPluginDetailPage({
  params,
}: {
  params: Promise<{ owner: string; slug: string }>;
}) {
  const { owner, slug } = await params;
  const detail = getPluginDetailByOwnerAndSlug(owner, slug);
  if (!detail) notFound();

  const { plugin, readmeBasePath, dependencyPlugins, verifiedOwnerLogin } = detail;
  const frameworkChannels = await loadFrameworkChannelHeads();
  const readmes = getPluginReadmes(plugin.id, plugin.recommendedVersion);

  return (
    <PluginDetailView
      plugin={plugin}
      readmes={readmes}
      frameworkChannels={frameworkChannels}
      readmeBasePath={readmeBasePath}
      dependencyPlugins={dependencyPlugins}
      verifiedOwnerLogin={verifiedOwnerLogin}
    />
  );
}
