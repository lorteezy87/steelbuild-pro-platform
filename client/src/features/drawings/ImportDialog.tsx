/**
 * Import drawings (ported from SteelBuild app/import.jsx): a drawing set — combined PDFs, single sheets or images —
 * becomes one row per page. Mark the title block once (sheet no., title, revision boxes, saved per job); every page is
 * then read from the PDF's own text inside each box, or by AI (scans, photos, or when chosen). Check every row, then
 * add: new sheets, or new revisions of sheets already in the register, each stored as its own one-page PDF plus a
 * page image, as a draft revision that needs sign-off.
 */
import {
  ChevronLeft,
  ChevronRight,
  Loader2,
  Maximize2,
  Minus,
  Plus,
  Upload,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { SimpleSelect } from "@/components/ks/Controls";
import { ConfirmDialog } from "./ConfirmDialog";
import { cn } from "@/lib/utils";
import { SET_KINDS } from "@shared/drawings";
import { MAX_PAGES, TB_FIELDS } from "./pdf";
import { nextSetNumber } from "./importModel";
import { type Register } from "./model";
import { MATCH_TONE } from "./importDialogShared";
import { useImportDialog } from "./useImportDialog";

export function ImportDialog({
  reg,
  defaultSetId,
  open,
  onOpenChange,
  onImported,
}: {
  reg: Register & { projectId: number };
  defaultSetId?: number | null;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  /** called after an import added something: the new sheets' and revisions' sheet ids */
  onImported?: (sheetIds: number[]) => void;
}) {
  const dlg = useImportDialog({
    defaultSetId,
    onImported,
    onOpenChange,
    open,
    reg,
  });

  if (!open) return null;

  const isBox = dlg.step === "box" && !!dlg.pv;
  const queuedN = dlg.items.filter(
    i =>
      (i.status === "queued" || i.status === "error") &&
      i.srcIdx != null &&
      i.preview &&
      !i.edited
  ).length;
  const doneN = dlg.items.filter(i => i.status === "done").length;
  const fieldOf = TB_FIELDS.find(f => f.k === dlg.field) ?? TB_FIELDS[0];
  const hiSrc = dlg.pv ? dlg.hi[dlg.pv.key] : null;

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4"
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Import drawings"
        className="flex max-h-[calc(100vh-32px)] w-[min(1180px,100%)] flex-col border border-[var(--ks-rule)] bg-[var(--ks-paper)] shadow-xl"
      >
        {/* Header */}
        <div className="flex flex-wrap items-start gap-3 border-b border-[var(--ks-rule)] px-5 py-4">
          <div className="min-w-[260px] flex-1">
            <div className="text-[17px] font-semibold">Import drawings</div>
            <div className="mt-1 text-[12.5px] text-muted-foreground">
              Each page of a set is one sheet. Mark the title block once; every
              page's sheet no., title and revision are then read{" "}
              {dlg.useAI && dlg.aiAvailable
                ? dlg.offline
                  ? "with offline OCR and PDF text — no uploads to external services"
                  : "by AI (with the PDF's own text)"
                : "from the PDF's own text"}
              . Check every row, then add them. New revisions arrive as drafts
              that need sign-off.
            </div>
          </div>
          <label className="block">
            <div className="label-caps mb-1">New sheets go in</div>
            <div className="w-[240px]">
              <SimpleSelect
                value={dlg.setChoice}
                onChange={v => dlg.setSetChoice(v ?? "none")}
                options={[
                  ...(reg.canEdit ? [{ value: "new", label: "New set…" }] : []),
                  ...reg.sets.map(t => ({
                    value: String(t.id),
                    label: `${t.number} · ${t.name}`,
                  })),
                  { value: "none", label: "Not in a set" },
                ]}
              />
            </div>
          </label>
          {dlg.aiAvailable && (
            <label className="flex items-center gap-2 self-end pb-2 text-[12.5px]">
              <Switch
                checked={dlg.useAI}
                onCheckedChange={dlg.setUseAI}
                disabled={dlg.running}
                aria-label={dlg.offline ? "Read offline (OCR)" : "Read with AI"}
              />{" "}
              {dlg.offline ? "Read offline (OCR)" : "Read with AI"}
            </label>
          )}
          {dlg.tb.data?.readerError && (
            <p role="alert" className="text-xs text-[var(--ks-red-strong)]">
              {dlg.tb.data.readerError}
            </p>
          )}
          <button
            type="button"
            aria-label="Close"
            className="p-1 text-muted-foreground hover:text-foreground"
            onClick={dlg.close}
          >
            <X className="size-5" />
          </button>
        </div>

        <div className="flex min-h-0 flex-col gap-3 overflow-auto px-5 py-4">
          {dlg.setChoice === "new" && !isBox && (
            <div className="flex flex-wrap items-end gap-3 border border-[var(--ks-rule)] bg-[var(--ks-bone)] px-3 py-2.5">
              <label className="w-[130px]">
                <div className="label-caps mb-1">Set no.</div>
                <Input
                  value={dlg.newSet.number}
                  maxLength={32}
                  onChange={e =>
                    dlg.setNewSet(s => ({ ...s, number: e.target.value }))
                  }
                  className="num h-8 bg-[var(--ks-paper)]"
                />
              </label>
              <label className="min-w-[220px] flex-1">
                <div className="label-caps mb-1">New set name</div>
                <Input
                  value={dlg.newSet.name}
                  maxLength={120}
                  placeholder="Seq 4 framing · package S-007"
                  onChange={e =>
                    dlg.setNewSet(s => ({ ...s, name: e.target.value }))
                  }
                  className="h-8 bg-[var(--ks-paper)]"
                />
              </label>
              <label className="w-[170px]">
                <div className="label-caps mb-1">Kind</div>
                <SimpleSelect
                  value={dlg.newSet.kind}
                  onChange={k =>
                    dlg.setNewSet(s => ({
                      ...s,
                      kind: k ?? "erection",
                      number: nextSetNumber(reg.sets, k ?? "erection"),
                    }))
                  }
                  options={SET_KINDS}
                  size="sm"
                />
              </label>
            </div>
          )}

          {isBox && dlg.pv && (
            <div className="flex flex-col gap-3">
              <div>
                <div className="text-[14px] font-semibold">
                  Mark the title block fields
                </div>
                <div className="max-w-[820px] text-[12.5px] text-muted-foreground">
                  Draw three boxes: one around the sheet number, one around the
                  sheet title, one around the revision number or revision block.
                  Pick a field, then drag on the drawing. Each field is read
                  only from its own box on every page. The boxes are saved for
                  this job.
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div
                  role="tablist"
                  aria-label="Title block field"
                  className="flex flex-wrap gap-1.5"
                >
                  {TB_FIELDS.map(f => {
                    const on = dlg.field === f.k,
                      done = dlg.drawn.includes(f.k);
                    return (
                      <button
                        key={f.k}
                        type="button"
                        role="tab"
                        aria-selected={on}
                        onClick={() => dlg.setField(f.k)}
                        className={cn(
                          "flex items-center gap-2 border px-2.5 py-1.5 text-[12px]",
                          on
                            ? "border-[var(--ks-graphite)] bg-[var(--ks-graphite)] font-semibold text-white"
                            : "border-[var(--ks-rule)] bg-[var(--ks-paper)]"
                        )}
                      >
                        <span
                          className="size-2.5 border-2"
                          style={{
                            borderColor: f.color,
                            background: done ? f.color : "transparent",
                          }}
                        />
                        {f.label}
                        {done ? " ✓" : ""}
                      </button>
                    );
                  })}
                </div>
                <div className="ml-2 flex items-center gap-1">
                  <Button
                    type="button"
                    size="icon"
                    variant="outline"
                    className="size-7"
                    aria-label="Zoom out"
                    disabled={dlg.zoom <= 1}
                    onClick={() => dlg.setZoomAt(dlg.zoom / 1.4)}
                  >
                    <Minus className="size-3.5" />
                  </Button>
                  <span className="num w-12 text-center text-[12px]">
                    {Math.round(dlg.zoom * 100)}%
                  </span>
                  <Button
                    type="button"
                    size="icon"
                    variant="outline"
                    className="size-7"
                    aria-label="Zoom in"
                    disabled={dlg.zoom >= 8}
                    onClick={() => dlg.setZoomAt(dlg.zoom * 1.4)}
                  >
                    <Plus className="size-3.5" />
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant="outline"
                    className="size-7"
                    aria-label="Fit page"
                    disabled={dlg.zoom === 1}
                    onClick={() => dlg.setZoomAt(1)}
                  >
                    <Maximize2 className="size-3.5" />
                  </Button>
                </div>
                <div className="ml-auto flex items-center gap-2 text-[12px] text-muted-foreground">
                  <Button
                    type="button"
                    size="icon"
                    variant="outline"
                    className="size-7"
                    aria-label="Previous page"
                    disabled={dlg.pIdx === 0}
                    onClick={() => dlg.setPi(dlg.pIdx - 1)}
                  >
                    <ChevronLeft className="size-4" />
                  </Button>
                  Page {dlg.pIdx + 1} of {dlg.pages.length}
                  <Button
                    type="button"
                    size="icon"
                    variant="outline"
                    className="size-7"
                    aria-label="Next page"
                    disabled={dlg.pIdx >= dlg.pages.length - 1}
                    onClick={() => dlg.setPi(dlg.pIdx + 1)}
                  >
                    <ChevronRight className="size-4" />
                  </Button>
                </div>
              </div>
              <div
                ref={dlg.scrollEl}
                className="relative max-h-[58vh] overflow-auto overscroll-contain border border-[var(--ks-rule)] bg-[var(--ks-gray-soft)] p-3"
              >
                <div
                  ref={dlg.boxEl}
                  onPointerDown={dlg.boxDown}
                  onAuxClick={e => e.preventDefault()}
                  className="relative mx-auto cursor-crosshair touch-none select-none leading-[0]"
                  style={{
                    width: `min(${dlg.zoom * 100}%, ${(54 * dlg.aspect * dlg.zoom).toFixed(2)}vh)`,
                  }}
                >
                  <img
                    src={(hiSrc as string) || dlg.pv.thumb}
                    alt={`${dlg.pv.name} page ${dlg.pv.page}`}
                    draggable={false}
                    onLoad={e => {
                      const im = e.currentTarget;
                      const a = im.naturalWidth / im.naturalHeight;
                      if (a && Math.abs(a - dlg.aspect) > 0.01)
                        dlg.setAspect(a);
                    }}
                    className="pointer-events-none block h-auto w-full bg-[var(--ks-drawing-paper)]"
                  />
                  {TB_FIELDS.map(f => {
                    const r = dlg.boxes[f.k],
                      on = dlg.field === f.k;
                    return (
                      <div
                        key={f.k}
                        className="pointer-events-none absolute"
                        style={{
                          left: `${r.x * 100}%`,
                          top: `${r.y * 100}%`,
                          width: `${r.w * 100}%`,
                          height: `${r.h * 100}%`,
                          border: `${on ? 2 : 1.5}px ${on ? "solid" : "dashed"} ${f.color}`,
                          background: `${f.color}1f`,
                        }}
                      >
                        <span
                          className="absolute bottom-full left-[-1px] whitespace-nowrap bg-[var(--ks-drawing-ink)] px-1 py-0.5 text-[10px] font-semibold leading-none text-[var(--ks-drawing-paper)]"
                          style={{ borderBottom: `2px solid ${f.color}` }}
                        >
                          {f.label}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
              <div className="text-[12px] text-muted-foreground">
                Drawing the{" "}
                <span className="font-semibold text-[var(--ks-accent-ink)]">
                  {fieldOf.label}
                </span>{" "}
                box. Zoom with the buttons or Ctrl + scroll; when zoomed, scroll
                to move around, or hold Space and drag. Check a few pages with
                the arrows so the boxes land on every sheet. {dlg.pv.name} ·
                page {dlg.pv.page}
                {dlg.zoom >= 1.6 && hiSrc === null ? " · sharpening…" : ""}
              </div>
            </div>
          )}

          {!isBox && (
            <label
              onDragOver={e => e.preventDefault()}
              onDrop={e => {
                e.preventDefault();
                if (!dlg.saving && !dlg.running)
                  void dlg.importFiles(Array.from(e.dataTransfer.files));
              }}
              className={cn(
                "relative flex cursor-pointer items-center justify-center gap-3 border border-dashed border-input bg-[var(--ks-paper)] px-4 text-center text-[13px]",
                dlg.items.length ? "py-3" : "py-10"
              )}
            >
              <input
                type="file"
                multiple
                accept=".pdf,application/pdf,image/png,image/jpeg,image/webp"
                disabled={dlg.running || dlg.saving}
                onChange={e => {
                  void dlg.importFiles(Array.from(e.target.files ?? []));
                  e.target.value = "";
                }}
                className="absolute h-px w-px opacity-0"
              />
              <Upload className="size-4 text-muted-foreground" />
              <span>
                {dlg.items.length
                  ? "Add more PDFs or images"
                  : "Drop a drawing set here, or choose PDFs or images"}
                <span className="block text-[12px] text-muted-foreground">
                  Up to {MAX_PAGES} pages per import · each PDF page is one
                  sheet
                </span>
              </span>
            </label>
          )}

          {!isBox && !dlg.running && !dlg.saving && dlg.more.length > 0 && (
            <div className="flex flex-wrap items-center gap-3 border border-[var(--ks-rule)] bg-[var(--ks-bone)] px-3 py-2 text-[12.5px]">
              <span className="min-w-[240px] flex-1">
                {dlg.more[0].from > 1
                  ? `${dlg.more[0].file.name} has more pages (from page ${dlg.more[0].from})`
                  : `${dlg.more[0].file.name} was not added`}
                {dlg.more.length > 1
                  ? `, and ${dlg.more.length - 1} more file${dlg.more.length === 2 ? "" : "s"}`
                  : ""}{" "}
                — over the {MAX_PAGES}-page limit for one import. Add these
                first, then continue.
              </span>
              <Button
                size="sm"
                variant="outline"
                disabled={dlg.items.some(
                  i => i.status !== "added" && i.preview
                )}
                onClick={() => {
                  const q = dlg.more;
                  dlg.setMore([]);
                  void dlg.importFiles(
                    q.map(x => x.file),
                    q.map(x => x.from)
                  );
                }}
              >
                {dlg.more[0].from > 1
                  ? `Continue from page ${dlg.more[0].from}`
                  : "Continue"}
              </Button>
            </div>
          )}

          {dlg.phase && (
            <div className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" /> {dlg.phase}
            </div>
          )}

          {!isBox && dlg.repeating && !dlg.running && (
            <div className="flex flex-wrap items-center gap-3 border border-[color-mix(in_srgb,var(--ks-amber)_35%,var(--ks-rule))] bg-[var(--ks-amber-soft)] px-3 py-2 text-[12.5px]">
              <span className="min-w-[240px] flex-1">
                <span className="font-semibold">
                  Many pages came back with the same{" "}
                  {dlg.repeating === "sheet" ? "sheet number" : "title"}.
                </span>{" "}
                A box is probably catching text every sheet shares. Check the
                crops, tighten the boxes, and read again.
              </span>
              <Button
                size="sm"
                variant="outline"
                onClick={() => dlg.setStep("box")}
              >
                Adjust the boxes
              </Button>
            </div>
          )}

          {!isBox && dlg.items.length > 0 && (
            <div className="overflow-x-auto border border-[var(--ks-rule)] bg-[var(--ks-paper)]">
              <table className="ks-table min-w-[1100px]">
                <thead>
                  <tr>
                    <th style={{ width: 28 }}></th>
                    <th style={{ width: 110 }}>Title block</th>
                    <th style={{ width: 110 }}>Sheet</th>
                    <th>Title</th>
                    <th style={{ width: 62 }}>Rev</th>
                    <th style={{ width: 150 }}>Sequence</th>
                    <th style={{ width: 132 }}>Rev date</th>
                    <th>Revision note</th>
                    <th style={{ width: 180 }}>Register</th>
                  </tr>
                </thead>
                <tbody>
                  {dlg.rows.map(({ i, m, problem }) => {
                    const lock = i.status === "added" || dlg.saving;
                    return (
                      <tr key={i.key} className={i.include ? "" : "opacity-55"}>
                        <td>
                          <Checkbox
                            checked={i.include}
                            disabled={!i.preview || lock}
                            onCheckedChange={v =>
                              dlg.setItem(i.key, { include: v === true })
                            }
                            aria-label={`Include ${i.f.sheet || i.name}`}
                          />
                        </td>
                        <td>
                          <button
                            type="button"
                            className="block h-[52px] w-[100px] cursor-zoom-in overflow-hidden border border-[var(--ks-rule)] bg-[var(--ks-drawing-paper)]"
                            onClick={() =>
                              (i.crop || i.thumb) &&
                              dlg.setView({
                                src: i.crop || i.thumb,
                                caption: `${i.crop ? "Title block · " : ""}${i.name} · page ${i.page}`,
                              })
                            }
                            title={`${i.name} · page ${i.page}`}
                          >
                            {i.crop || i.thumb ? (
                              <img
                                src={i.crop || i.thumb}
                                alt={`Page ${i.page}`}
                                className={cn(
                                  "h-full w-full",
                                  i.crop ? "object-contain" : "object-cover"
                                )}
                              />
                            ) : (
                              <span className="text-[10px] text-muted-foreground">
                                —
                              </span>
                            )}
                          </button>
                        </td>
                        {i.status === "reading" ||
                        (i.status === "queued" && dlg.running) ? (
                          <td
                            colSpan={6}
                            className="text-[12px] text-muted-foreground"
                          >
                            {i.status === "reading"
                              ? "Reading title block…"
                              : "Waiting…"}{" "}
                            <span className="num text-[11px]">
                              {i.name}
                              {i.of > 1 ? ` · p${i.page}` : ""}
                            </span>
                          </td>
                        ) : (
                          <>
                            <td>
                              <Input
                                value={i.f.sheet}
                                maxLength={64}
                                disabled={lock}
                                onChange={e =>
                                  dlg.setF(i.key, "sheet", e.target.value)
                                }
                                placeholder="E-204"
                                className="num h-7 bg-[var(--ks-paper)]"
                                aria-label="Sheet no."
                              />
                            </td>
                            <td>
                              <Input
                                value={i.f.title}
                                maxLength={255}
                                disabled={lock}
                                onChange={e =>
                                  dlg.setF(i.key, "title", e.target.value)
                                }
                                placeholder="Sheet title"
                                className="h-7 bg-[var(--ks-paper)]"
                                aria-label="Title"
                              />
                            </td>
                            <td>
                              <Input
                                value={i.f.rev}
                                inputMode="numeric"
                                disabled={lock}
                                onChange={e =>
                                  dlg.setF(
                                    i.key,
                                    "rev",
                                    e.target.value
                                      .replace(/[^\d]/g, "")
                                      .slice(0, 3)
                                  )
                                }
                                className="num h-7 bg-[var(--ks-paper)]"
                                aria-label="Revision"
                              />
                            </td>
                            <td>
                              <SimpleSelect
                                value={
                                  i.f.seqId == null ? null : String(i.f.seqId)
                                }
                                onChange={v =>
                                  dlg.setF(i.key, "seqId", v ? Number(v) : null)
                                }
                                options={reg.sequences.map(s => ({
                                  value: String(s.id),
                                  label: s.name,
                                }))}
                                allowNone
                                size="sm"
                                disabled={lock}
                              />
                            </td>
                            <td>
                              <Input
                                type="date"
                                value={i.f.revDate}
                                max={reg.today}
                                disabled={lock}
                                onChange={e =>
                                  dlg.setF(i.key, "revDate", e.target.value)
                                }
                                className="h-7 bg-[var(--ks-paper)]"
                                aria-label="Revision date"
                              />
                            </td>
                            <td>
                              <Input
                                value={i.f.revDesc}
                                maxLength={600}
                                disabled={lock}
                                onChange={e =>
                                  dlg.setF(i.key, "revDesc", e.target.value)
                                }
                                placeholder="What changed"
                                className="h-7 bg-[var(--ks-paper)]"
                                aria-label="Revision note"
                              />
                            </td>
                          </>
                        )}
                        <td className="text-[12px]">
                          {i.status === "added" ? (
                            <span className="font-semibold text-[var(--ks-green)]">
                              {i.note || "Added"}
                            </span>
                          ) : problem &&
                            i.status !== "queued" &&
                            i.status !== "reading" ? (
                            <span
                              className={cn(
                                "font-semibold",
                                i.status === "error" || dlg.dupes.has(i.key)
                                  ? "text-[var(--ks-red-strong)]"
                                  : MATCH_TONE[m.kind]
                              )}
                            >
                              {problem}
                            </span>
                          ) : i.status === "done" ? (
                            <span
                              className={cn(
                                "font-semibold",
                                MATCH_TONE[m.kind]
                              )}
                            >
                              {m.label}
                            </span>
                          ) : null}
                          {m.kind === "clash" &&
                            i.status !== "error" &&
                            i.status !== "added" && (
                              <button
                                type="button"
                                className="block text-[var(--ks-accent-ink)] underline"
                                onClick={() =>
                                  dlg.setF(i.key, "sheet", m.x.sheetNumber)
                                }
                              >
                                Use {m.x.sheetNumber}
                              </button>
                            )}
                          {m.kind === "new" &&
                            m.assumed &&
                            i.status === "done" && (
                              <div className="text-[11px] text-[var(--ks-amber)]">
                                Rev 0 assumed (none read)
                              </div>
                            )}
                          {m.kind === "older" && i.status === "done" && (
                            <div className="text-[11px] text-muted-foreground">
                              A new issue after lettered review rounds? Type the
                              next number: R{m.top + 1}.
                            </div>
                          )}
                          {i.letter && i.status === "done" && !i.edited && (
                            <div className="text-[11px] text-muted-foreground">
                              Rev {i.letter} read as R{i.f.rev} (A=1, B=2)
                            </div>
                          )}
                          {i.note && i.status === "done" && !i.edited && (
                            <div
                              className={cn(
                                "text-[11px]",
                                i.noteWarn
                                  ? "text-[var(--ks-amber)]"
                                  : "text-muted-foreground"
                              )}
                            >
                              {i.note}
                            </div>
                          )}
                          {i.conf != null && i.status === "done" && (
                            <div
                              className={cn(
                                "text-[11px]",
                                i.conf < 0.6
                                  ? "text-[var(--ks-red-strong)]"
                                  : "text-muted-foreground"
                              )}
                            >
                              {i.conf < 0.6
                                ? "Low confidence — check it"
                                : `${i.via === "ocr" ? "Offline OCR score" : "Read by AI"} · ${Math.round(i.conf * 100)}%`}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--ks-rule)] px-5 py-3">
          <span className="mr-auto text-[12px] text-muted-foreground">
            {isBox
              ? `${dlg.pages.length} page${dlg.pages.length === 1 ? "" : "s"} ready to read`
              : dlg.items.length
                ? `${dlg.ready.length} of ${dlg.items.filter(i => i.status !== "added").length} ready to add${dlg.notReady.length ? ` · ${dlg.notReady.length} need attention (left out)` : ""}${dlg.setProblem ? ` · ${dlg.setProblem}` : ""}`
                : ""}
          </span>
          {dlg.running ? (
            <Button variant="outline" onClick={() => dlg.ctl.current?.abort()}>
              Stop
            </Button>
          ) : isBox && doneN ? (
            <Button variant="outline" onClick={() => dlg.setStep("review")}>
              Back to results
            </Button>
          ) : (
            <Button variant="outline" disabled={dlg.saving} onClick={dlg.close}>
              {dlg.items.some(i => i.status === "added") ? "Close" : "Cancel"}
            </Button>
          )}
          {isBox ? (
            <Button
              disabled={dlg.running || !dlg.canRead}
              onClick={() => void dlg.readTitleBlocks()}
            >
              {queuedN
                ? `Read ${queuedN} title block${queuedN === 1 ? "" : "s"}`
                : "Read again (keeps hand corrections)"}
            </Button>
          ) : (
            <>
              {dlg.canRead && dlg.pages.length > 0 && !dlg.saving && (
                <Button
                  variant="outline"
                  disabled={dlg.running}
                  onClick={() => dlg.setStep("box")}
                >
                  Adjust title block boxes
                </Button>
              )}
              <Button
                disabled={
                  !dlg.ready.length ||
                  dlg.running ||
                  dlg.saving ||
                  !!dlg.setProblem
                }
                onClick={() => void dlg.apply()}
              >
                {dlg.saving ? "Adding…" : `Add ${dlg.ready.length} to register`}
              </Button>
            </>
          )}
        </div>
      </div>

      {dlg.view && (
        <div
          className="fixed inset-0 z-[60] grid place-items-center bg-black/70 p-6"
          onClick={() => dlg.setView(null)}
          role="presentation"
        >
          <figure
            className="max-h-full max-w-full"
            onClick={e => e.stopPropagation()}
          >
            <img
              src={dlg.view.src}
              alt={dlg.view.caption}
              className="max-h-[85vh] max-w-[90vw] bg-[var(--ks-drawing-paper)] object-contain"
            />
            <figcaption className="mt-2 flex items-center justify-between gap-4 text-[12.5px] text-white">
              {dlg.view.caption}
              <Button
                size="sm"
                variant="outline"
                onClick={() => dlg.setView(null)}
              >
                Close
              </Button>
            </figcaption>
          </figure>
        </div>
      )}
      <ConfirmDialog
        open={!!dlg.confirm}
        title={dlg.confirm?.title ?? ""}
        body={dlg.confirm?.body ?? ""}
        confirmLabel={dlg.confirm?.label ?? "OK"}
        onCancel={() => dlg.setConfirm(null)}
        onConfirm={() => {
          const c = dlg.confirm;
          dlg.setConfirm(null);
          c?.run();
        }}
      />
    </div>
  );
}
