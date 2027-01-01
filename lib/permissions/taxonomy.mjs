// Shared zero-dependency permission taxonomy and risk-tier classification.
// Used by both submission static scanners (JVM bytecode, Python AST) and the directory UI
// so capability risk classification never drifts across layers.

export const PERMISSION_PROCESS_RUN = "turboism.process.run";
export const PERMISSION_NETWORK_FETCH = "turboism.network.fetch";
export const PERMISSION_FILE_READ = "turboism.file.read";
export const PERMISSION_FILE_WRITE = "turboism.file.write";
export const PERMISSION_HOST_UNSAFE = "turboism.host.unsafe";

export const SENSITIVE_SYSTEM_PERMISSIONS = Object.freeze([
  PERMISSION_PROCESS_RUN,
  PERMISSION_NETWORK_FETCH,
  PERMISSION_FILE_READ,
  PERMISSION_FILE_WRITE,
  PERMISSION_HOST_UNSAFE,
]);

export const PERMISSION_RISK_TIERS = Object.freeze({
  SYSTEM: "system",
  MODEL_DATA: "model_data",
  EDITOR_UI: "editor_ui",
});

export const PERMISSION_RISK_TIER_ORDER = Object.freeze([
  PERMISSION_RISK_TIERS.SYSTEM,
  PERMISSION_RISK_TIERS.MODEL_DATA,
  PERMISSION_RISK_TIERS.EDITOR_UI,
]);

const SYSTEM_TIER = PERMISSION_RISK_TIERS.SYSTEM;
const MODEL_DATA_TIER = PERMISSION_RISK_TIERS.MODEL_DATA;
const EDITOR_UI_TIER = PERMISSION_RISK_TIERS.EDITOR_UI;

/**
 * Canonical registry of all 92 known Turboism SDK permissions.
 * Synchronized with `lib/permissions/permission-ids.txt` (from
 * `Turboism/sdk/src/main/resources/dev/turboism/sdk/permission/permission-ids.txt`).
 */
export const PERMISSION_TAXONOMY = Object.freeze({
  // System access tier (5 sensitive OS/host/network/process/file capabilities)
  [PERMISSION_PROCESS_RUN]: Object.freeze({ riskTier: SYSTEM_TIER, namespaceKey: "process" }),
  [PERMISSION_NETWORK_FETCH]: Object.freeze({ riskTier: SYSTEM_TIER, namespaceKey: "network" }),
  [PERMISSION_FILE_READ]: Object.freeze({ riskTier: SYSTEM_TIER, namespaceKey: "file" }),
  [PERMISSION_FILE_WRITE]: Object.freeze({ riskTier: SYSTEM_TIER, namespaceKey: "file" }),
  [PERMISSION_HOST_UNSAFE]: Object.freeze({ riskTier: SYSTEM_TIER, namespaceKey: "host" }),

  // Model and project data tier (Cubism model/project, config, MCP, actions, events, stats)
  "turboism.cubism.animation-parameter-bookmark.intercept": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "cubism",
  }),
  "turboism.cubism.animation-resource.intercept": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "cubism",
  }),
  "turboism.cubism.archive.intercept": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "cubism",
  }),
  "turboism.cubism.archive.read": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "cubism",
  }),
  "turboism.cubism.archive.write": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "cubism",
  }),
  "turboism.cubism.art-mesh-mirror.intercept": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "cubism",
  }),
  "turboism.cubism.authoring-transaction.intercept": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "cubism",
  }),
  "turboism.cubism.backup.intercept": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "cubism",
  }),
  "turboism.cubism.backup.observe": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "cubism",
  }),
  "turboism.cubism.clipboard.intercept": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "cubism",
  }),
  "turboism.cubism.deform-brush.intercept": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "cubism",
  }),
  "turboism.cubism.edit": Object.freeze({ riskTier: MODEL_DATA_TIER, namespaceKey: "cubism" }),
  "turboism.cubism.edit-session.intercept": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "cubism",
  }),
  "turboism.cubism.editor.intercept": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "cubism",
  }),
  "turboism.cubism.export.intercept": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "cubism",
  }),
  "turboism.cubism.export.observe": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "cubism",
  }),
  "turboism.cubism.external-app-link.intercept": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "cubism",
  }),
  "turboism.cubism.history.intercept": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "cubism",
  }),
  "turboism.cubism.import.intercept": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "cubism",
  }),
  "turboism.cubism.import.observe": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "cubism",
  }),
  "turboism.cubism.log.observe": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "cubism",
  }),
  "turboism.cubism.mesh-edit.intercept": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "cubism",
  }),
  "turboism.cubism.mesh.automesh.contribute": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "cubism",
  }),
  "turboism.cubism.mesh.read": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "cubism",
  }),
  "turboism.cubism.mirror-relation.intercept": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "cubism",
  }),
  "turboism.cubism.model-object.intercept": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "cubism",
  }),
  "turboism.cubism.model-template.intercept": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "cubism",
  }),
  "turboism.cubism.model.intercept": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "cubism",
  }),
  "turboism.cubism.model.observe": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "cubism",
  }),
  "turboism.cubism.model.read": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "cubism",
  }),
  "turboism.cubism.model.write": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "cubism",
  }),
  "turboism.cubism.modeling-guide.intercept": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "cubism",
  }),
  "turboism.cubism.modeling-solo.intercept": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "cubism",
  }),
  "turboism.cubism.ow-viewer.intercept": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "cubism",
  }),
  "turboism.cubism.parameter-structure.intercept": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "cubism",
  }),
  "turboism.cubism.parameter.read": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "cubism",
  }),
  "turboism.cubism.physics-bake.intercept": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "cubism",
  }),
  "turboism.cubism.physics-settings.intercept": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "cubism",
  }),
  "turboism.cubism.project.intercept": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "cubism",
  }),
  "turboism.cubism.project.read": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "cubism",
  }),
  "turboism.cubism.psd-replace.intercept": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "cubism",
  }),
  "turboism.cubism.recent-file.read": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "cubism",
  }),
  "turboism.cubism.selection.observe": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "cubism",
  }),
  "turboism.cubism.shape-copy-paste.intercept": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "cubism",
  }),
  "turboism.cubism.temp-snapshot.intercept": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "cubism",
  }),
  "turboism.cubism.temporary-deform.intercept": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "cubism",
  }),
  "turboism.cubism.texture-atlas.intercept": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "cubism",
  }),
  "turboism.config.plugin.read": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "config",
  }),
  "turboism.config.plugin.write": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "config",
  }),
  "turboism.mcp.connection.publish": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "mcp",
  }),
  "turboism.mcp.connection.read": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "mcp",
  }),
  "turboism.action.invocation.intercept": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "action",
  }),
  "turboism.action.invocation.observe": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "action",
  }),
  "turboism.action.invoke": Object.freeze({ riskTier: MODEL_DATA_TIER, namespaceKey: "action" }),
  "turboism.action.register": Object.freeze({ riskTier: MODEL_DATA_TIER, namespaceKey: "action" }),
  "turboism.event.publish": Object.freeze({ riskTier: MODEL_DATA_TIER, namespaceKey: "event" }),
  "turboism.event.subscribe": Object.freeze({ riskTier: MODEL_DATA_TIER, namespaceKey: "event" }),
  "turboism.performance.sample.observe": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "performance",
  }),
  "turboism.performance.stats.read": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "performance",
  }),
  "turboism.plugin.catalog.read": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "plugin",
  }),
  // Reviewed: controlled dev hot-reload requires an explicit user-granted UserFileHandle,
  // rejects turboism.core/self/host bridges, and does not grant raw OS/file/network/process
  // access, so it stays explicitly registered under model_data/plugin rather than OS system tier.
  "turboism.plugin.dev.reload": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "plugin",
  }),
  "turboism.plugin.lifecycle.observe": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "plugin",
  }),
  "turboism.plugin.package.inspect": Object.freeze({
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "plugin",
  }),

  // Editor UI tier (panels, toolbars, menus, overlays, dialogs, visual hints)
  "turboism.ui.appearance.modify": Object.freeze({
    riskTier: EDITOR_UI_TIER,
    namespaceKey: "ui",
  }),
  "turboism.ui.appearance.observe": Object.freeze({
    riskTier: EDITOR_UI_TIER,
    namespaceKey: "ui",
  }),
  "turboism.ui.canvas.hint": Object.freeze({ riskTier: EDITOR_UI_TIER, namespaceKey: "ui" }),
  "turboism.ui.context-menu.contribute": Object.freeze({
    riskTier: EDITOR_UI_TIER,
    namespaceKey: "ui",
  }),
  "turboism.ui.context-source.read": Object.freeze({
    riskTier: EDITOR_UI_TIER,
    namespaceKey: "ui",
  }),
  "turboism.ui.dialog.automate": Object.freeze({
    riskTier: EDITOR_UI_TIER,
    namespaceKey: "ui",
  }),
  "turboism.ui.dialog.contribute": Object.freeze({
    riskTier: EDITOR_UI_TIER,
    namespaceKey: "ui",
  }),
  "turboism.ui.file-chooser.request": Object.freeze({
    riskTier: EDITOR_UI_TIER,
    namespaceKey: "ui",
  }),
  "turboism.ui.menu.contribute": Object.freeze({ riskTier: EDITOR_UI_TIER, namespaceKey: "ui" }),
  "turboism.ui.overlay.contribute": Object.freeze({
    riskTier: EDITOR_UI_TIER,
    namespaceKey: "ui",
  }),
  "turboism.ui.panel.contribute": Object.freeze({ riskTier: EDITOR_UI_TIER, namespaceKey: "ui" }),
  "turboism.ui.recent-preview.contribute": Object.freeze({
    riskTier: EDITOR_UI_TIER,
    namespaceKey: "ui",
  }),
  "turboism.ui.recent-preview.manage": Object.freeze({
    riskTier: EDITOR_UI_TIER,
    namespaceKey: "ui",
  }),
  "turboism.ui.scene-table.observe": Object.freeze({
    riskTier: EDITOR_UI_TIER,
    namespaceKey: "ui",
  }),
  "turboism.ui.settings.contribute": Object.freeze({
    riskTier: EDITOR_UI_TIER,
    namespaceKey: "ui",
  }),
  "turboism.ui.status.notify": Object.freeze({ riskTier: EDITOR_UI_TIER, namespaceKey: "ui" }),
  "turboism.ui.toolbar.contribute": Object.freeze({
    riskTier: EDITOR_UI_TIER,
    namespaceKey: "ui",
  }),
  "turboism.ui.toolbar.main.contribute": Object.freeze({
    riskTier: EDITOR_UI_TIER,
    namespaceKey: "ui",
  }),
  "turboism.ui.toolbar.mesh.contribute": Object.freeze({
    riskTier: EDITOR_UI_TIER,
    namespaceKey: "ui",
  }),
  "turboism.ui.toolbar.palette.contribute": Object.freeze({
    riskTier: EDITOR_UI_TIER,
    namespaceKey: "ui",
  }),
  "turboism.ui.viewport.read": Object.freeze({ riskTier: EDITOR_UI_TIER, namespaceKey: "ui" }),
  "turboism.ui.workspace.intercept": Object.freeze({
    riskTier: EDITOR_UI_TIER,
    namespaceKey: "ui",
  }),
  "turboism.ui.workspace.modify": Object.freeze({
    riskTier: EDITOR_UI_TIER,
    namespaceKey: "ui",
  }),
  "turboism.ui.workspace.observe": Object.freeze({
    riskTier: EDITOR_UI_TIER,
    namespaceKey: "ui",
  }),
});

/**
 * Frozen list of all canonical Turboism SDK permission IDs.
 */
export const CANONICAL_PERMISSION_IDS = Object.freeze(Object.keys(PERMISSION_TAXONOMY));

/**
 * Returns true if and only if `permissionId` is an exact canonical Turboism SDK permission ID.
 *
 * @param {unknown} permissionId
 * @returns {boolean}
 */
export function isKnownPermissionId(permissionId) {
  return (
    typeof permissionId === "string" &&
    Object.prototype.hasOwnProperty.call(PERMISSION_TAXONOMY, permissionId)
  );
}

/**
 * Deterministic namespace fallback rules for future or unrecognized `turboism.*` IDs.
 * Checked in order when an ID is not explicitly listed in PERMISSION_TAXONOMY.
 */
const NAMESPACE_FALLBACK_RULES = Object.freeze([
  Object.freeze({ prefix: "turboism.process.", riskTier: SYSTEM_TIER, namespaceKey: "process" }),
  Object.freeze({ prefix: "turboism.network.", riskTier: SYSTEM_TIER, namespaceKey: "network" }),
  Object.freeze({ prefix: "turboism.file.", riskTier: SYSTEM_TIER, namespaceKey: "file" }),
  Object.freeze({ prefix: "turboism.host.", riskTier: SYSTEM_TIER, namespaceKey: "host" }),
  Object.freeze({ prefix: "turboism.cubism.", riskTier: MODEL_DATA_TIER, namespaceKey: "cubism" }),
  Object.freeze({ prefix: "turboism.config.", riskTier: MODEL_DATA_TIER, namespaceKey: "config" }),
  Object.freeze({ prefix: "turboism.mcp.", riskTier: MODEL_DATA_TIER, namespaceKey: "mcp" }),
  Object.freeze({ prefix: "turboism.action.", riskTier: MODEL_DATA_TIER, namespaceKey: "action" }),
  Object.freeze({ prefix: "turboism.event.", riskTier: MODEL_DATA_TIER, namespaceKey: "event" }),
  Object.freeze({
    prefix: "turboism.performance.",
    riskTier: MODEL_DATA_TIER,
    namespaceKey: "performance",
  }),
  Object.freeze({ prefix: "turboism.plugin.", riskTier: MODEL_DATA_TIER, namespaceKey: "plugin" }),
  Object.freeze({ prefix: "turboism.ui.", riskTier: EDITOR_UI_TIER, namespaceKey: "ui" }),
]);

/**
 * Classifies a permission ID into a risk tier and namespace key.
 * Never throws; unknown or malformed IDs resolve deterministically via prefix fallback.
 *
 * @param {unknown} permissionId
 * @returns {{ id: string, riskTier: "system" | "model_data" | "editor_ui", isSystem: boolean, known: boolean, namespaceKey: string }}
 */
export function classifyPermission(permissionId) {
  const id = typeof permissionId === "string" ? permissionId.trim() : "";
  if (id && Object.prototype.hasOwnProperty.call(PERMISSION_TAXONOMY, id)) {
    const entry = PERMISSION_TAXONOMY[id];
    return {
      id,
      riskTier: entry.riskTier,
      isSystem: entry.riskTier === SYSTEM_TIER,
      known: true,
      namespaceKey: entry.namespaceKey,
    };
  }

  for (const rule of NAMESPACE_FALLBACK_RULES) {
    if (id.startsWith(rule.prefix)) {
      return {
        id,
        riskTier: rule.riskTier,
        isSystem: rule.riskTier === SYSTEM_TIER,
        known: false,
        namespaceKey: rule.namespaceKey,
      };
    }
  }

  return {
    id,
    riskTier: MODEL_DATA_TIER,
    isSystem: false,
    known: false,
    namespaceKey: "unknown",
  };
}

/**
 * Returns the canonical identity key for a permission entry (matching lib/directory-view.mjs).
 * @param {{ id?: string, scope?: string }} permission
 * @returns {string}
 */
export function permissionIdentityKey(permission) {
  const id = typeof permission?.id === "string" ? permission.id.trim() : "";
  const scope = typeof permission?.scope === "string" ? permission.scope.trim() : "";
  return `${id}|${scope}`;
}

/**
 * Groups permissions by risk tier in canonical display order: system -> model_data -> editor_ui.
 * Only non-empty tier groups are returned.
 *
 * @template {{ id: string }} T
 * @param {readonly T[] | null | undefined} permissions
 * @returns {Array<{ tier: "system" | "model_data" | "editor_ui", permissions: Array<{ permission: T, classification: ReturnType<typeof classifyPermission> }> }>}
 */
export function groupPermissionsByRiskTier(permissions) {
  const buckets = {
    [SYSTEM_TIER]: [],
    [MODEL_DATA_TIER]: [],
    [EDITOR_UI_TIER]: [],
  };

  if (Array.isArray(permissions)) {
    for (const permission of permissions) {
      if (!permission || typeof permission !== "object") continue;
      const classification = classifyPermission(permission.id);
      buckets[classification.riskTier].push({ permission, classification });
    }
  }

  const groups = [];
  for (const tier of PERMISSION_RISK_TIER_ORDER) {
    if (buckets[tier].length > 0) {
      groups.push({ tier, permissions: buckets[tier] });
    }
  }
  return groups;
}

/**
 * Summarizes permission risk tiers and extracts system-access capabilities for header strips.
 *
 * @template {{ id: string }} T
 * @param {readonly T[] | null | undefined} permissions
 */
export function summarizePermissionRisks(permissions) {
  const groups = groupPermissionsByRiskTier(permissions);
  const counts = {
    [SYSTEM_TIER]: 0,
    [MODEL_DATA_TIER]: 0,
    [EDITOR_UI_TIER]: 0,
  };
  let systemPermissions = [];

  for (const group of groups) {
    counts[group.tier] = group.permissions.length;
    if (group.tier === SYSTEM_TIER) {
      systemPermissions = group.permissions;
    }
  }

  const total = counts[SYSTEM_TIER] + counts[MODEL_DATA_TIER] + counts[EDITOR_UI_TIER];
  return {
    total,
    hasSystemAccess: counts[SYSTEM_TIER] > 0,
    systemPermissions,
    counts,
    groups,
  };
}

const SYSTEM_NAMESPACE_ORDER = Object.freeze(["file", "network", "process", "host"]);
const DERIVED_SYSTEM_NAMESPACES = new Set(
  SENSITIVE_SYSTEM_PERMISSIONS.map((id) => PERMISSION_TAXONOMY[id]?.namespaceKey).filter(Boolean),
);

export const SYSTEM_PERMISSION_NAMESPACES = Object.freeze([
  ...SYSTEM_NAMESPACE_ORDER.filter((ns) => DERIVED_SYSTEM_NAMESPACES.has(ns)),
  ...[...DERIVED_SYSTEM_NAMESPACES].filter((ns) => !SYSTEM_NAMESPACE_ORDER.includes(ns)),
]);

/**
 * Projects a compact, serializable permission risk summary for directory listing cards
 * and filter predicates without embedding full permission lists or reason strings.
 *
 * @template {{ id: string }} T
 * @param {readonly T[] | null | undefined} permissions
 */
export function buildCompactPermissionSummary(permissions) {
  const risk = summarizePermissionRisks(permissions);
  if (!risk.hasSystemAccess) {
    return {
      total: risk.total,
      hasSystemAccess: false,
    };
  }

  const systemPermissionIds = [];
  const seenIds = new Set();
  const systemNamespaces = [];
  const seenNamespaces = new Set();

  for (const { permission, classification } of risk.systemPermissions) {
    if (permission?.id && !seenIds.has(permission.id)) {
      seenIds.add(permission.id);
      systemPermissionIds.push(permission.id);
    }
    if (
      classification?.namespaceKey &&
      DERIVED_SYSTEM_NAMESPACES.has(classification.namespaceKey) &&
      !seenNamespaces.has(classification.namespaceKey)
    ) {
      seenNamespaces.add(classification.namespaceKey);
      systemNamespaces.push(classification.namespaceKey);
    }
  }

  return {
    total: risk.total,
    hasSystemAccess: true,
    systemPermissionIds,
    systemNamespaces,
  };
}

/**
 * Annotates release comparison permission lists with diff status ("added", "removed", "unchanged")
 * and risk classification so UI renderers can highlight privilege escalation deterministically.
 *
 * @template {{ id: string, scope: string }} T
 * @param {{ selected?: readonly T[], latest?: readonly T[], addedInLatest?: readonly T[], removedInLatest?: readonly T[] } | null | undefined} diffPermissions
 */
export function classifyReleaseDiffPermissions(diffPermissions) {
  const selected = Array.isArray(diffPermissions?.selected) ? diffPermissions.selected : [];
  const latest = Array.isArray(diffPermissions?.latest) ? diffPermissions.latest : [];
  const addedKeys = new Set(
    (Array.isArray(diffPermissions?.addedInLatest) ? diffPermissions.addedInLatest : []).map(
      permissionIdentityKey,
    ),
  );
  const removedKeys = new Set(
    (Array.isArray(diffPermissions?.removedInLatest) ? diffPermissions.removedInLatest : []).map(
      permissionIdentityKey,
    ),
  );

  const selectedItems = selected.map((permission) => {
    const classification = classifyPermission(permission.id);
    const status = removedKeys.has(permissionIdentityKey(permission)) ? "removed" : "unchanged";
    return { permission, classification, status };
  });

  const latestItems = latest.map((permission) => {
    const classification = classifyPermission(permission.id);
    const status = addedKeys.has(permissionIdentityKey(permission)) ? "added" : "unchanged";
    return { permission, classification, status };
  });

  const addedSystemCount = latestItems.filter(
    (item) => item.status === "added" && item.classification.isSystem,
  ).length;

  return {
    selected: selectedItems,
    latest: latestItems,
    addedSystemCount,
  };
}

/**
 * Resolves a localized plain-language title for a permission ID using exact ID lookup first,
 * then deterministic namespace fallback, and finally the raw ID as a last resort.
 *
 * @param {string} permissionId
 * @param {{ byId?: Record<string, string>, byNamespace?: Record<string, string> } | null | undefined} labels
 * @returns {string}
 */
export function resolvePermissionTitle(permissionId, labels) {
  const classification = classifyPermission(permissionId);
  if (classification.id && labels?.byId && typeof labels.byId[classification.id] === "string") {
    const exact = labels.byId[classification.id].trim();
    if (exact) return exact;
  }
  if (labels?.byNamespace && typeof labels.byNamespace[classification.namespaceKey] === "string") {
    const fallback = labels.byNamespace[classification.namespaceKey].trim();
    if (fallback) return fallback;
  }
  if (labels?.byNamespace && typeof labels.byNamespace.unknown === "string") {
    const unknownFallback = labels.byNamespace.unknown.trim();
    if (unknownFallback) return unknownFallback;
  }
  return classification.id || "Unknown permission";
}
