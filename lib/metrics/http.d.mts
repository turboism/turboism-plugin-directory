import type { NeonStoreOptions } from "../storage/neon-store.d.mts";

export function resolveReadOnlyActorKey(
  request: Request,
  env?: Record<string, string | undefined>,
): string;
export function handleMetricsOptions(): Response;
export function handleGetPluginMetrics(
  request: Request,
  options?: Pick<NeonStoreOptions, "env" | "sqlImpl">,
): Promise<Response>;
export function handleRecordPluginDownload(
  request: Request,
  options?: Pick<NeonStoreOptions, "env" | "sqlImpl">,
): Promise<Response>;
export function handleTogglePluginLike(
  request: Request,
  options?: Pick<NeonStoreOptions, "env" | "sqlImpl">,
): Promise<Response>;
