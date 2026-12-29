// Pure browser- and Node-safe author-namespaced slug helpers (zero Node core imports).

export const OFFICIAL_PUBLISHER_SLUG = "turboism";

/**
 * Resolves the canonical public publisher slug for a plugin.
 * Official plugins map to `"turboism"`; verified third-party plugins map to their canonical GitHub `ownerLogin`.
 * @param {{ trust?: string }} plugin
 * @param {string | null | undefined} verifiedOwnerLogin
 * @returns {string | null}
 */
export function resolvePluginPublisherSlug(plugin, verifiedOwnerLogin) {
  if (plugin?.trust === "official") {
    return OFFICIAL_PUBLISHER_SLUG;
  }
  const trimmed = typeof verifiedOwnerLogin === "string" ? verifiedOwnerLogin.trim() : "";
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Builds the canonical app-relative path for a publisher public profile page.
 * @param {string} publisherSlug
 * @returns {string}
 */
export function buildPublisherProfilePath(publisherSlug) {
  const trimmed = String(publisherSlug ?? "").trim();
  return `/publishers/${encodeURIComponent(trimmed)}`;
}

/**
 * Normalizes a GitHub login into a lowercase kebab-case namespace prefix (`a-z0-9-`),
 * then builds an author-namespaced Catalog v2 slug (`<author>-<localSlug>`) so two distinct
 * authors (`authorA/pluginX` and `authorB/pluginX`) never collide.
 * @param {string} ownerLogin
 * @param {string} rawSlug
 * @returns {string}
 */
export function buildNamespacedThirdPartySlug(ownerLogin, rawSlug) {
  const cleanLogin = String(ownerLogin ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  let localPart = String(rawSlug ?? "")
    .trim()
    .toLowerCase();
  if (localPart.includes("/")) {
    const slashIdx = localPart.indexOf("/");
    const left = localPart
      .slice(0, slashIdx)
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/^-+|-+$/g, "");
    const right = localPart.slice(slashIdx + 1);
    if (!left || left === cleanLogin) {
      localPart = right;
    } else {
      localPart = `${left}-${right}`;
    }
  }
  localPart = localPart.replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
  if (!cleanLogin) return localPart;
  if (localPart.startsWith(`${cleanLogin}-`) && localPart.length > cleanLogin.length + 1) {
    return localPart;
  }
  return localPart ? `${cleanLogin}-${localPart}` : cleanLogin;
}

/**
 * Extracts the human-readable `/<ownerLogin>/<localSlug>` route path for a third-party plugin.
 * Official plugins remain at `/<slug>`.
 * @param {{ slug: string, trust?: string }} plugin
 * @param {string | null | undefined} verifiedOwnerLogin
 * @returns {string}
 */
export function resolvePluginPublicRoutePath(plugin, verifiedOwnerLogin) {
  const slug = String(plugin?.slug ?? "");
  if (!plugin || plugin.trust === "official" || !verifiedOwnerLogin) {
    return `/${slug}`;
  }
  const cleanLogin = String(verifiedOwnerLogin)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const prefix = `${cleanLogin}-`;
  const localSlug =
    slug.startsWith(prefix) && slug.length > prefix.length ? slug.slice(prefix.length) : slug;
  return `/${verifiedOwnerLogin}/${localSlug}`;
}
