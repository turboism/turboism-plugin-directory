const PLUGIN_ID_PATTERN = /^[a-zA-Z0-9._-]{1,128}$/;

/**
 * Builds a validated `turboism://plugin/<pluginId>` deep-link URI for one-click desktop handoff.
 * Returns `null` if the plugin identifier does not match strict `[a-zA-Z0-9._-]+` syntax or
 * contains path-traversal dot sequences.
 */
export function buildTurboismPluginUri(pluginId: string): string | null {
  if (typeof pluginId !== "string") {
    return null;
  }
  const trimmed = pluginId.trim();
  if (
    !PLUGIN_ID_PATTERN.test(trimmed) ||
    trimmed === "." ||
    trimmed === ".." ||
    trimmed.includes("..")
  ) {
    return null;
  }
  return `turboism://plugin/${trimmed}`;
}
