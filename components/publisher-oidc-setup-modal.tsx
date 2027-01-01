"use client";

import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  Copy,
  FileCode2,
  FileJson,
  Workflow,
  X,
} from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useLanguage } from "@/components/language-provider";
import { getDashboardCopy, type OidcSetupCopy } from "@/lib/i18n/publisher-dashboard";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { StatusBanner } from "@/components/ui/status-banner";
import { extractRepoFullName, type AuthorCatalogedPlugin } from "@/lib/auth/client";
import { withBasePath } from "@/lib/base-path.mjs";
import {
  DEFAULT_OIDC_PUBLIC_ORIGIN,
  DEFAULT_OIDC_WORKFLOW_PATH,
  generateGitHubActionsWorkflowYaml,
  generatePublishersManifestSnippet,
  validateOidcSetupInputs,
} from "@/lib/submissions/oidc-templates.mjs";

export interface PublisherOidcSetupModalProps {
  plugin: AuthorCatalogedPlugin | null;
  userLogin?: string | null;
  publicAppOrigin?: string;
  finalFocus?: React.RefObject<HTMLElement | null>;
  onClose: () => void;
}

type CopyTarget = "manifest" | "workflow";
type CopyStatus = { target: CopyTarget; state: "copied" | "error"; seq: number } | null;

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to legacy textarea copy fallback.
    }
  }
  if (typeof document === "undefined") return false;
  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

function OidcSetupModalBody({
  plugin,
  userLogin,
  publicAppOrigin,
  oidcCopy,
  closeModalLabel,
}: {
  plugin: AuthorCatalogedPlugin;
  userLogin?: string | null;
  publicAppOrigin?: string;
  oidcCopy: OidcSetupCopy;
  closeModalLabel: string;
}) {
  const idPrefix = useId();
  const [workflowPath, setWorkflowPath] = useState(DEFAULT_OIDC_WORKFLOW_PATH);
  const [environment, setEnvironment] = useState("");
  const [assetFileName, setAssetFileName] = useState("");
  const [dryRun, setDryRun] = useState(false);
  const [copyStatus, setCopyStatus] = useState<CopyStatus>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copySeqRef = useRef(0);
  const [browserOrigin] = useState<string | null>(() =>
    typeof window !== "undefined" && window.location?.origin
      ? window.location.origin.replace(/\/+$/, "")
      : null,
  );

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const ownerRepo = useMemo(
    () => extractRepoFullName(plugin.releaseHostRepository ?? plugin.repository),
    [plugin.releaseHostRepository, plugin.repository],
  );

  const origin =
    (publicAppOrigin?.trim() || DEFAULT_OIDC_PUBLIC_ORIGIN).replace(/\/+$/, "") ||
    DEFAULT_OIDC_PUBLIC_ORIGIN;
  const isNonProductionOrigin = Boolean(browserOrigin && browserOrigin !== origin);
  const endpointUrl = `${origin}${withBasePath("/api/submissions/ci-release")}`;
  const repoUrl = `https://github.com/${ownerRepo}`;
  const actionsUrl = `${repoUrl}/actions`;

  const validation = useMemo(
    () =>
      validateOidcSetupInputs({
        workflowPath,
        environment,
        assetFileName,
      }),
    [workflowPath, environment, assetFileName],
  );

  const manifestSnippet = useMemo(() => {
    if (!validation.ok) return null;
    return generatePublishersManifestSnippet({
      workflowPath: validation.values.workflowPath,
      environment: validation.values.environment,
      publisherLogin: userLogin ?? null,
    });
  }, [validation, userLogin]);

  const workflowYaml = useMemo(() => {
    if (!validation.ok) return null;
    return generateGitHubActionsWorkflowYaml({
      ownerRepo,
      origin,
      endpointUrl,
      environment: validation.values.environment,
      assetFileName: validation.values.assetFileName,
      dryRun,
    });
  }, [validation, ownerRepo, origin, endpointUrl, dryRun]);

  const handleCopy = useCallback(async (target: CopyTarget, content: string) => {
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    const ok = await copyTextToClipboard(content);
    const seq = ++copySeqRef.current;
    if (!ok) {
      setCopyStatus({ target, state: "error", seq });
      return;
    }
    setCopyStatus({ target, state: "copied", seq });
    copyTimerRef.current = setTimeout(() => {
      setCopyStatus(null);
      copyTimerRef.current = null;
    }, 2000);
  }, []);

  const workflowInputId = `${idPrefix}-workflow`;
  const workflowHintId = `${idPrefix}-workflow-hint`;
  const workflowErrorId = `${idPrefix}-workflow-error`;
  const envInputId = `${idPrefix}-environment`;
  const envHintId = `${idPrefix}-environment-hint`;
  const envErrorId = `${idPrefix}-environment-error`;
  const assetInputId = `${idPrefix}-asset`;
  const assetHintId = `${idPrefix}-asset-hint`;
  const assetErrorId = `${idPrefix}-asset-error`;
  const dryRunInputId = `${idPrefix}-dry-run`;

  const workflowError = validation.errors.workflowPath
    ? oidcCopy.errors[validation.errors.workflowPath]
    : undefined;
  const environmentError = validation.errors.environment
    ? oidcCopy.errors[validation.errors.environment]
    : undefined;
  const assetError = validation.errors.assetFileName
    ? oidcCopy.errors[validation.errors.assetFileName]
    : undefined;

  return (
    <>
      <div className="flex items-start justify-between gap-4 mb-4">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base sm:text-lg font-bold text-[var(--tb-ink)]">
            <Workflow size={18} className="shrink-0 text-[var(--tb-violet)]" aria-hidden="true" />
            <span className="break-words">
              {oidcCopy.modalTitle} · {plugin.name}
            </span>
          </DialogTitle>
          <DialogDescription className="text-xs sm:text-sm text-[var(--tb-muted)] leading-relaxed">
            {oidcCopy.modalDescription}
          </DialogDescription>
        </DialogHeader>
        <DialogClose
          aria-label={closeModalLabel}
          className="tb-focus-ring shrink-0 rounded-lg p-1.5 text-[var(--tb-muted)] hover:bg-[var(--tb-soft)] hover:text-[var(--tb-ink)] transition-colors cursor-pointer"
        >
          <X size={16} aria-hidden="true" />
        </DialogClose>
      </div>

      <div className="space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)] p-3.5 text-xs">
          <div className="space-y-0.5 min-w-0">
            <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--tb-muted)]">
              {oidcCopy.repositoryLabel}
            </p>
            <p className="font-mono font-semibold text-[var(--tb-ink)] break-all">{ownerRepo}</p>
          </div>
          <div className="space-y-0.5 min-w-0">
            <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--tb-muted)]">
              {oidcCopy.audienceLabel}
            </p>
            <p className="font-mono text-[var(--tb-ink)] break-all">{origin}</p>
          </div>
          <div className="sm:col-span-2 space-y-0.5 min-w-0 pt-2 border-t border-[var(--tb-border)]/70">
            <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--tb-muted)]">
              {oidcCopy.endpointLabel}
            </p>
            <p className="font-mono text-[var(--tb-violet)] break-all">{endpointUrl}</p>
          </div>
        </div>

        {isNonProductionOrigin ? (
          <StatusBanner tone="warning" density="compact">
            <p className="flex items-start gap-2 leading-relaxed">
              <AlertTriangle size={14} className="shrink-0 mt-0.5" aria-hidden="true" />
              <span>{oidcCopy.previewOriginNotice.replace("{origin}", origin)}</span>
            </p>
          </StatusBanner>
        ) : null}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="sm:col-span-2 space-y-1.5">
            <label
              htmlFor={workflowInputId}
              className="block text-xs font-semibold text-[var(--tb-ink)]"
            >
              {oidcCopy.workflowPathLabel}
            </label>
            <input
              id={workflowInputId}
              type="text"
              value={workflowPath}
              onChange={(event) => setWorkflowPath(event.target.value)}
              placeholder={oidcCopy.workflowPathPlaceholder}
              spellCheck={false}
              autoComplete="off"
              aria-invalid={Boolean(workflowError)}
              aria-describedby={
                workflowError ? `${workflowErrorId} ${workflowHintId}` : workflowHintId
              }
              className={`tb-focus-ring w-full rounded-xl border bg-white px-3.5 py-2 text-xs sm:text-sm font-mono text-[var(--tb-ink)] transition-colors ${
                workflowError
                  ? "border-rose-400 focus:border-rose-500"
                  : "border-[var(--tb-border)] focus:border-[var(--tb-violet)]"
              }`}
            />
            {workflowError ? (
              <p
                id={workflowErrorId}
                role="alert"
                className="flex items-start gap-1.5 text-xs font-medium text-rose-700"
              >
                <AlertTriangle size={13} className="shrink-0 mt-0.5" aria-hidden="true" />
                <span>{workflowError}</span>
              </p>
            ) : null}
            <p id={workflowHintId} className="text-[11px] text-[var(--tb-muted)] leading-relaxed">
              {oidcCopy.workflowPathHint}
            </p>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor={envInputId}
              className="block text-xs font-semibold text-[var(--tb-ink)]"
            >
              {oidcCopy.environmentLabel}
            </label>
            <input
              id={envInputId}
              type="text"
              value={environment}
              onChange={(event) => setEnvironment(event.target.value)}
              placeholder={oidcCopy.environmentPlaceholder}
              spellCheck={false}
              autoComplete="off"
              aria-invalid={Boolean(environmentError)}
              aria-describedby={environmentError ? `${envErrorId} ${envHintId}` : envHintId}
              className={`tb-focus-ring w-full rounded-xl border bg-white px-3.5 py-2 text-xs sm:text-sm font-mono text-[var(--tb-ink)] transition-colors ${
                environmentError
                  ? "border-rose-400 focus:border-rose-500"
                  : "border-[var(--tb-border)] focus:border-[var(--tb-violet)]"
              }`}
            />
            {environmentError ? (
              <p
                id={envErrorId}
                role="alert"
                className="flex items-start gap-1.5 text-xs font-medium text-rose-700"
              >
                <AlertTriangle size={13} className="shrink-0 mt-0.5" aria-hidden="true" />
                <span>{environmentError}</span>
              </p>
            ) : null}
            <p id={envHintId} className="text-[11px] text-[var(--tb-muted)] leading-relaxed">
              {oidcCopy.environmentHint}
            </p>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor={assetInputId}
              className="block text-xs font-semibold text-[var(--tb-ink)]"
            >
              {oidcCopy.assetFileNameLabel}
            </label>
            <input
              id={assetInputId}
              type="text"
              value={assetFileName}
              onChange={(event) => setAssetFileName(event.target.value)}
              placeholder={oidcCopy.assetFileNamePlaceholder}
              spellCheck={false}
              autoComplete="off"
              aria-invalid={Boolean(assetError)}
              aria-describedby={assetError ? `${assetErrorId} ${assetHintId}` : assetHintId}
              className={`tb-focus-ring w-full rounded-xl border bg-white px-3.5 py-2 text-xs sm:text-sm font-mono text-[var(--tb-ink)] transition-colors ${
                assetError
                  ? "border-rose-400 focus:border-rose-500"
                  : "border-[var(--tb-border)] focus:border-[var(--tb-violet)]"
              }`}
            />
            {assetError ? (
              <p
                id={assetErrorId}
                role="alert"
                className="flex items-start gap-1.5 text-xs font-medium text-rose-700"
              >
                <AlertTriangle size={13} className="shrink-0 mt-0.5" aria-hidden="true" />
                <span>{assetError}</span>
              </p>
            ) : null}
            <p id={assetHintId} className="text-[11px] text-[var(--tb-muted)] leading-relaxed">
              {oidcCopy.assetFileNameHint}
            </p>
          </div>

          <div className="sm:col-span-2">
            <label
              htmlFor={dryRunInputId}
              className="flex items-start gap-2.5 rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)] px-3.5 py-2.5 cursor-pointer hover:border-[var(--tb-violet)]/60 transition-colors"
            >
              <input
                id={dryRunInputId}
                type="checkbox"
                checked={dryRun}
                onChange={(event) => setDryRun(event.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-[var(--tb-border)] accent-[var(--tb-violet)] cursor-pointer"
              />
              <span className="space-y-0.5">
                <span className="block text-xs font-semibold text-[var(--tb-ink)]">
                  {oidcCopy.dryRunLabel}
                </span>
                <span className="block text-[11px] text-[var(--tb-muted)] leading-relaxed">
                  {oidcCopy.dryRunHint}
                </span>
              </span>
            </label>
          </div>
        </div>

        <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">
          <span key={copyStatus?.seq ?? 0}>
            {copyStatus?.state === "copied"
              ? oidcCopy.copiedAnnouncement
              : copyStatus?.state === "error"
                ? oidcCopy.copyFailedNotice
                : ""}
          </span>
        </span>

        {copyStatus?.state === "error" ? (
          <StatusBanner tone="error" density="compact">
            <p className="flex items-start gap-2 leading-relaxed">
              <AlertTriangle size={14} className="shrink-0 mt-0.5" aria-hidden="true" />
              <span>{oidcCopy.copyFailedNotice}</span>
            </p>
          </StatusBanner>
        ) : null}

        {!validation.ok ? (
          <StatusBanner tone="warning">{oidcCopy.validationBlockedNotice}</StatusBanner>
        ) : (
          <div className="space-y-4">
            <section className="rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)] p-3.5 sm:p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <FileJson
                    size={15}
                    className="shrink-0 text-[var(--tb-violet)]"
                    aria-hidden="true"
                  />
                  <h3 className="text-xs sm:text-sm font-bold text-[var(--tb-ink)] break-all">
                    {oidcCopy.step1Title}
                  </h3>
                </div>
                <div className="flex items-center gap-2">
                  <a
                    href={repoUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="tb-focus-ring inline-flex items-center gap-1 rounded-full border border-[var(--tb-border)] bg-white px-2.5 py-1 text-[11px] font-medium text-[var(--tb-violet)] hover:border-[var(--tb-violet)] hover:bg-[var(--tb-soft)] transition-colors whitespace-nowrap"
                  >
                    {oidcCopy.openRepoLink}
                    <ArrowUpRight size={12} aria-hidden="true" />
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      if (manifestSnippet) {
                        void handleCopy("manifest", manifestSnippet);
                      }
                    }}
                    className={`tb-focus-ring inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold text-white transition-colors cursor-pointer whitespace-nowrap ${
                      copyStatus?.target === "manifest" && copyStatus.state === "error"
                        ? "bg-rose-600 hover:bg-rose-700"
                        : "bg-[var(--tb-violet)] hover:bg-[var(--tb-deep)]"
                    }`}
                  >
                    {copyStatus?.target === "manifest" && copyStatus.state === "copied" ? (
                      <>
                        <Check size={12} aria-hidden="true" />
                        {oidcCopy.copiedButton}
                      </>
                    ) : copyStatus?.target === "manifest" && copyStatus.state === "error" ? (
                      <>
                        <AlertTriangle size={12} aria-hidden="true" />
                        {oidcCopy.copyFailedButton}
                      </>
                    ) : (
                      <>
                        <Copy size={12} aria-hidden="true" />
                        {oidcCopy.copyButton}
                      </>
                    )}
                  </button>
                </div>
              </div>
              <p className="text-xs text-[var(--tb-muted)] leading-relaxed">
                {oidcCopy.step1Description}
              </p>
              <pre className="overflow-x-auto rounded-lg border border-[var(--tb-border)] bg-slate-950 p-3 text-[11px] sm:text-xs font-mono text-slate-100 leading-relaxed">
                <code>{manifestSnippet}</code>
              </pre>
            </section>

            <section className="rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)] p-3.5 sm:p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <FileCode2
                    size={15}
                    className="shrink-0 text-[var(--tb-violet)]"
                    aria-hidden="true"
                  />
                  <h3 className="text-xs sm:text-sm font-bold text-[var(--tb-ink)] break-all">
                    {oidcCopy.step2Title}
                  </h3>
                </div>
                <div className="flex items-center gap-2">
                  <a
                    href={actionsUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="tb-focus-ring inline-flex items-center gap-1 rounded-full border border-[var(--tb-border)] bg-white px-2.5 py-1 text-[11px] font-medium text-[var(--tb-violet)] hover:border-[var(--tb-violet)] hover:bg-[var(--tb-soft)] transition-colors whitespace-nowrap"
                  >
                    {oidcCopy.openActionsLink}
                    <ArrowUpRight size={12} aria-hidden="true" />
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      if (workflowYaml) {
                        void handleCopy("workflow", workflowYaml);
                      }
                    }}
                    className={`tb-focus-ring inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold text-white transition-colors cursor-pointer whitespace-nowrap ${
                      copyStatus?.target === "workflow" && copyStatus.state === "error"
                        ? "bg-rose-600 hover:bg-rose-700"
                        : "bg-[var(--tb-violet)] hover:bg-[var(--tb-deep)]"
                    }`}
                  >
                    {copyStatus?.target === "workflow" && copyStatus.state === "copied" ? (
                      <>
                        <Check size={12} aria-hidden="true" />
                        {oidcCopy.copiedButton}
                      </>
                    ) : copyStatus?.target === "workflow" && copyStatus.state === "error" ? (
                      <>
                        <AlertTriangle size={12} aria-hidden="true" />
                        {oidcCopy.copyFailedButton}
                      </>
                    ) : (
                      <>
                        <Copy size={12} aria-hidden="true" />
                        {oidcCopy.copyButton}
                      </>
                    )}
                  </button>
                </div>
              </div>
              <p className="text-xs text-[var(--tb-muted)] leading-relaxed">
                {oidcCopy.step2Description}
              </p>
              <pre className="overflow-x-auto rounded-lg border border-[var(--tb-border)] bg-slate-950 p-3 text-[11px] sm:text-xs font-mono text-slate-100 leading-relaxed">
                <code>{workflowYaml}</code>
              </pre>
            </section>
          </div>
        )}
      </div>

      <DialogFooter className="mt-5 pt-4 border-t border-[var(--tb-border)]">
        <DialogClose className="tb-focus-ring inline-flex items-center justify-center rounded-full border border-[var(--tb-border)] bg-white px-5 py-2 text-xs font-medium text-[var(--tb-ink)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] transition-colors cursor-pointer">
          {oidcCopy.closeButton}
        </DialogClose>
      </DialogFooter>
    </>
  );
}

/**
 * Zero-backend interactive modal guiding claimed third-party GitHub plugin authors
 * through configuring `.github/turboism-publishers.json` and a GitHub Actions OIDC
 * release workflow for `POST /api/submissions/ci-release`.
 */
export function PublisherOidcSetupModal({
  plugin,
  userLogin,
  publicAppOrigin,
  finalFocus,
  onClose,
}: PublisherOidcSetupModalProps) {
  const { copy, language } = useLanguage();
  const dashboardCopy = getDashboardCopy(language);

  return (
    <Dialog
      open={plugin !== null}
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
    >
      <DialogContent
        className="sm:max-w-2xl max-h-[90vh] overflow-y-auto p-5 sm:p-6"
        finalFocus={finalFocus}
      >
        {plugin && (
          <OidcSetupModalBody
            key={plugin.pluginId}
            plugin={plugin}
            userLogin={userLogin}
            publicAppOrigin={publicAppOrigin}
            oidcCopy={dashboardCopy.oidcSetup}
            closeModalLabel={copy.auth.closeModal}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
