import {
  getRecord,
  getOfflineVault,
  saveDraft,
  saveCapture,
  type OfflineDraft,
  type Vault,
  type CaptureQueue,
  type DraftPayload,
  type Photo,
  type CapturePayload,
} from "./store";
export type FieldApi = {
  me(): Promise<{ id: number } | null>;
  save(
    input: DraftPayload & {
      id?: number;
      operationId: string;
      expectedRevision?: number;
    }
  ): Promise<{ id: number; revision: number }>;
  photo(input: {
    operationId: string;
    projectId: number;
    reportId: number;
    details?: Photo["details"];
    file: Omit<Photo, "operationId" | "documentId" | "details">;
  }): Promise<{ id: number }>;
  get(id: number): Promise<unknown>;
  capture(input: CapturePayload): Promise<unknown>;
};
export function errorCode(error: unknown): string {
  return (error as { data?: { code?: string } })?.data?.code ?? "NETWORK";
}
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
async function verifyAccount(v: Vault, api: FieldApi) {
  const user = await api.me();
  if (!user || user.id !== v.userId || getOfflineVault() !== v)
    throw Object.assign(
      new Error(
        "Sign in to the same account before synchronizing. Your local work is retained."
      ),
      { data: { code: "UNAUTHORIZED" } }
    );
}
/** Persist each immutable operation before sending; save receipt before starting photo upload. */
export async function syncDraft(v: Vault, id: string, api: FieldApi) {
  let draft = await getRecord<OfflineDraft>(v, "draft:" + id);
  if (!draft || ["saved", "synced", "conflict"].includes(draft.status))
    return draft;
  draft = await saveDraft(v, {
    ...draft,
    status: "syncing",
    error: undefined,
    errorCode: undefined,
  });
  try {
    await verifyAccount(v, api);
    if (!draft.savedReceipt) {
      const receipt = await api.save({
        ...draft.payload,
        id: draft.reportId,
        expectedRevision: draft.expectedRevision,
        operationId: draft.operationId,
      });
      draft = await saveDraft(v, { ...draft, savedReceipt: receipt });
    }
    for (let i = 0; i < draft.photos.length; i++) {
      const photo = draft.photos[i];
      if (photo.documentId) continue;
      await verifyAccount(v, api);
      const { operationId, documentId: _, details, ...file } = photo;
      const result = await api.photo({
        operationId,
        projectId: draft.payload.projectId,
        reportId: draft.savedReceipt!.id,
        details,
        file,
      });
      const photos = draft.photos.map((p, n) =>
        n === i ? { ...p, documentId: result.id } : p
      );
      draft = await saveDraft(v, { ...draft, photos });
    }
    return await saveDraft(v, {
      ...draft,
      status: "synced",
      reportId: draft.savedReceipt!.id,
      expectedRevision: draft.savedReceipt!.revision,
    });
  } catch (error) {
    const code = errorCode(error);
    let serverSnapshot: unknown;
    if (code === "CONFLICT" && draft.reportId) {
      try {
        serverSnapshot = await api.get(draft.reportId);
      } catch {
        /* A later authorized refresh can supply the server view. */
      }
    }
    return await saveDraft(v, {
      ...draft,
      status: code === "CONFLICT" ? "conflict" : "failed",
      error: message(error),
      errorCode: code,
      serverSnapshot,
    });
  }
}
export async function syncCapture(v: Vault, id: string, api: FieldApi) {
  let item = await getRecord<CaptureQueue>(v, "capture:" + id);
  if (!item || ["synced", "conflict"].includes(item.status)) return item;
  item = await saveCapture(v, { ...item, status: "syncing", error: undefined });
  try {
    await verifyAccount(v, api);
    await api.capture(item.payload);
    return saveCapture(v, { ...item, status: "synced" });
  } catch (error) {
    return saveCapture(v, {
      ...item,
      status: errorCode(error) === "CONFLICT" ? "conflict" : "failed",
      error: message(error),
    });
  }
}
