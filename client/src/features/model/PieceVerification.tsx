import { FILE_TAB } from "@/lib/links";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { errMsg, fileToBase64 } from "@/lib/format";
import {
  STAGES,
  recordCurrent,
  type WorkspaceRecord,
  type WorkspaceAction,
  type Correction,
} from "@shared/workspace";
import { DrawingEvidencePane, type Evidence } from "./DrawingEvidencePane";
import {
  correctedPiece,
  evidenceIsCurrent,
  type WorkspacePiece,
} from "./workspaceModel";
import type { ModelApi } from "./data";
import { MD } from "./domain";
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
export function PieceVerification({
  piece,
  record,
  api,
  busy,
  onSave,
}: {
  piece: WorkspacePiece;
  record?: WorkspaceRecord;
  api: ModelApi;
  busy: boolean;
  onSave: (action: WorkspaceAction) => Promise<boolean>;
}) {
  const historyUtils=trpc.useUtils();
  const [historyCursor,setHistoryCursor]=useState(0);
  const history=useQuery({queryKey:["pieceHistory",api.projectId,piece.key,api.job.data?.settings.version,historyCursor],queryFn:()=>historyUtils.model.workspaceHistory.fetch({projectId:api.projectId,pieceKey:piece.key,afterId:historyCursor})});
  const current = recordCurrent(record, piece.fingerprint),
    p = piece.geometry
      ? correctedPiece(piece.geometry, current ? record?.correction : undefined)
      : null;
  const [evidence, setEvidence] = useState<Evidence | null>(null),
    [note, setNote] = useState(""),
    [date, setDate] = useState(today()),
    [label, setLabel] = useState("Length"),
    [value, setValue] = useState(""),
    [unit, setUnit] = useState<"ft" | "in" | "count" | "degrees">("ft");
  const [docIds, setDocIds] = useState<number[]>([]),
    [uploading, setUploading] = useState(false);
  const [correction, setCorrection] = useState<Correction | undefined>(
    p
      ? {
          p0: [...p.p0],
          p1: [...p.p1],
          z: p.z,
          endZ: p.endZ ?? p.z,
          depth: p.shape.d,
          width: p.shape.b,
        }
      : undefined
  );
  const docs = trpc.collab.documents.useQuery({ projectId: api.projectId }),
    upload = trpc.collab.upload.useMutation();
  const initial = record?.evidence ?? piece.source[0];
  const disabled = !api.canEdit || busy || uploading || (!!record && !current);
  const save = async (action: WorkspaceAction) => {
    if (await onSave(action)) {
      setNote("");
      setDocIds([]);
    }
  };
  const addPhoto = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    try {
      if (file.size > 10 * 1024 * 1024)
        throw new Error("Use a photo no larger than 10 MB.");
      if (!/^image\/(jpeg|png|webp)$/.test(file.type))
        throw new Error("Choose a JPEG, PNG or WebP photo.");
      const doc = await upload.mutateAsync({
        projectId: api.projectId,
        name: `${piece.name.slice(0, 150)} — ${file.name.slice(0, 70)}`,
        category: "photos",
        revision: "1",
        file: {
          fileName: file.name,
          mimeType: file.type,
          base64: await fileToBase64(file),
        },
      });
      await docs.refetch();
      setDocIds(ids => [...new Set([...ids, doc.id])].slice(0, 10));
      toast.success(
        "Photo uploaded. Save a check or milestone to link it to this piece."
      );
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setUploading(false);
    }
  };
  const evidenceStale =
    record?.review && !evidenceIsCurrent(record.review.evidence, api.sheets);
  return (
    <div className="space-y-4">
      <div className="rounded border p-3">
        <h3 className="font-semibold">{piece.name}</h3>
        <p className="break-all text-xs text-muted-foreground">
          {piece.scope} · {piece.category} · {piece.key}
        </p>
        <p className="mt-1 text-sm">
          {piece.estimated ? "Estimated / illustrative geometry. " : ""}
          {piece.sourceStale ? "Model sources are outdated. " : ""}
          {!piece.geometry
            ? "Not placed in 3D; field milestones can still be recorded. "
            : ""}
          Save form changes before selecting another piece.
        </p>
        {!!record && !current && (
          <div
            role="alert"
            className="mt-2 rounded border border-amber-500 p-2 text-sm"
          >
            Geometry or source revisions changed. Previous checks, corrections
            and milestones are historical and are excluded from current totals.
            Enter a reason below, then start a new review cycle to record this
            version.
            <Button
              className="mt-2 block"
              variant="outline"
              disabled={!api.canEdit || busy || note.trim().length < 5}
              onClick={() =>
                void save({ kind: "rebase", note, documents: docIds })
              }
            >
              Start new review cycle
            </Button>
          </div>
        )}
        {current && record?.review && (
          <p className={evidenceStale ? "text-amber-700 dark:text-amber-400" : "text-green-700 dark:text-green-400"}>
            {evidenceStale
              ? "Evidence attachment or revision changed — check again."
              : "Selected dimensions checked"}{" "}
            · {record.review.author} ·{" "}
            {new Date(record.review.at).toLocaleString()}. This does not certify
            the entire component.
          </p>
        )}
      </div>
      <DrawingEvidencePane
        key={piece.key + piece.fingerprint}
        sheets={api.sheets}
        initial={initial}
        onChange={setEvidence}
        onMeasure={n => {
          setValue(String(Math.round(n * 10000) / 10000));
          setUnit("ft");
        }}
      />
      <div className="rounded border p-3 space-y-3">
        <h4 className="font-semibold">Record evidence and a dimension check</h4>
        <div className="flex flex-wrap gap-2">
          <label className="text-xs">
            Dimension checked
            <Input
              aria-label="Dimension checked"
              value={label}
              maxLength={100}
              onChange={e => setLabel(e.target.value)}
            />
          </label>
          <label className="text-xs">
            Drawing value
            <Input
              aria-label="Checked value"
              type="number"
              step="any"
              value={value}
              onChange={e => setValue(e.target.value)}
            />
          </label>
          <label className="text-xs">
            Unit
            <select
              aria-label="Check unit"
              className="block rounded border bg-background p-2"
              value={unit}
              onChange={e => setUnit(e.target.value as typeof unit)}
            >
              {["ft", "in", "count", "degrees"].map(u => (
                <option key={u}>{u}</option>
              ))}
            </select>
          </label>
        </div>
        {p && (
          <p className="text-xs">
            Current preview: length {p.len.toFixed(4)} ft · start elevation{" "}
            {p.z.toFixed(4)} ft · end elevation {(p.endZ ?? p.z).toFixed(4)} ft
            · section {p.shape.d} × {p.shape.b} in. Compare the intended
            dimension; a drawing measurement alone does not correct geometry.
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            disabled={disabled || !evidence}
            onClick={() =>
              evidence &&
              void save({ kind: "link", evidence, note, documents: docIds })
            }
          >
            Save detail link
          </Button>
          <Button
            disabled={
              disabled ||
              piece.sourceStale ||
              !evidence ||
              !label.trim() ||
              !value.trim() ||
              !Number.isFinite(Number(value))
            }
            onClick={() =>
              evidence &&
              void save({
                kind: "review",
                evidence,
                checks: [{ label, value: Number(value), unit }],
                note,
                documents: docIds,
              })
            }
          >
            Record dimension check
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          Checks record your comparison, author and time. Each new check is
          retained in history; it does not mark all dimensions verified.
        </p>
      </div>
      {correction && (
        <details className="rounded border p-3">
          <summary className="font-semibold cursor-pointer">
            Correct this component in the workspace
          </summary>
          <p className="my-2 text-xs">
            Saved corrections affect this workspace and its CSV only. Original
            builder geometry and adjoining parts stay unchanged. A correction
            clears the current dimension check.
          </p>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
            {(
              ["x0", "y0", "x1", "y1", "z", "endZ", "depth", "width"] as const
            ).map(key => {
              const n =
                key === "x0"
                  ? correction.p0[0]
                  : key === "y0"
                    ? correction.p0[1]
                    : key === "x1"
                      ? correction.p1[0]
                      : key === "y1"
                        ? correction.p1[1]
                        : correction[key];
              return (
                <label className="text-xs" key={key}>
                  {key} ({key === "depth" || key === "width" ? "in" : "ft"})
                  <Input
                    aria-label={`Correction ${key}`}
                    type="number"
                    step="any"
                    value={Number.isFinite(n) ? n : ""}
                    disabled={disabled}
                    onChange={e => {
                      const c = structuredClone(correction),
                        v =
                          e.target.value === "" ? NaN : Number(e.target.value);
                      if (key === "x0") c.p0[0] = v;
                      else if (key === "y0") c.p0[1] = v;
                      else if (key === "x1") c.p1[0] = v;
                      else if (key === "y1") c.p1[1] = v;
                      else c[key] = v;
                      setCorrection(c);
                    }}
                  />
                </label>
              );
            })}
          </div>
          <div className="mt-3 flex gap-2">
            <Button
              disabled={disabled}
              onClick={() =>
                void save({
                  kind: "correction",
                  correction,
                  note,
                  documents: docIds,
                })
              }
            >
              Save component correction
            </Button>
            <Button
              variant="outline"
              disabled={disabled || !record?.correction}
              onClick={() =>
                void save({
                  kind: "correction",
                  correction: null,
                  note,
                  documents: docIds,
                })
              }
            >
              Restore original geometry
            </Button>
          </div>
        </details>
      )}
      <section className="rounded border p-3 space-y-3">
        <h4 className="font-semibold">Piece erection milestones</h4>
        <p className="text-xs">
          Stages are independent. Recording erected does not automatically
          record delivered, bolted, welded or inspected.
        </p>
        <label className="text-xs">
          Work date
          <Input
            aria-label="Work date"
            type="date"
            value={date}
            onChange={e => setDate(e.target.value)}
          />
        </label>
        <div className="flex flex-wrap gap-2">
          {STAGES.map(stage => {
            const done = current && record?.stages[stage];
            return (
              <Button
                key={stage}
                variant={done ? "default" : "outline"}
                disabled={disabled}
                onClick={() =>
                  void save({
                    kind: "stage",
                    stage,
                    done: !done,
                    date,
                    note,
                    documents: docIds,
                  })
                }
              >
                {done ? "Undo " : "Record "}
                {stage}
              </Button>
            );
          })}
        </div>
      </section>
      <section className="rounded border p-3 space-y-2">
        <h4 className="font-semibold">
          Note and supporting photos / documents
        </h4>
        <textarea
          aria-label="Piece update note"
          className="w-full rounded border bg-background p-2 text-sm"
          rows={3}
          maxLength={2000}
          value={note}
          onChange={e => setNote(e.target.value)}
          placeholder="Reason, field observation or drawing reference for the next saved update"
        />
        <label className="text-xs">
          Attach existing job documents (up to 10)
          <select
            aria-label="Supporting documents"
            multiple
            className="block h-24 w-full rounded border bg-background p-2"
            value={docIds.map(String)}
            onChange={e =>
              setDocIds(
                Array.from(e.target.selectedOptions, o =>
                  Number(o.value)
                ).slice(0, 10)
              )
            }
          >
            {docs.data?.map(d => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-xs">
          Upload photo (JPEG/PNG/WebP, 10 MB; requires document upload
          permission)
          <Input
            aria-label="Upload piece photo"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            disabled={!api.canEdit || busy || uploading || docIds.length >= 10}
            onChange={e => {
              void addPhoto(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </label>
        {uploading && <p role="status">Uploading photo…</p>}
        <p className="text-xs">
          Selected attachments and note are linked when you save the next check,
          correction or milestone.
        </p>
      </section>
      <details className="rounded border p-3" open>
        <summary className="font-semibold cursor-pointer">
          Piece history (oldest first, up to 100 per page)
        </summary>
        {history.isLoading && <p role="status">Loading history…</p>}
        {history.error && <p role="alert">{errMsg(history.error)}</p>}
        {historyCursor>0 && <Button variant="outline" onClick={()=>setHistoryCursor(0)}>First page</Button>}
        {history.data?.nextCursor && <Button variant="outline" onClick={()=>setHistoryCursor(history.data!.nextCursor!)}>Next history page</Button>}
        <div className="max-h-80 overflow-auto space-y-3 mt-2">
          {(history.data?.events??[]).map(({event}, i) => (
            <article key={i} className="border-b pb-2 text-xs">
              <b>
                {event.action.kind === "stage"
                  ? `${event.action.stage}: ${event.action.done ? "complete" : "undone"} · work date ${event.action.date}`
                  : event.action.kind === "review"
                    ? "Dimension check"
                    : event.action.kind === "link"
                      ? "Drawing detail linked"
                      : event.action.kind === "rebase"
                        ? "New review cycle"
                        : "Geometry correction"}
              </b>
              <p>
                {event.author} · {new Date(event.at).toLocaleString()}
                {event.fingerprint !== piece.fingerprint
                  ? " · earlier geometry/source"
                  : ""}
              </p>
              {event.action.kind === "review" &&
                event.action.checks.map((c, j) => (
                  <p key={j}>
                    {c.label}: {c.value} {c.unit}
                  </p>
                ))}
              {(event.action.kind === "review" ||
                event.action.kind === "link") && (
                <p>
                  Sheet{" "}
                  {api.sheets.find(
                    s =>
                      s.id ===
                      ("evidence" in event.action
                        ? event.action.evidence.sheetId
                        : -1)
                  )?.sheet ?? event.action.evidence.sheetId}{" "}
                  · Rev {event.action.evidence.rev} · p
                  {event.action.evidence.page}
                </p>
              )}
              <p className="whitespace-pre-wrap">{event.action.note}</p>
              {event.action.documents.map(id => {
                const d = docs.data?.find(d => d.id === id);
                return d?.latest?.url ? (
                  <a
                    key={id}
                    className="mr-2 underline"
                    href={d.latest.url}
                    target={FILE_TAB}
                  >
                    {d.name}
                  </a>
                ) : (
                  <span key={id}>Document #{id} unavailable </span>
                );
              })}
            </article>
          ))}
        </div>
      </details>
    </div>
  );
}
