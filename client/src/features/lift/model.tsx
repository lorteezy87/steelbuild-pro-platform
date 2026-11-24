import { useEffect, useMemo } from "react";
import { useModel } from "@/features/model/data";
import { trpc } from "@/lib/trpc";
import {
  buildWorkspaceCatalog,
  workspaceModel,
} from "@/features/model/workspaceModel";
import { mergeLiftModelPieces, type LiftModelPiece } from "./modelPieces";
export { liftFromPieces } from "./modelLoad";
export const MODEL_HANDOFF_KEY = "sbp.liftModelPieces";
export function useLiftModel(projectId: number) {
  const api = useModel(projectId);
  const imported = trpc.modelImports.pieces.useQuery(
    { projectId },
    {
      retry: false,
      staleTime: 30_000,
    }
  );
  const catalog = useMemo(
    () => buildWorkspaceCatalog(api.sheets, api.recs, api.cfg),
    [api.sheets, api.recs, api.cfg]
  );
  const model = useMemo(
    () => workspaceModel(catalog, api.cfg.workspace ?? {}),
    [catalog, api.cfg.workspace]
  );
  const pieces = useMemo(
    () =>
      mergeLiftModelPieces(model.pieces, imported.data?.pieces, imported.error),
    [model.pieces, imported.data, imported.error]
  );
  return {
    pieces,
    loading: api.loading || imported.isLoading,
    error: api.error,
  };
}
export function LiftModelLoader({
  jobId,
  onData,
}: {
  jobId: number;
  onData: (pieces: LiftModelPiece[]) => void;
}) {
  const model = useLiftModel(jobId);
  useEffect(() => onData(model.pieces), [model.pieces, onData]);
  return model.error ? (
    <p role="alert" className="p-2 text-xs text-[var(--ks-red)]">
      Job model could not be loaded. Model weights and geometry must be
      verified.
    </p>
  ) : model.loading ? (
    <p className="p-2 text-xs">Loading job model…</p>
  ) : null;
}
export function peekModelPieces(jobId: number): string[] {
  try {
    const raw = JSON.parse(sessionStorage.getItem(MODEL_HANDOFF_KEY) ?? "null");
    return raw?.jobId === jobId && Array.isArray(raw.keys)
      ? raw.keys.filter((k: unknown) => typeof k === "string").slice(0, 200)
      : [];
  } catch {
    return [];
  }
}
export function clearModelPieces() {
  try {
    sessionStorage.removeItem(MODEL_HANDOFF_KEY);
  } catch {
    /* storage unavailable */
  }
}
