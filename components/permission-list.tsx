"use client";

import { Fragment } from "react";
import Link from "next/link";
import { Layers, LayoutPanelTop, ShieldAlert, ShieldCheck } from "lucide-react";
import type { Copy } from "@/components/language-provider";
import {
  resolvePermissionTitle,
  summarizePermissionRisks,
  type ClassifiedReleaseDiffPermission,
  type DirectoryPermissionSummary,
  type PermissionRiskSummary,
  type PermissionRiskTier,
} from "@/lib/permissions/taxonomy.mjs";

export interface PermissionItem {
  id: string;
  scope: string;
  reason?: string;
}

function tierIcon(tier: PermissionRiskTier, size = 14) {
  if (tier === "system") {
    return <ShieldAlert size={size} className="text-amber-700 shrink-0" aria-hidden="true" />;
  }
  if (tier === "model_data") {
    return <Layers size={size} className="text-[var(--tb-violet)] shrink-0" aria-hidden="true" />;
  }
  return (
    <LayoutPanelTop size={size} className="text-[var(--tb-muted)] shrink-0" aria-hidden="true" />
  );
}

function tierContainerClassName(tier: PermissionRiskTier): string {
  if (tier === "system") {
    return "border-amber-300/80 bg-amber-50/45";
  }
  if (tier === "model_data") {
    return "border-[var(--tb-border)] bg-white";
  }
  return "border-[var(--tb-border)] bg-[var(--tb-paper)]";
}

function tierCountBadgeClassName(tier: PermissionRiskTier): string {
  if (tier === "system") {
    return "border border-amber-300 bg-amber-100 text-amber-950";
  }
  if (tier === "model_data") {
    return "border border-[var(--tb-border)] bg-[var(--tb-soft)] text-[var(--tb-violet)]";
  }
  return "border border-[var(--tb-border)] bg-white text-[var(--tb-muted)]";
}

function tierHeadingClassName(tier: PermissionRiskTier): string {
  if (tier === "system") {
    return "text-amber-950";
  }
  return "text-[var(--tb-ink)]";
}

function tierPillClassName(tier: PermissionRiskTier): string {
  if (tier === "system") {
    return "border-amber-300 bg-amber-100/90 text-amber-950";
  }
  if (tier === "model_data") {
    return "border-[var(--tb-border)] bg-[var(--tb-soft)] text-[var(--tb-violet)]";
  }
  return "border-[var(--tb-border)] bg-[var(--tb-paper)] text-[var(--tb-muted)]";
}

function getPermissionTitle(permissionId: string, copy: Copy): string {
  return resolvePermissionTitle(permissionId, {
    byId: copy.permissionTitles,
    byNamespace: copy.permissionNamespaceFallbackTitles,
  });
}

export function PermissionRiskSummaryStrip({
  summary,
  copy,
}: {
  summary: PermissionRiskSummary<PermissionItem>;
  copy: Copy;
}) {
  if (summary.total === 0) return null;

  if (!summary.hasSystemAccess) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-medium text-emerald-900">
        <ShieldCheck size={12} className="shrink-0 text-emerald-700" aria-hidden="true" />
        <span>{copy.permissionNoSystemAccess}</span>
      </span>
    );
  }

  const uniqueSystemIds: string[] = [];
  const seen = new Set<string>();
  for (const item of summary.systemPermissions) {
    if (!seen.has(item.permission.id)) {
      seen.add(item.permission.id);
      uniqueSystemIds.push(item.permission.id);
    }
  }

  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-100 px-2.5 py-0.5 text-[11px] font-semibold text-amber-950">
        <ShieldAlert size={12} className="shrink-0 text-amber-700" aria-hidden="true" />
        <span>
          {copy.permissionSystemAccessSummary.replace("{count}", String(summary.counts.system))}
        </span>
      </span>
      {uniqueSystemIds.map((id) => (
        <span
          key={id}
          className="inline-flex items-center rounded-full border border-amber-300/80 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-950"
        >
          {getPermissionTitle(id, copy)}
        </span>
      ))}
    </span>
  );
}

export function PermissionCardSummaryBadge({
  summary,
  copy,
  href,
  pluginName,
  maxVisiblePills = 2,
}: {
  summary: DirectoryPermissionSummary | null | undefined;
  copy: Copy;
  href: string;
  pluginName: string;
  maxVisiblePills?: number;
}) {
  if (!summary || summary.total === 0) return null;

  const linkActionContext = copy.permissionCardLinkAria.replace("{name}", pluginName);

  if (!summary.hasSystemAccess) {
    return (
      <Link
        href={href}
        className="tb-focus-ring inline-flex max-w-full items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-medium text-emerald-900 transition-colors hover:border-emerald-300 hover:bg-emerald-100/70"
      >
        <ShieldCheck size={12} className="shrink-0 text-emerald-700" aria-hidden="true" />
        <span className="truncate">{copy.permissionNoSystemAccess}</span>
        <span className="sr-only">
          {" — "}
          {linkActionContext}
        </span>
      </Link>
    );
  }

  const systemIds = summary.systemPermissionIds ?? [];
  const visibleIds = systemIds.slice(0, maxVisiblePills);
  const overflowIds = systemIds.slice(visibleIds.length);
  const overflowCount = overflowIds.length;
  const countLabel = copy.permissionSystemAccessSummary.replace(
    "{count}",
    String(systemIds.length),
  );
  const overflowTitles = overflowIds.map((id) => getPermissionTitle(id, copy)).join(", ");

  return (
    <Link
      href={href}
      className="tb-focus-ring group/perm inline-flex max-w-full flex-wrap items-center gap-1.5 rounded-xl py-0.5 transition-opacity hover:opacity-90"
    >
      <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-100 px-2.5 py-0.5 text-[11px] font-semibold text-amber-950 transition-colors group-hover/perm:border-amber-400">
        <ShieldAlert size={12} className="shrink-0 text-amber-700" aria-hidden="true" />
        <span>{countLabel}</span>
      </span>
      {visibleIds.map((id) => (
        <Fragment key={id}>
          {" "}
          <span className="inline-flex max-w-[11rem] items-center truncate rounded-full border border-amber-300/80 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-950">
            <span className="truncate">{getPermissionTitle(id, copy)}</span>
          </span>
        </Fragment>
      ))}
      {overflowCount > 0 && (
        <>
          {" "}
          <span className="inline-flex items-center rounded-full border border-amber-300/80 bg-amber-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-amber-950">
            +{overflowCount}
          </span>
        </>
      )}
      <span className="sr-only">
        {overflowTitles ? ` (${overflowTitles})` : ""}
        {" — "}
        {linkActionContext}
      </span>
    </Link>
  );
}

export function PermissionTieredList({
  permissions,
  copy,
  id,
  compact = false,
}: {
  permissions: readonly PermissionItem[];
  copy: Copy;
  id?: string;
  compact?: boolean;
}) {
  const summary = summarizePermissionRisks(permissions);
  if (summary.groups.length === 0) return null;

  return (
    <div id={id} className={compact ? "space-y-3" : "mt-3 space-y-4"}>
      {summary.groups.map((group) => (
        <div
          key={group.tier}
          data-permission-tier={group.tier}
          className={`rounded-xl border ${tierContainerClassName(group.tier)} ${
            compact ? "p-3" : "p-4"
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
            <div className="flex items-center gap-2 min-w-0">
              {tierIcon(group.tier, compact ? 13 : 15)}
              <h3
                className={`font-semibold ${compact ? "text-xs" : "text-sm"} ${tierHeadingClassName(
                  group.tier,
                )}`}
              >
                {copy.permissionRiskTierLabels[group.tier]}
              </h3>
              <span
                className={`rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold ${tierCountBadgeClassName(
                  group.tier,
                )}`}
              >
                {group.permissions.length}
              </span>
            </div>
          </div>

          {!compact && (
            <p className="text-xs text-[var(--tb-muted)] mb-3 leading-relaxed">
              {copy.permissionRiskTierDescriptions[group.tier]}
            </p>
          )}

          <ul className="space-y-2">
            {group.permissions.map(({ permission }, index) => {
              const title = getPermissionTitle(permission.id, copy);
              const scopeLabel = copy.permissionScopeLabels[permission.scope] ?? permission.scope;
              const trimmedReason = permission.reason?.trim() ?? "";

              return (
                <li
                  key={`${permission.id}-${permission.scope}-${index}`}
                  className={`rounded-xl border bg-white ${
                    group.tier === "system" ? "border-amber-200/90" : "border-[var(--tb-border)]"
                  } ${compact ? "px-3 py-2.5" : "px-4 py-3"} space-y-1.5`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <span
                      className={`font-semibold text-[var(--tb-ink)] leading-snug ${
                        compact ? "text-xs" : "text-sm"
                      }`}
                    >
                      {title}
                    </span>
                    <span className="shrink-0 rounded-full border border-[var(--tb-border)] bg-[var(--tb-soft)] px-2 py-0.5 font-mono text-[11px] text-[var(--tb-violet)]">
                      {scopeLabel}
                    </span>
                  </div>

                  {trimmedReason && (
                    <p className="text-xs text-[var(--tb-muted)] leading-relaxed">
                      <span className="font-medium text-[var(--tb-ink)]/80">
                        {copy.permissionAuthorNoteLabel}:{" "}
                      </span>
                      <span>{trimmedReason}</span>
                    </p>
                  )}

                  <code className="block font-mono text-[11px] text-[var(--tb-muted)] break-all">
                    {permission.id}
                  </code>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}

export function ReleaseDiffPermissionList({
  items,
  copy,
}: {
  items: readonly ClassifiedReleaseDiffPermission<PermissionItem>[];
  copy: Copy;
}) {
  if (items.length === 0) {
    return <span className="text-[var(--tb-muted)]">{copy.noneValue}</span>;
  }

  return (
    <ul className="space-y-2 font-sans">
      {items.map(({ permission, classification, status }, index) => {
        const title = getPermissionTitle(permission.id, copy);
        const scopeLabel = copy.permissionScopeLabels[permission.scope] ?? permission.scope;
        const isAddedSystem = status === "added" && classification.isSystem;

        let itemClassName = "border-[var(--tb-border)]/70 bg-white";
        if (isAddedSystem) {
          itemClassName = "border-amber-300 bg-amber-100/80";
        } else if (status === "added") {
          itemClassName = "border-emerald-200 bg-emerald-50/70";
        } else if (status === "removed") {
          itemClassName = "border-rose-200 bg-rose-50/70";
        } else if (classification.isSystem) {
          itemClassName = "border-amber-200/80 bg-amber-50/40";
        }

        return (
          <li
            key={`${permission.id}-${permission.scope}-${index}`}
            data-diff-status={status}
            data-permission-tier={classification.riskTier}
            className={`rounded-lg border px-2.5 py-2 space-y-1 ${itemClassName}`}
          >
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-semibold text-[var(--tb-ink)] leading-snug">{title}</span>
              {status === "added" && (
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                    isAddedSystem
                      ? "border-amber-400 bg-amber-200/90 text-amber-950"
                      : "border-emerald-300 bg-emerald-100 text-emerald-900"
                  }`}
                >
                  {isAddedSystem && (
                    <ShieldAlert size={10} className="shrink-0" aria-hidden="true" />
                  )}
                  <span>+ {copy.releaseDiffAdded}</span>
                </span>
              )}
              {status === "removed" && (
                <span className="inline-flex items-center rounded-full border border-rose-300 bg-rose-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-rose-900">
                  − {copy.releaseDiffRemoved}
                </span>
              )}
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-medium ${tierPillClassName(
                  classification.riskTier,
                )}`}
              >
                {classification.isSystem && (
                  <ShieldAlert size={10} className="shrink-0 text-amber-700" aria-hidden="true" />
                )}
                <span>{copy.permissionRiskTierLabels[classification.riskTier]}</span>
              </span>
            </div>
            <div className="font-mono text-[11px] text-[var(--tb-muted)] flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
              <code className="break-all">{permission.id}</code>
              <span className="whitespace-nowrap">({scopeLabel})</span>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
