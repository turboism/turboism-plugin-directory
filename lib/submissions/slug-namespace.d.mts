export const OFFICIAL_PUBLISHER_SLUG: "turboism";
export function resolvePluginPublisherSlug(
  plugin: { trust?: string },
  verifiedOwnerLogin?: string | null,
): string | null;
export function buildPublisherProfilePath(publisherSlug: string): string;
export function buildNamespacedThirdPartySlug(ownerLogin: string, rawSlug: string): string;
export function resolvePluginPublicRoutePath(
  plugin: { slug: string; trust?: string },
  verifiedOwnerLogin?: string | null,
): string;
