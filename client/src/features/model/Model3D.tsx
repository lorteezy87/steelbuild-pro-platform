/** Model filters, lazy 3D / Plan view, selection details, legends and placement notes. */
import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import { useFullscreen } from "@/hooks/useFullscreen";
import {
  FullscreenButton,
  FullscreenViewerBar,
} from "@/components/ks/FullscreenButton";
import { X } from "lucide-react";
import { SimpleSelect } from "@/components/ks/Controls";
import { cn } from "@/lib/utils";
import {
  MD,
  STATES,
  elevText,
  plural,
  type ReadRec,
  type Settings,
  type SheetLite,
} from "./domain";
import { Note } from "./sections";
import { MS, SEL_COLOR, TONES } from "./space";
import {
  PlanView,
  View3D,
  webglOk,
  MarksControl,
  useModelLabels,
  MODEL_LABEL_NAMES,
  type CamView,
  type ColorBy,
} from "./View3D";
import { sequenceColor } from "./three/types";
import { lenText } from "./lengthText";
import { useImports } from "./imports/useImports";
import {
  isStairKey,
  MODEL_SOURCES,
  modelSource,
  readModelSource,
  withStairs,
  writeModelSource,
  type ModelSource,
} from "./combinedModel";
import { ImportedModelsPanel } from "./imports/ImportedModelsPanel";
import { ImportProperties } from "./imports/ImportProperties";
import { UploadedModelControls } from "./imports/UploadedModelControls";
import {
  NO_UPLOAD_FILTER,
  placedBox,
  uploadVisibleKeys,
  type UploadFilter,
} from "./imports/uploadFilters";

export function Model3D({
  projectId,
  canEdit = false,
  importsInitiallyOpen = false,
  sheets,
  recs,
  cfg,
  seqName,
  openSheet,
  renderBulk,
  onOpenStairs,
}: {
  projectId: number;
  canEdit?: boolean;
  importsInitiallyOpen?: boolean;
  sheets: SheetLite[];
  recs: ReadRec[];
  cfg: Settings;
  seqName: Map<string, string>;
  openSheet: (sheetId: number, opts?: { rev?: number; tab?: "model" }) => void;
  renderBulk?: (keys: string[], clear: () => void) => ReactNode;
  /** Opens the Stair builder, where the stair flights shown here are entered. */
  onOpenStairs?: () => void;
}) {
  const [lvl, setLvl] = useState(""),
    [seq, setSeq] = useState(""),
    [done, setDone] = useState(false);
  const [selection, setSelection] = useState<{
    keys: string[];
    multi: boolean;
  }>({ keys: [], multi: false });
  const [cam, setCam] = useState<CamView | null>(null);
  const [focus, setFocus] = useState<{ key: string; n: number } | null>(null);
  // Level and piece-type choices for the uploaded model. Kept on this device for this visit only.
  const [upFilter, setUpFilter] = useState<UploadFilter>(NO_UPLOAD_FILTER);
  const [noGL, setNoGL] = useState(
    () => typeof document === "undefined" || !webglOk()
  );
  const [mode, setMode] = useState<"3d" | "plan">("3d");
  const [colorBy, setColorBy] = useState<ColorBy>("steel");
  const [measuring, setMeasuring] = useState(false);
  const [edges, setEdges] = useState(true);
  const [labels, setLabels] = useModelLabels();
  const fsRef = useRef<HTMLDivElement>(null);
  const fs = useFullscreen(fsRef);
  const imports = useImports(projectId);
  // The framing placed from plans, plus the flights entered in the Stair builder (set down beside the framing).
  const framing = useMemo(
    () => MS.build(sheets, recs, cfg),
    [sheets, recs, cfg]
  );
  const flights = useMemo(() => cfg.stairs ?? [], [cfg.stairs]);
  const sheetName = useCallback(
    (id: number) => sheets.find(x => x.id === id)?.sheet,
    [sheets]
  );
  const all = useMemo(
    () => withStairs(framing, framing, flights, {}, sheetName),
    [framing, flights, sheetName]
  );
  const built = useMemo(
    () =>
      lvl || seq || done
        ? withStairs(
            MS.build(sheets, recs, cfg, { lvl, seq, done }),
            framing,
            flights,
            { lvl, seq, done },
            sheetName
          )
        : all,
    [all, framing, flights, sheetName, sheets, recs, cfg, lvl, seq, done]
  );
  // A job can have a model built from its drawings and an uploaded IFC/GLB. They are two pictures of the same steel,
  // so one is shown at a time unless the user asks for both. The choice is remembered per job on this device.
  const [sourceChoice, setSourceChoice] = useState<string | null>(() =>
    readModelSource(projectId)
  );
  const hasBuilt = all.pieces.length + all.cols.length > 0;
  const hasUploaded = imports.rows.some(row => row.status === "ready");
  const { source, canChoose } = modelSource(
    sourceChoice,
    hasBuilt,
    hasUploaded
  );
  const m = useMemo(
    () => (source === "uploaded" ? { ...built, pieces: [], cols: [] } : built),
    [built, source]
  );
  const loadedLayers = useMemo(
    () => (source === "built" ? [] : imports.layers),
    [imports.layers, source]
  );
  // The indexed pieces of the uploads in view, and what the level and piece-type choices leave showing.
  const uploadPieces = useMemo(() => {
    const shown = new Set(loadedLayers.filter(l => l.visible).map(l => l.id));
    return imports.pieces.filter(p => shown.has(p.importId));
  }, [imports.pieces, loadedLayers]);
  const uploadKeys = useMemo(
    () =>
      uploadVisibleKeys(
        uploadPieces,
        loadedLayers
          .filter(l => l.visible)
          .flatMap(l => l.parsed.pieceBounds.map(([key]) => key)),
        upFilter
      ),
    [uploadPieces, loadedLayers, upFilter]
  );
  const layers = useMemo(
    () =>
      uploadKeys
        ? loadedLayers.map(l => ({ ...l, keys: uploadKeys }))
        : loadedLayers,
    [loadedLayers, uploadKeys]
  );
  // An uploaded model that is switched on but not drawn yet is still being read in the browser.
  const uploadLoading =
    source !== "built" &&
    imports.rows.filter(
      row => row.status === "ready" && row.visible && !imports.errors[row.id]
    ).length > imports.layers.length;
  const available = useMemo(
    () =>
      new Set([
        ...m.pieces.map(q => q.key),
        ...m.cols.map(c => c.key),
        ...layers
          .filter(l => l.visible)
          .flatMap(l =>
            l.parsed.pieceBounds
              .map(([key]) => key)
              .filter(key => !l.keys || l.keys.has(key))
          ),
      ]),
    [m, layers]
  );
  const selected = useMemo(
    () => selection.keys.filter(key => available.has(key)),
    [selection.keys, available]
  );
  const sel = selected.length === 1 ? selected[0] : null;
  const pieceKeys = useMemo(() => {
    // Stair builder pieces are not read pieces: they have no review state to change in bulk.
    const pieces = new Set(
      m.pieces.filter(q => !isStairKey(q.key)).map(q => q.key)
    );
    return selected.filter(key => pieces.has(key));
  }, [m, selected]);
  const view = noGL ? "plan" : mode;
  const q = sel ? m.pieces.find(x => x.key === sel) || null : null;
  const c = sel && !q ? m.cols.find(x => x.key === sel) || null : null;
  const importedPiece =
    sel && source !== "built"
      ? imports.pieces.find(p => p.key === sel)
      : undefined;
  // The selected uploaded piece's drawn box, placed in model feet by its upload's saved placement.
  const importedBox = useMemo(() => {
    if (!sel) return null;
    for (const l of layers) {
      const hit = l.parsed.pieceBounds.find(([key]) => key === sel);
      if (hit) return placedBox(hit[1], l.transform);
    }
    return null;
  }, [sel, layers]);
  const importedNode = sel
    ? layers.find(l => l.visible && l.parsed.nodes[sel])?.parsed.nodes[sel]
    : null;
  const empty =
    !m.pieces.length &&
    !m.cols.length &&
    !(
      source !== "built" &&
      imports.rows.some(row => row.visible && row.status === "ready")
    );
  const clear = useCallback(() => setSelection({ keys: [], multi: false }), []);
  const pick = useCallback(
    (key: string | null, additive = false) => {
      if (!key) return clear();
      setSelection(previous => {
        if (!additive) return { keys: [key], multi: false };
        const keys = previous.keys.filter(k => available.has(k));
        return {
          keys: keys.includes(key)
            ? keys.filter(k => k !== key)
            : [...keys, key],
          multi: true,
        };
      });
    },
    [available, clear]
  );
  const failGL = useCallback(() => setNoGL(true), []);
  const changeUploadFilter = useCallback((next: UploadFilter) => {
    setUpFilter(next);
    setSelection({ keys: [], multi: false });
    // A new level is a new picture: bring what is left into view.
    setCam({ v: "fit", n: Date.now() });
  }, []);
  /** A found piece is selected and brought into view, even if a level or type choice was hiding it. */
  const findUploaded = useCallback(
    (key: string) => {
      if (uploadKeys && !uploadKeys.has(key)) setUpFilter(NO_UPLOAD_FILTER);
      setSelection({ keys: [key], multi: false });
      setFocus({ key, n: Date.now() });
    },
    [uploadKeys]
  );
  const selectFound = useCallback(
    (keys: string[]) => {
      if (uploadKeys && keys.some(key => !uploadKeys.has(key)))
        setUpFilter(NO_UPLOAD_FILTER);
      setSelection({ keys, multi: keys.length > 1 });
    },
    [uploadKeys]
  );
  const chip = (
    on: boolean,
    label: string,
    run: () => void,
    disabled?: boolean
  ) => (
    <button
      type="button"
      aria-pressed={on}
      disabled={disabled}
      onClick={run}
      className={cn(
        "rounded-md border px-2.5 py-1 text-[12px] font-medium text-[var(--ks-ink)] transition-colors hover:border-[var(--ks-accent)] focus-visible:outline-2 focus-visible:outline-[var(--ks-accent)] disabled:cursor-not-allowed disabled:opacity-50",
        on
          ? "border-[var(--ks-accent)] bg-[var(--ks-accent-soft)]"
          : "border-[var(--ks-rule)] bg-[var(--ks-paper)]"
      )}
    >
      {label}
    </button>
  );
  return (
    <div className="flex flex-col gap-3 text-[var(--ks-ink)]">
      <ImportedModelsPanel
        api={imports}
        canEdit={canEdit}
        initiallyOpen={importsInitiallyOpen}
      />
      {canChoose && (
        <div
          className="flex flex-wrap items-center gap-2 text-[13px]"
          role="radiogroup"
          aria-label="Model to view"
        >
          <span className="text-muted-foreground">Model to view</span>
          <div className="inline-flex overflow-hidden rounded-md border border-[var(--ks-rule)]">
            {MODEL_SOURCES.map(option => (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={source === option.value}
                title={option.hint}
                className={cn(
                  "border-r border-[var(--ks-rule)] px-3 py-1.5 last:border-r-0",
                  source === option.value
                    ? "bg-[var(--ks-accent-soft)] font-medium text-[var(--ks-ink)]"
                    : "text-muted-foreground hover:bg-[var(--ks-surface)]"
                )}
                onClick={() => {
                  setSourceChoice(option.value as ModelSource);
                  writeModelSource(projectId, option.value as ModelSource);
                  clear();
                }}
              >
                {option.label}
              </button>
            ))}
          </div>
          <span className="text-[12px] text-muted-foreground">
            {source === "built"
              ? "The uploaded model is hidden."
              : source === "uploaded"
                ? "The model built from the drawings is hidden. Review and bulk actions apply to the built model."
                : "Both are overlaid."}
          </span>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <div className="w-48">
          <SimpleSelect
            size="sm"
            value={lvl || "any"}
            onChange={v => {
              setLvl(v === "any" || !v ? "" : v);
              clear();
            }}
            options={[
              { value: "any", label: "All levels" },
              ...all.levels
                .filter(l => l.name)
                .map(l => ({
                  value: l.name,
                  label:
                    l.name + (l.tos != null ? " · " + elevText(l.tos) : ""),
                })),
            ]}
          />
        </div>
        {all.seqs.length > 0 && (
          <div className="w-52">
            <SimpleSelect
              size="sm"
              value={seq || "any"}
              onChange={v => {
                setSeq(v === "any" || !v ? "" : v);
                clear();
              }}
              options={[
                { value: "any", label: "All sequences" },
                ...all.seqs.map(s => ({
                  value: s,
                  label: seqName.get(s) || "Sequence " + s,
                })),
              ]}
            />
          </div>
        )}
        {chip(!done, "All pieces", () => {
          setDone(false);
          clear();
        })}
        {chip(done, "Accepted only", () => {
          setDone(true);
          clear();
        })}
        <label className="inline-flex items-center gap-2 text-[12px] text-muted-foreground">
          Color by
          <select
            aria-label="Color by"
            value={colorBy}
            onChange={e => setColorBy(e.target.value as ColorBy)}
            className="rounded-md border border-[var(--ks-rule)] bg-[var(--ks-paper)] px-2 py-1 text-[12px] text-[var(--ks-ink)] focus-visible:outline-2 focus-visible:outline-[var(--ks-accent)]"
          >
            <option value="steel">Steel</option>
            <option value="review">Review state</option>
            <option value="sequence">Sequence</option>
          </select>
        </label>
        {view === "3d" && <MarksControl value={labels} onChange={setLabels} />}
        {view === "3d" &&
          !empty &&
          chip(edges, "Edges", () => setEdges(on => !on))}
        {view === "3d" &&
          !empty &&
          chip(measuring, "Measure", () => setMeasuring(on => !on))}
        <span className="ml-auto inline-flex flex-wrap gap-1.5">
          {chip(view === "3d", "3D", () => setMode("3d"), noGL)}
          {chip(view === "plan", "Plan", () => {
            setMeasuring(false);
            setMode("plan");
          })}
          {view === "3d" && (
            <>
              {chip(false, "Fit", () => setCam({ v: "fit", n: Date.now() }))}
              {chip(false, "From above", () =>
                setCam({ v: "top", n: Date.now() })
              )}
              {chip(false, "Angled", () => setCam({ v: "3d", n: Date.now() }))}
            </>
          )}
          <FullscreenButton
            active={fs.active}
            onToggle={fs.toggle}
            className="h-[30px]"
          />
        </span>
      </div>
      <div
        ref={fsRef}
        data-fs-bare
        className="relative h-[clamp(320px,calc(100vh-260px),1600px)] overflow-hidden rounded-lg border border-[var(--ks-rule)] bg-[var(--ks-paper)]"
      >
        <FullscreenViewerBar
          active={fs.active}
          onExit={fs.exit}
          views={
            view === "3d" && !empty
              ? [
                  {
                    label: "Fit",
                    onClick: () => setCam({ v: "fit", n: Date.now() }),
                  },
                  {
                    label: "From above",
                    onClick: () => setCam({ v: "top", n: Date.now() }),
                  },
                  {
                    label: "Angled",
                    onClick: () => setCam({ v: "3d", n: Date.now() }),
                  },
                  {
                    label: measuring ? "Measuring: on" : "Measure",
                    onClick: () => setMeasuring(on => !on),
                  },
                  {
                    label: "Marks: " + MODEL_LABEL_NAMES[labels],
                    onClick: () =>
                      setLabels(
                        labels === "off"
                          ? "marks"
                          : labels === "marks"
                            ? "marks+size"
                            : "off"
                      ),
                  },
                ]
              : []
          }
        />
        {empty ? (
          <div className="grid h-full place-items-center p-6 text-center text-[13px] text-muted-foreground">
            {source === "uploaded" && canChoose ? (
              <p className="max-w-md">
                The uploaded model is switched off. Open Imported models above
                and tick Show model, or choose Built from drawings.
              </p>
            ) : m.unplaced.length ? (
              <div className="max-w-md space-y-3">
                <p>
                  Nothing is in the 3D model yet. Framing plans are built by the
                  Auto builder. Stairs are built one flight at a time in the
                  Stair builder, and show here as soon as a flight has its
                  heights and size.
                </p>
                {onOpenStairs && m.unplaced.some(u => /stair/i.test(u.why)) && (
                  <button
                    type="button"
                    className="rounded-md border border-[var(--ks-accent)] bg-[var(--ks-accent-soft)] px-3 py-1.5 text-[13px] font-medium text-[var(--ks-ink)]"
                    onClick={onOpenStairs}
                  >
                    Open the Stair builder
                  </button>
                )}
              </div>
            ) : (
              "Nothing to show yet: read the sheets first."
            )}
          </div>
        ) : view === "3d" ? (
          <>
            {uploadLoading && (
              <p
                role="status"
                className="pointer-events-none absolute left-1/2 top-3 z-10 -translate-x-1/2 rounded-md border border-[var(--ks-rule)] bg-[var(--ks-paper)] px-3 py-1.5 text-[12.5px] text-muted-foreground shadow-sm"
              >
                Loading the uploaded model…
              </p>
            )}
            <View3D
              model={m}
              imports={layers}
              sel={sel}
              selected={selected}
              colorBy={colorBy}
              labels={labels}
              edges={edges}
              measuring={measuring}
              onMeasuringChange={setMeasuring}
              view={cam}
              focus={focus}
              onPick={pick}
              onNoGL={failGL}
              label={
                "3D model: " +
                plural(m.pieces.length, "piece") +
                ", " +
                plural(m.cols.length, "column")
              }
            />
            {source !== "built" && uploadPieces.length > 0 && (
              <UploadedModelControls
                pieces={uploadPieces}
                filter={upFilter}
                onFilter={changeUploadFilter}
                onFind={findUploaded}
                onSelectAll={selectFound}
              />
            )}
          </>
        ) : (
          <PlanView
            model={m}
            sel={sel}
            selected={selected}
            colorBy={colorBy}
            onPick={pick}
          />
        )}
        {(importedPiece || importedNode) && (
          <div
            data-fs-card
            className="absolute right-2.5 top-2.5 max-h-[calc(100%-30px)] w-[min(350px,calc(100%-20px))] overflow-auto"
          >
            <ImportProperties
              piece={importedPiece}
              box={importedBox}
              nodeName={importedNode}
              projectId={projectId}
              canPlan={canEdit}
              onClose={clear}
            />
          </div>
        )}
        {noGL && !empty && (
          <span
            role="status"
            data-fs-below-bar
            className="pointer-events-none absolute left-2.5 top-2.5 rounded-md border border-[var(--ks-rule)] bg-[var(--ks-paper)] px-2 py-1 text-xs text-muted-foreground"
          >
            3D unavailable on this device · Drawing plan shown; imported
            geometry requires WebGL 2
          </span>
        )}
        {(q || c) && (
          <div
            role="status"
            data-fs-card
            className="absolute right-2.5 top-2.5 flex max-h-[calc(100%-80px)] w-[min(300px,calc(100%-20px))] flex-col gap-1.5 overflow-auto rounded-lg border border-[var(--ks-rule)] bg-[var(--ks-paper)] p-3 text-[12px] shadow-md"
          >
            <div className="flex items-baseline justify-between gap-2">
              <b className="num text-[14px]">
                {q
                  ? MD.pieceName(q)
                  : [c!.mark, c!.size].filter(Boolean).join(" ") || "Column"}
              </b>
              <button
                type="button"
                aria-label="Clear selection"
                onClick={clear}
                className="rounded p-1 text-muted-foreground hover:text-[var(--ks-ink)] focus-visible:outline-2 focus-visible:outline-[var(--ks-accent)]"
              >
                <X className="size-4" />
              </button>
            </div>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
              <dt className="text-muted-foreground">Mark</dt>
              <dd className="num break-words">
                {(q || c)!.mark || (
                  <i className="text-muted-foreground">
                    {q && isStairKey(q.key)
                      ? "No mark entered"
                      : "No mark on drawing"}
                  </i>
                )}
              </dd>
              <dt className="text-muted-foreground">Size</dt>
              <dd className="num break-words">
                {(q || c)!.size ||
                  (q && isStairKey(q.key)
                    ? "Not sized (illustrative)"
                    : "Unknown section")}
              </dd>
              {(q || c)!.desc && (
                <>
                  <dt className="text-muted-foreground">Description</dt>
                  <dd className="break-words">{(q || c)!.desc}</dd>
                </>
              )}
            </dl>
            {q ? (
              <>
                <span>
                  {(isStairKey(q.key)
                    ? "Stair"
                    : q.k === "joist"
                      ? "Joist"
                      : "Beam") +
                    " · " +
                    lenText(q.len) +
                    (q.lb != null ? " · " + MD.lb(q.lb) : "")}
                </span>
                <span>
                  {isStairKey(q.key)
                    ? q.lvl +
                      " · elevation " +
                      elevText(Math.min(q.z, q.endZ ?? q.z)) +
                      (q.endZ != null && q.endZ !== q.z
                        ? " to " + elevText(Math.max(q.z, q.endZ))
                        : "") +
                      " · source: " +
                      q.sheet
                    : (q.lvl || "No level") +
                      " · top of steel " +
                      (q.noElev ? "not set" : elevText(q.z)) +
                      " · " +
                      q.sheet +
                      " Rev " +
                      q.rev}
                </span>
                {q.seq && (
                  <span>{seqName.get(q.seq) || "Sequence " + q.seq}</span>
                )}
                <span className="font-semibold">{STATES[q.st]}</span>
                {q.sid > 0 && (
                  <button
                    type="button"
                    className="self-start text-[var(--ks-accent-ink)] hover:underline"
                    onClick={() =>
                      openSheet(
                        q.sid,
                        isStairKey(q.key) ? {} : { rev: q.rev, tab: "model" }
                      )
                    }
                  >
                    Open in viewer
                  </button>
                )}
                {isStairKey(q.key) && onOpenStairs && (
                  <button
                    type="button"
                    className="self-start text-[var(--ks-accent-ink)] hover:underline"
                    onClick={onOpenStairs}
                  >
                    Edit in the Stair builder
                  </button>
                )}
              </>
            ) : (
              <>
                <span>
                  {"Column · " +
                    elevText(c!.z0) +
                    " to " +
                    elevText(c!.z1) +
                    (c!.stub ? " (base not set: 12 ft shown)" : "")}
                </span>
                <span>{(c!.lvl || "No level") + " · " + c!.sheet}</span>
                <button
                  type="button"
                  className="self-start text-[var(--ks-accent-ink)] hover:underline"
                  onClick={() => openSheet(c!.sid, { tab: "model" })}
                >
                  Open in viewer
                </button>
              </>
            )}
          </div>
        )}
        {selection.multi && pieceKeys.length >= 1 && renderBulk ? (
          <div className="pointer-events-none absolute inset-x-3 bottom-3 z-20">
            <div className="pointer-events-auto">
              {renderBulk(pieceKeys, clear)}
            </div>
          </div>
        ) : (
          selected.length > 1 && (
            <div
              role="status"
              className="absolute bottom-3 left-3 flex items-center gap-3 rounded-md border border-[var(--ks-rule)] bg-[var(--ks-paper)] px-3 py-2 text-[12px] shadow-sm"
            >
              <span>{plural(selected.length, "member")} selected</span>
              <button
                type="button"
                onClick={clear}
                className="text-[var(--ks-accent-ink)] hover:underline"
              >
                Clear
              </button>
            </div>
          )
        )}
      </div>
      <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span>
          {view === "3d"
            ? "Drag to orbit · Right-drag to pan · Scroll to zoom · Double-click to focus"
            : "Click a member to select"}
        </span>
        <span>
          Shift / Ctrl / Cmd-click to multi-select
          {view === "3d"
            ? " · F fit · T top · A angled · Esc clear"
            : " · Esc clear"}
        </span>
      </div>
      <div
        className="flex flex-wrap gap-x-4 gap-y-1.5 text-[12px]"
        aria-label="Model color legend"
      >
        {colorBy === "review" ? (
          TONES.map(([key, label, token, hex]) => (
            <span key={key} className="inline-flex items-center gap-1.5">
              <i
                className="inline-block size-3 rounded-sm"
                style={{ background: `var(${token}, ${hex})` }}
              />
              {label}
            </span>
          ))
        ) : colorBy === "sequence" ? (
          <>
            {all.seqs.map(s => (
              <span key={s} className="inline-flex items-center gap-1.5">
                <i
                  className="inline-block size-3 rounded-sm"
                  style={{ background: sequenceColor(s, all.seqs) }}
                />
                {seqName.get(s) || "Sequence " + s}
              </span>
            ))}
            {(m.pieces.some(p => !p.seq) || m.cols.some(c => !c.seq)) && (
              <span className="inline-flex items-center gap-1.5">
                <i
                  className="inline-block size-3 rounded-sm"
                  style={{ background: sequenceColor("", all.seqs) }}
                />
                No sequence
              </span>
            )}
          </>
        ) : (
          <span className="inline-flex items-center gap-1.5">
            <i
              className="inline-block size-3 rounded-sm"
              style={{ background: "#76818b" }}
            />
            Mill-scale steel
          </span>
        )}
        <span className="inline-flex items-center gap-1.5">
          <i
            className="inline-block size-3 rounded-sm"
            style={{ background: SEL_COLOR[1] }}
          />
          Selected
        </span>
      </div>
      <Note>
        Pieces sit at their sheet’s top-of-steel elevation (set it on the Sheets
        list where the reader didn’t find one); sheets are placed together by
        the grid lines they share. Sections use nominal dimensions, not exact
        AISC profiles. Joist webs, plates, anchors and foundations are
        illustrative, not fabrication or foundation details.
        {m.groups > 1
          ? " Sheets that share no grid lines with the rest are placed apart, to the east. Plans without grid lines are joined at their match lines by the Auto builder."
          : ""}
      </Note>
      {source !== "uploaded" && all.stairLayers.length > 0 && (
        <Note>
          Stairs from the Stair builder:{" "}
          {all.stairLayers
            .map(
              l =>
                `${l.group} (${l.flights} flight${l.flights === 1 ? "" : "s"}, ${l.checked} checked)`
            )
            .join(", ")}
          . Each stair is set down beside the framing, not at its place in the
          building. Stringers are sized as entered; treads, landings and rails
          are illustrative.
          {all.stairsNotDrawn.length > 0 &&
            ` ${all.stairsNotDrawn.length} flight${all.stairsNotDrawn.length === 1 ? " is" : "s are"} not drawn yet because heights or size are missing: ${all.stairsNotDrawn.slice(0, 4).join(", ")}${all.stairsNotDrawn.length > 4 ? `, and ${all.stairsNotDrawn.length - 4} more` : ""}.`}
        </Note>
      )}
      {m.noElev.length > 0 && (
        <Note>
          No top-of-steel elevation (shown at 0): {m.noElev.join(", ")}.
        </Note>
      )}
      {m.unplaced.length > 0 && (
        <div className="max-w-[760px] text-[12px] leading-relaxed text-muted-foreground">
          <p>Not in the 3D model ({m.unplaced.length}):</p>
          <ul className="mt-0.5 space-y-0.5 pl-4">
            {Array.from(
              m.unplaced.reduce(
                (g, u) => g.set(u.why, [...(g.get(u.why) ?? []), u.sheet]),
                new Map<string, string[]>()
              )
            ).map(([why, list]) => (
              <li key={why} className="list-disc">
                <span className="text-foreground/80">
                  {/stair sheet/i.test(why) && all.stairLayers.length
                    ? "stair sheets (their pieces are not placed one by one; the stairs above come from the Stair builder)"
                    : why}
                </span>
                : {Array.from(new Set(list)).join(", ")}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
