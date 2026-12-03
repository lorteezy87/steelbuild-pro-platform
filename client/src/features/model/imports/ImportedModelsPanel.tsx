import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { errMsg, fmtDateTime, fmtNum } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  importTransformSchema,
  METRES_TO_FEET,
  type ImportTransform,
} from "@shared/modelImport";
import type { ModelImportRow } from "../../../../../server/routers/modelImports";
import type { ImportsApi } from "./useImports";
import type { ImportProgress } from "./types";
import {
  elementChunks,
  largeImportWarning,
  uploadImport,
  validateImportFile,
} from "./upload";
import { fetchImportFile, forgetImport, parseImport } from "./load";
import { disposeImportDisplay } from "./resources";

const conflict = (e: unknown) =>
  (e as { data?: { code?: string } })?.data?.code === "CONFLICT";
const inputClass =
  "min-h-11 w-full rounded-md border border-[var(--ks-rule)] bg-[var(--ks-paper)] px-2 text-[var(--ks-ink)] focus-visible:outline-2 focus-visible:outline-[var(--ks-accent)]";
const sizeText = (size: number) => `${fmtNum(size / (1024 * 1024), 1)} MB`;

export function ImportedModelsPanel({
  api,
  canEdit,
  initiallyOpen = false,
}: {
  api: ImportsApi;
  canEdit: boolean;
  initiallyOpen?: boolean;
}) {
  const allowed = canEdit && !!api.list.data?.canEdit;
  const utils = trpc.useUtils();
  const saveElements = trpc.modelImports.saveElements.useMutation({
    retry: false,
  });
  const finalize = trpc.modelImports.finalize.useMutation({ retry: false });
  const fail = trpc.modelImports.fail.useMutation({ retry: false });
  const [file, setFile] = useState<File | null>(null),
    [name, setName] = useState("");
  const [progress, setProgress] = useState<ImportProgress | null>(null),
    [error, setError] = useState("");
  const [activeId, setActiveId] = useState<number | null>(null);
  const cancel = useRef<(() => void) | null>(null),
    alive = useRef(true);
  const fileInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      cancel.current?.();
    };
  }, []);
  // Finalize/remove reconcile IFC history and may bump model_jobs.version. Await active refetches before stages.
  const refresh = async () => {
    await Promise.all([
      api.list.refetch(),
      utils.modelImports.pieces.invalidate({ projectId: api.projectId }),
      utils.model.job.invalidate({ projectId: api.projectId }),
    ]);
  };
  const indexFile = async (
    row: ModelImportRow,
    blob: Blob,
    controller: AbortController
  ) => {
    let parsed;
    try {
      parsed = await parseImport(
        blob,
        row.format,
        row.id,
        p => {
          if (alive.current) setProgress(p);
        },
        controller.signal
      );
    } catch (e) {
      // Only parsing failures transition processing → failed. A save/network failure remains resumable.
      if ((e as Error).name !== "AbortError" && row.status === "processing")
        await fail
          .mutateAsync({ importId: row.id, message: errMsg(e).slice(0, 500) })
          .catch(() => {});
      throw e;
    }
    if (controller.signal.aborted)
      throw new DOMException("Indexing cancelled", "AbortError");
    if (row.format === "ifc" && row.status === "processing") {
      let saved = 0;
      for (const chunk of elementChunks(parsed.elements)) {
        if (controller.signal.aborted)
          throw new DOMException("Indexing cancelled", "AbortError");
        if (alive.current)
          setProgress({
            stage: "saving",
            percent: Math.floor(
              (saved / Math.max(1, parsed.elements.length)) * 100
            ),
          });
        await saveElements.mutateAsync({ importId: row.id, elements: chunk });
        saved += chunk.length;
      }
      if (controller.signal.aborted)
        throw new DOMException("Indexing cancelled", "AbortError");
      if (alive.current) setProgress({ stage: "saving", percent: 100 });
      await finalize.mutateAsync({
        importId: row.id,
        elementCount: parsed.elements.length,
        meta: parsed.meta,
      });
      await Promise.all([
        utils.model.job.invalidate({ projectId: api.projectId }),
        utils.modelImports.pieces.invalidate({ projectId: api.projectId }),
      ]);
    }
    if (alive.current && !controller.signal.aborted) api.accept(row, parsed);
    else if (parsed.display) disposeImportDisplay(parsed.display);
    // Said plainly, because a model that looks complete and is missing pieces is worse than one that says so.
    const left = parsed.skippedGeometry ?? 0;
    if (left && alive.current)
      toast.warning(
        `${left} piece${left === 1 ? " has" : "s have"} no usable 3D shape in this file and ${left === 1 ? "is" : "are"} not drawn. The rest of the model opened. Compare against the drawings before relying on the picture.`,
        { duration: 15000 }
      );
  };
  const upload = async () => {
    if (!file || !allowed) return;
    const invalid = validateImportFile(file);
    if (invalid) {
      setError(invalid);
      return;
    }
    const controller = new AbortController();
    setError("");
    setProgress({ stage: "uploading", percent: 0 });
    const task = uploadImport(
      file,
      api.projectId,
      name.trim() || file.name,
      percent => {
        if (alive.current) setProgress({ stage: "uploading", percent });
      }
    );
    // The callback is assigned below to keep upload and worker cancellation one action.
    cancel.current = () => {
      task.cancel();
      controller.abort();
    };
    try {
      const row = await task.promise;
      setActiveId(row.id);
      cancel.current = () => controller.abort();
      await indexFile(row, file, controller);
      setFile(null);
      setName("");
      if (fileInput.current) fileInput.current.value = "";
      toast.success(
        `${row.name} opened${row.format === "ifc" ? " and indexed" : " as a visual reference"}.`
      );
    } catch (e) {
      if (alive.current)
        setError(
          (e as Error).name === "AbortError"
            ? "Cancelled. An already-uploaded IFC remains processing; use Resume indexing to finish it."
            : errMsg(e)
        );
    } finally {
      if (alive.current) {
        setProgress(null);
        setActiveId(null);
        await refresh();
      }
      cancel.current = null;
    }
  };
  const resume = async (row: ModelImportRow) => {
    const controller = new AbortController();
    cancel.current = () => controller.abort();
    setError("");
    setActiveId(row.id);
    setProgress({ stage: "reading", percent: 0 });
    try {
      await indexFile(
        row,
        await fetchImportFile(row.id, controller.signal),
        controller
      );
      toast.success("IFC index saved.");
    } catch (e) {
      if (alive.current)
        setError(
          (e as Error).name === "AbortError"
            ? "Indexing cancelled. You can resume later."
            : errMsg(e)
        );
    } finally {
      if (alive.current) {
        setProgress(null);
        setActiveId(null);
        await refresh();
      }
      cancel.current = null;
    }
  };
  return (
    <details
      open={initiallyOpen || undefined}
      className="shrink-0 rounded-lg border border-[var(--ks-rule)] bg-[var(--ks-paper)] text-[var(--ks-ink)]"
    >
      <summary className="min-h-11 cursor-pointer px-3 py-3 text-sm font-semibold">
        Imported models ({api.rows.length})
      </summary>
      <div className="max-h-[min(480px,48dvh)] space-y-3 overflow-auto p-3 pt-0">
        <p className="text-xs text-muted-foreground">
          IFC assemblies and standalone members join erection tracking. GLB is
          visual reference only; textures and vertex colours are preserved.
          Skinned/animated GLB content is shown in its static bind pose, without
          animation. Opacity and x-ray are view only and are not saved.
          Placement uses model feet; files are served only through authenticated
          app routes.
        </p>
        {api.list.isLoading && (
          <p role="status" className="text-sm">
            Loading imports…
          </p>
        )}
        {api.list.error && (
          <p role="alert" className="text-sm text-[var(--ks-red)]">
            {errMsg(api.list.error)}{" "}
            <button
              className="min-h-11 underline"
              onClick={() => void api.list.refetch()}
            >
              Retry
            </button>
          </p>
        )}
        {allowed && (
          <div className="space-y-2 rounded-md border border-[var(--ks-rule)] p-3">
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="text-xs">
                IFC or GLB file (150 MB maximum)
                <input
                  ref={fileInput}
                  type="file"
                  accept=".ifc,.glb"
                  disabled={!!progress}
                  className={`${inputClass} block py-2`}
                  onChange={e => {
                    const f = e.target.files?.[0] ?? null;
                    setFile(f);
                    setName(f?.name.replace(/\.(ifc|glb)$/i, "") ?? "");
                    setError(f ? (validateImportFile(f) ?? "") : "");
                  }}
                />
              </label>
              <label className="text-xs">
                Model name
                <Input
                  aria-label="New imported model name"
                  className="min-h-11"
                  value={name}
                  maxLength={160}
                  disabled={!!progress}
                  onChange={e => setName(e.target.value)}
                />
              </label>
            </div>
            {file && largeImportWarning(file.size) && (
              <p role="note" className="text-xs text-[var(--ks-amber)]">
                Large model ({sizeText(file.size)}). Phones and tablets may run
                low on memory; use a desktop if opening is slow. Keep this tab
                open until indexing and saving finish.
              </p>
            )}
            <Button
              className="min-h-11"
              disabled={
                !file ||
                !name.trim() ||
                !!validateImportFile(file ?? { name: "", size: 0 }) ||
                !!progress
              }
              onClick={() => void upload()}
            >
              Upload model
            </Button>
          </div>
        )}
        {!allowed && !api.list.isLoading && !api.list.error && (
          <p className="text-xs text-muted-foreground">
            Read-only access. Model editing rights are required to upload,
            rename, place, change visibility or delete.
          </p>
        )}
        {progress && (
          <div
            role="status"
            aria-live="polite"
            className="space-y-2 rounded border border-[var(--ks-rule)] p-3 text-sm"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="capitalize">
                {progress.stage} · {progress.percent}%
                {activeId ? ` · import ${activeId}` : ""}
              </span>
              <Button
                variant="outline"
                className="min-h-11"
                onClick={() => cancel.current?.()}
              >
                Cancel
              </Button>
            </div>
            <progress
              aria-label={`${progress.stage} model`}
              value={progress.percent}
              max={100}
              className="h-2 w-full accent-[var(--ks-accent)]"
            />
          </div>
        )}
        {error && (
          <p role="alert" className="break-words text-sm text-[var(--ks-red)]">
            {error}
          </p>
        )}
        {!api.rows.length && !api.list.isLoading && !api.list.error && (
          <p className="text-sm text-muted-foreground">
            No imported models yet.
          </p>
        )}
        {api.rows.map(row => (
          <ImportRow
            key={`${row.id}:${row.version}`}
            row={row}
            api={api}
            canEdit={allowed}
            busy={!!progress}
            onResume={() => void resume(row)}
            onRefresh={refresh}
          />
        ))}
      </div>
    </details>
  );
}

function ImportRow({
  row,
  api,
  canEdit,
  busy,
  onResume,
  onRefresh,
}: {
  row: ModelImportRow;
  api: ImportsApi;
  canEdit: boolean;
  busy: boolean;
  onResume: () => void;
  onRefresh: () => Promise<void>;
}) {
  const update = trpc.modelImports.update.useMutation({ retry: false }),
    remove = trpc.modelImports.remove.useMutation({ retry: false });
  const [name, setName] = useState(row.name),
    [transform, setTransform] = useState(row.transform),
    [confirm, setConfirm] = useState(false),
    [error, setError] = useState("");
  const layer = api.layers.find(l => l.id === row.id);
  const pending = busy || update.isPending || remove.isPending;
  const save = async (patch: {
    name?: string;
    transform?: ImportTransform;
    visible?: boolean;
  }) => {
    setError("");
    try {
      await update.mutateAsync({
        importId: row.id,
        expectedVersion: row.version,
        ...patch,
      });
      await onRefresh();
      api.clearPreview(row.id);
    } catch (e) {
      if (conflict(e)) {
        setError(
          "Someone changed this import. It has been reloaded; review the latest placement before trying again."
        );
        api.clearPreview(row.id);
        await onRefresh();
        toast.error(
          "Import changed elsewhere. Latest version reloaded; your change was not saved."
        );
      } else setError(errMsg(e));
    }
  };
  const preview = (patch: Partial<ImportTransform>) => {
    const next = { ...transform, ...patch };
    setTransform(next);
    if (importTransformSchema.safeParse(next).success)
      api.setStyle(row.id, { transform: next });
  };
  return (
    <section
      aria-label={row.name}
      className="space-y-2 rounded-md border border-[var(--ks-rule)] p-3 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong className="break-all text-sm">{row.name}</strong>
        <span>
          {row.format.toUpperCase()} · {sizeText(row.sizeBytes)} ·{" "}
          <span aria-hidden>● </span>
          {row.status} · {fmtNum(row.elementCount)} elements
        </span>
      </div>
      <p className="text-muted-foreground">
        Uploaded by {row.createdByName || "Unknown user"} ·{" "}
        {fmtDateTime(row.createdAt)}
        {row.format === "glb" ? " · Visual reference only" : ""}
      </p>
      {(row.errorMessage || api.errors[row.id]) && (
        <p role="alert" className="break-words text-[var(--ks-red)]">
          {row.errorMessage || api.errors[row.id]}
        </p>
      )}
      {api.progress[row.id] && (
        <p role="status">
          {api.progress[row.id].stage} · {api.progress[row.id].percent}%
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <label className="inline-flex min-h-11 items-center gap-2">
          <input
            type="checkbox"
            checked={row.visible}
            disabled={!canEdit || pending}
            onChange={e => void save({ visible: e.target.checked })}
          />
          Show model
        </label>
        <label className="inline-flex min-h-11 items-center gap-2">
          Opacity (view only)
          <input
            aria-label={`${row.name} opacity (view only)`}
            type="range"
            min={0.05}
            max={1}
            step={0.05}
            value={layer?.opacity ?? 1}
            onChange={e =>
              api.setStyle(row.id, { opacity: Number(e.target.value) })
            }
          />
        </label>
        <label className="inline-flex min-h-11 items-center gap-2">
          <input
            type="checkbox"
            checked={layer?.xray ?? false}
            onChange={e => api.setStyle(row.id, { xray: e.target.checked })}
          />
          X-ray (view only)
        </label>
        {api.errors[row.id] && (
          <Button
            variant="outline"
            className="min-h-11"
            size="sm"
            onClick={api.retry}
          >
            Retry opening
          </Button>
        )}
        {canEdit && row.status === "processing" && (
          <Button
            variant="outline"
            className="min-h-11"
            size="sm"
            disabled={pending}
            onClick={onResume}
          >
            Resume indexing
          </Button>
        )}
      </div>
      {row.meta && (
        <details>
          <summary className="min-h-11 cursor-pointer py-3">
            File details
          </summary>
          <p className="break-words">
            {[
              row.meta.schema,
              row.meta.application,
              row.meta.author,
              row.meta.lengthUnit,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          <p>
            {fmtNum(row.meta.meshCount)} meshes ·{" "}
            {fmtNum(row.meta.triangleCount)} triangles · Origin shift:{" "}
            {row.meta.originShift?.join(", ") ?? "none"}
          </p>
        </details>
      )}
      {canEdit && (
        <details>
          <summary className="min-h-11 cursor-pointer py-3">
            Rename & placement
          </summary>
          <div className="space-y-3">
            <label className="block">
              Name
              <Input
                aria-label={`${row.name} name`}
                className="min-h-11"
                value={name}
                maxLength={160}
                disabled={pending}
                onChange={e => setName(e.target.value)}
              />
            </label>
            <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
              {(["dx", "dy", "dz", "rotationDeg", "scale"] as const).map(
                key => (
                  <label key={key}>
                    {
                      {
                        dx: "Offset X (ft)",
                        dy: "Offset Y (ft)",
                        dz: "Offset Z (ft)",
                        rotationDeg: "Rotation (degrees)",
                        scale: "File units → feet scale",
                      }[key]
                    }
                    <input
                      aria-label={`${row.name} ${key}`}
                      type="number"
                      step="any"
                      className={inputClass}
                      value={
                        Number.isFinite(transform[key]) ? transform[key] : ""
                      }
                      disabled={pending}
                      onChange={e => preview({ [key]: e.target.valueAsNumber })}
                    />
                  </label>
                )
              )}
              <label>
                File up axis
                <select
                  className={inputClass}
                  aria-label={`${row.name} up axis`}
                  value={transform.upAxis}
                  disabled={pending}
                  onChange={e =>
                    preview({ upAxis: e.target.value as "y" | "z" })
                  }
                >
                  <option value="y">Y-up</option>
                  <option value="z">Z-up</option>
                </select>
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span>Units:</span>
              {[
                ["Metres", METRES_TO_FEET],
                ["Feet", 1],
                ["Millimetres", METRES_TO_FEET / 1000],
                ["Inches", 1 / 12],
              ].map(([label, scale]) => (
                <Button
                  key={String(label)}
                  variant="outline"
                  className="min-h-11"
                  size="sm"
                  disabled={pending}
                  onClick={() => preview({ scale: Number(scale) })}
                >
                  {label}
                </Button>
              ))}
            </div>
            <p className="text-muted-foreground">
              IFC meshes are normalized to metres / Y-up by the reader, even
              when the source file uses millimetres. Use Metres unless
              intentionally rescaling. Preview is local until saved.
            </p>
            {!importTransformSchema.safeParse(transform).success && (
              <p role="alert" className="text-[var(--ks-red)]">
                Enter finite offsets, a rotation between −360° and 360°, and a
                positive scale between 0.0001 and 10,000.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                className="min-h-11"
                disabled={
                  pending ||
                  !name.trim() ||
                  !importTransformSchema.safeParse(transform).success
                }
                onClick={() => void save({ name: name.trim(), transform })}
              >
                Save name & placement
              </Button>
              <Button
                className="min-h-11"
                variant="outline"
                disabled={pending}
                onClick={() => {
                  setName(row.name);
                  setTransform(row.transform);
                  api.clearPreview(row.id);
                }}
              >
                Reset preview
              </Button>
              <Button
                className="min-h-11"
                variant="destructive"
                disabled={pending}
                onClick={() => setConfirm(true)}
              >
                Delete import
              </Button>
            </div>
          </div>
        </details>
      )}
      {error && (
        <p role="alert" className="text-[var(--ks-red)]">
          {error}
        </p>
      )}
      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {row.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              The model will be hidden from current views. Its stored file and
              erection history are retained.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                void (async () => {
                  try {
                    await remove.mutateAsync({
                      importId: row.id,
                      expectedVersion: row.version,
                    });
                    forgetImport(row.id);
                    await onRefresh();
                  } catch (e) {
                    toast.error(
                      conflict(e)
                        ? "This import changed elsewhere. Reloaded; nothing deleted."
                        : errMsg(e)
                    );
                    await onRefresh();
                  }
                })();
              }}
            >
              Delete import
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
