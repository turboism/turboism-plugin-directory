export function buildNamespacedThirdPartySlug(ownerLogin: string, rawSlug: string): string;
export function resolvePluginPublicRoutePath(
  plugin: { slug: string; trust?: string },
  verifiedOwnerLogin?: string | null,
): string;
