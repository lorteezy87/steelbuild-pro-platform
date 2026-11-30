import { ProductionCapture } from "./ProductionCapture";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { LocateFixed, PanelRightClose, PanelRightOpen } from "lucide-react";
import { useFullscreen } from "@/hooks/useFullscreen";
import {
  FullscreenButton,
  FullscreenViewerBar,
} from "@/components/ks/FullscreenButton";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { errMsg, fmtDate } from "@/lib/format";
import { csvCell } from "@shared/drawings";
import {
  STAGES,
  recordCurrent,
  workspaceActionSchema,
  type WorkspaceAction,
  type Stage,
} from "@shared/workspace";
import {
  buildWorkspaceCatalog,
  evidenceIsCurrent,
  workspaceModel,
  correctedPiece,
  stairSetScope,
} from "./workspaceModel";
import { PieceVerification } from "./PieceVerification";
import { View3D, PlanView, type CamView } from "./View3D";
import type { ModelApi } from "./data";
import { useImports } from "./imports/useImports";
import { ImportedModelsPanel } from "./imports/ImportedModelsPanel";
import { ImportProperties } from "./imports/ImportProperties";
import { sequenceColor } from "./three/types";
import {
  REGISTER_PAGE,
  isStageDone,
  pageOf,
  readRegisterLayout,
  stageDate,
  writeRegisterLayout,
  type RegisterLayout,
} from "./pieceRegister";
const WIDE = "(min-width: 1280px)";
/** True on screens wide enough for the two-column workspace (Tailwind xl). */
function useWide() {
  return useSyncExternalStore(
    notify => {
      const query = window.matchMedia(WIDE);
      query.addEventListener("change", notify);
      return () => query.removeEventListener("change", notify);
    },
    () => window.matchMedia(WIDE).matches,
    () => false
  );
}
export function VerificationWorkspace({ api }: { api: ModelApi }) {
  const fsRef = useRef<HTMLDivElement>(null);
  const fs = useFullscreen(fsRef);
  const imports = useImports(api.projectId);
  const imported = trpc.modelImports.pieces.useQuery(
    { projectId: api.projectId },
    { retry: false }
  );
  const importedPieces = useMemo(
    () => (imported.error ? [] : (imported.data?.pieces ?? [])),
    [imported.data, imported.error]
  );
  const catalog = useMemo(
    () => buildWorkspaceCatalog(api.sheets, api.recs, api.cfg, importedPieces),
    [api.sheets, api.recs, api.cfg, importedPieces]
  );
  const workspace = api.cfg.workspace ?? {};
  const [scope, setScope] = useState(
      // Open on the first generated stair when the job has any; else the first group.
      () =>
        stairSetScope(api.cfg.stairSet, api.cfg.stairSet?.assemblies[0]?.number)
    ),
    [search, setSearch] = useState(""),
    [filter, setFilter] = useState("all"),
    [selected, setSelected] = useState<string | null>(null),
    [checked, setChecked] = useState<string[]>([]),
    [page, setPage] = useState(0);
  const [cam, setCam] = useState<CamView | null>(null),
    [noGL, setNoGL] = useState(false),
    [original, setOriginal] = useState(false),
    [colorStage, setColorStage] = useState<Stage | "none">("none"),
    [focus, setFocus] = useState<{ key: string; n: number } | null>(null),
    [listLayout, setListLayout] = useState<RegisterLayout>(() =>
      readRegisterLayout(
        typeof window === "undefined" ? undefined : window.localStorage
      )
    );
  const wide = useWide();
  const layout: RegisterLayout = wide ? listLayout : "below";
  const listRef = useRef<HTMLDivElement>(null);
  const [bulkStages, setBulkStages] = useState<Stage[]>(["erected"]),
    [bulkBusy, setBulkBusy] = useState(false),
    [bulkResult, setBulkResult] = useState<{
      ok: boolean;
      text: string;
    } | null>(null),
    [carryForward, setCarryForward] = useState(false),
    [bulkDone, setBulkDone] = useState(true),
    [bulkDate, setBulkDate] = useState(() =>
      new Date().toLocaleDateString("en-CA")
    ),
    [bulkNote, setBulkNote] = useState("");
  const update = trpc.model.workspaceEvent.useMutation();
  const historyUtils = trpc.useUtils();
  const pendingRequest = useRef<{ payload: string; id: string } | null>(null);
  const bulkRequestIds = useRef(new Map<string, string>());
  const lastChecked = useRef<string | null>(null),
    shiftRange = useRef(false);
  const checkedSet = useMemo(() => new Set(checked), [checked]);
  const scopes = [...new Set(catalog.map(p => p.scope))];
  const actualScope = scopes.includes(scope) ? scope : (scopes[0] ?? "");
  const stale = (p: (typeof catalog)[number]) =>
    !!workspace[p.key] && !recordCurrent(workspace[p.key], p.fingerprint);
  const checkedDimension = (p: (typeof catalog)[number]) => {
    const r = workspace[p.key];
    return (
      recordCurrent(r, p.fingerprint) &&
      !!r.review &&
      !p.sourceStale &&
      evidenceIsCurrent(r.review.evidence, api.sheets)
    );
  };
  const scoped = catalog.filter(p => p.scope === actualScope);
  const filtered = scoped.filter(
    p =>
      (p.name + " " + p.key + " " + p.category)
        .toLowerCase()
        .includes(search.toLowerCase()) &&
      (filter === "all" ||
        (filter === "stale" && stale(p)) ||
        (filter === "unchecked" && !checkedDimension(p)) ||
        (filter === "not-erected" &&
          !isStageDone(workspace[p.key], p.fingerprint, "erected")) ||
        (STAGES.includes(filter as Stage) &&
          recordCurrent(workspace[p.key], p.fingerprint) &&
          workspace[p.key].stages[filter as Stage]))
  );
  const selectedPiece = catalog.find(p => p.key === selected);
  const model = useMemo(
    () =>
      workspaceModel(
        filtered,
        workspace,
        original,
        colorStage === "none" ? undefined : colorStage
      ),
    [
      catalog,
      api.cfg.workspace,
      actualScope,
      search,
      filter,
      original,
      colorStage,
    ]
  );
  const importLayers = useMemo(() => {
    const stageColors =
      colorStage === "none"
        ? undefined
        : new Map(
            catalog
              .filter(p => p.imported)
              .map(p => [
                p.key,
                sequenceColor(
                  recordCurrent(workspace[p.key], p.fingerprint) &&
                    workspace[p.key].stages[colorStage]
                    ? "Complete"
                    : "Not recorded",
                  ["Not recorded", "Complete"]
                ),
              ])
          );
    const keys = new Set(filtered.filter(p => p.imported).map(p => p.key));
    return imports.layers.map(layer => {
      const reference = layer.parsed.elements.length === 0;
      return {
        ...layer,
        stageColors,
        visible:
          layer.visible && (reference || actualScope === "Imported model"),
        keys: reference ? undefined : keys,
      };
    });
  }, [
    imports.layers,
    catalog,
    api.cfg.workspace,
    actualScope,
    search,
    filter,
    colorStage,
  ]);
  const importedNode = selected
    ? imports.layers.find(layer => layer.parsed.nodes[selected])?.parsed.nodes[
        selected
      ]
    : null;
  const archived = Object.entries(workspace).filter(
    ([key]) => !catalog.some(p => p.key === key)
  );
  const counts = Object.fromEntries(
    STAGES.map(s => [
      s,
      scoped.filter(
        p =>
          recordCurrent(workspace[p.key], p.fingerprint) &&
          workspace[p.key].stages[s]
      ).length,
    ])
  );
  const save = async (
    action: WorkspaceAction,
    keys = selected ? [selected] : []
  ) => {
    const parsed = workspaceActionSchema.safeParse(action);
    if (!parsed.success) {
      toast.error(parsed.error.issues[0].message);
      return false;
    }
    const pieces = keys
      .map(key => catalog.find(p => p.key === key))
      .filter((p): p is (typeof catalog)[number] => !!p)
      .map(p => ({ key: p.key, fingerprint: p.fingerprint }));
    if (!pieces.length) {
      toast.error("Select at least one current piece.");
      return false;
    }
    const payload = JSON.stringify({
      projectId: api.projectId,
      version: api.job.data?.settings.version,
      pieces,
      action: parsed.data,
    });
    if (pendingRequest.current?.payload !== payload)
      pendingRequest.current = { payload, id: crypto.randomUUID() };
    try {
      try {
        await update.mutateAsync({
          projectId: api.projectId,
          requestId: pendingRequest.current.id,
          expectedVersion: api.job.data?.settings.version ?? 0,
          pieces,
          action: parsed.data,
        });
      } catch (e) {
        // Only the job version moved on (e.g. the previous save's reload hadn't landed yet): fetch the
        // current version and retry once. Piece fingerprints are still verified by the server.
        const msg = errMsg(e);
        if (!/changed these settings/i.test(msg)) throw e;
        const fresh = await historyUtils.model.job.fetch({
          projectId: api.projectId,
        });
        await update.mutateAsync({
          projectId: api.projectId,
          requestId: crypto.randomUUID(),
          expectedVersion: fresh?.settings.version ?? 0,
          pieces,
          action: parsed.data,
        });
      }
      pendingRequest.current = null;
      await api.refresh();
      toast.success("Workspace update saved.");
      return true;
    } catch (e) {
      toast.error(errMsg(e));
      await api.refresh();
      return false;
    }
  };
  /**
   * Bulk field milestones: several milestones, any number of pieces. Sent in chunks of 500 in one
   * server transaction each; pieces already at the requested state are skipped (no duplicate history).
   * Each chunk keeps a stable request ID, so the automatic retry can never double-record.
   */
  const saveBulk = async () => {
    if (bulkBusy || !api.canEdit) return;
    const stages = STAGES.filter(s => bulkStages.includes(s));
    if (!stages.length) {
      toast.error("Pick at least one milestone.");
      return;
    }
    const actions = stages.map(stage =>
      workspaceActionSchema.safeParse({
        kind: "stage",
        stage,
        done: bulkDone,
        date: bulkDate,
        note: bulkNote,
        documents: [],
      })
    );
    const bad = actions.find(a => !a.success);
    if (bad && !bad.success) {
      toast.error(bad.error.issues[0].message);
      return;
    }
    const parsed = actions
      .map(a => (a.success ? a.data : null))
      .filter((a): a is WorkspaceAction => !!a);
    const byKey = new Map(catalog.map(p => [p.key, p]));
    const pieces = checked
      .map(k => byKey.get(k))
      .filter((p): p is (typeof catalog)[number] => !!p)
      .map(p => ({ key: p.key, fingerprint: p.fingerprint }));
    if (!pieces.length) {
      toast.error("Select at least one current piece.");
      return;
    }
    setBulkBusy(true);
    setBulkResult(null);
    let applied = 0,
      unchanged = 0;
    const skipped: string[] = [],
      failed: string[] = [];
    let lastError = "";
    try {
      for (let i = 0; i < pieces.length; i += 500) {
        const chunk = pieces.slice(i, i + 500);
        const payload = JSON.stringify({
          projectId: api.projectId,
          chunk,
          parsed,
        });
        let requestId = bulkRequestIds.current.get(payload);
        if (!requestId) {
          requestId = crypto.randomUUID();
          bulkRequestIds.current.set(payload, requestId);
        }
        let attempt = 0;
        for (;;) {
          try {
            const r = await update.mutateAsync({
              projectId: api.projectId,
              requestId,
              expectedVersion: api.job.data?.settings.version ?? 0,
              pieces: chunk,
              bulk: true,
              ...(carryForward ? { carryForward: true } : {}),
              action: parsed[0],
              ...(parsed.length > 1 ? { moreStages: parsed.slice(1) } : {}),
            });
            applied += r.applied ?? chunk.length;
            unchanged += r.unchanged ?? 0;
            skipped.push(...(r.skipped ?? []));
            bulkRequestIds.current.delete(payload);
            break;
          } catch (e) {
            lastError = errMsg(e);
            if (++attempt >= 2) {
              failed.push(...chunk.map(p => p.key));
              break;
            }
            await new Promise(res => setTimeout(res, 1500)); // same request ID: safe to retry
          }
        }
      }
    } finally {
      await api.refresh().catch(() => {});
      setBulkBusy(false);
    }
    const label = stages.map(s => s[0].toUpperCase() + s.slice(1)).join(", ");
    const parts = [
      `${applied} milestone update${applied === 1 ? "" : "s"} saved (${bulkDone ? "" : "undo "}${label})`,
      unchanged ? `${unchanged} already set` : "",
      skipped.length
        ? `${skipped.length} piece${skipped.length === 1 ? "" : "s"} skipped — out of date (drawing re-issued or geometry changed). They are still selected: review them, or tick “Carry forward” if the drawings did not really change`
        : "",
      failed.length
        ? `${failed.length} piece${failed.length === 1 ? "" : "s"} NOT saved: ${lastError}`
        : "",
    ].filter(Boolean);
    const ok = !failed.length;
    setBulkResult({ ok, text: parts.join(" · ") });
    if (ok) {
      toast.success(parts[0]);
      setChecked(skipped);
      setCarryForward(false);
    } else {
      toast.error(
        "Some pieces were not saved — they are still selected. Try again."
      );
      setChecked([...failed, ...skipped]);
    }
  };
  const download = (name: string, content: string, type: string) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([content], { type }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  const exportCsv = () => {
    const rows: unknown[][] = [
      [
        "Piece ID",
        "Name",
        "Scope",
        "Category",
        "Estimated",
        "Source outdated",
        "History stale",
        "Dimensions checked",
        ...STAGES,
        "Length ft",
        "Start X ft",
        "Start Y ft",
        "Start Z ft",
        "End X ft",
        "End Y ft",
        "End Z ft",
        "Section depth in",
        "Section width in",
      ],
    ];
    for (const p of catalog) {
      const r = workspace[p.key],
        current = recordCurrent(r, p.fingerprint),
        g =
          p.geometry &&
          correctedPiece(p.geometry, current ? r?.correction : undefined);
      rows.push([
        p.key,
        p.name,
        p.scope,
        p.category,
        p.estimated,
        p.sourceStale,
        stale(p),
        checkedDimension(p),
        ...STAGES.map(s => (current ? !!r.stages[s] : false)),
        g?.len ?? "",
        ...(g
          ? [...g.p0, g.z, ...g.p1, g.endZ ?? g.z, g.shape.d, g.shape.b]
          : Array(8).fill("")),
      ]);
    }
    download(
      "model-verification-erection.csv",
      "\uFEFF" +
        rows.map(r => r.map(x => csvCell(String(x))).join(",")).join("\r\n"),
      "text/csv;charset=utf-8"
    );
  };
  const select = (key: string | null) => {
    setSelected(key);
    if (key) {
      const p = catalog.find(p => p.key === key);
      if (p && p.scope !== scope) setScope(p.scope);
    }
  };
  const locate = (key: string) => {
    select(key);
    setFocus({ key, n: Date.now() });
  };
  const toggleLayout = () => {
    const next: RegisterLayout = listLayout === "below" ? "beside" : "below";
    setListLayout(next);
    writeRegisterLayout(window.localStorage, next);
  };
  // A piece picked in the model (or by Locate) opens the list page that holds it ...
  useEffect(() => {
    if (!selected) return;
    const target = pageOf(
      filtered.map(p => p.key),
      selected
    );
    if (target !== null && target !== page) setPage(target);
    // Only on a new selection; manual paging afterwards is left alone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);
  // ... and scrolls its row into view inside the list (not the page).
  useEffect(() => {
    const box = listRef.current;
    if (!box || !selected) return;
    const row = box.querySelector<HTMLElement>(
      `tr[data-row-key="${CSS.escape(selected)}"]`
    );
    if (!row) return;
    const head =
      box.querySelector("thead")?.getBoundingClientRect().height ?? 0;
    const b = box.getBoundingClientRect(),
      r = row.getBoundingClientRect();
    if (r.top < b.top + head || r.bottom > b.bottom)
      box.scrollTop += r.top - b.top - head - (b.height - head) / 3;
  }, [selected, page, layout]);
  const erectedCount = counts.erected ?? 0;
  const quickFilters = [
    { value: "all", label: "All", n: scoped.length },
    { value: "erected", label: "Erected", n: erectedCount },
    {
      value: "not-erected",
      label: "Not erected",
      n: scoped.length - erectedCount,
    },
  ];
  const pageCount = Math.max(1, Math.ceil(filtered.length / REGISTER_PAGE));
  // Bulk milestone bar: inside the piece list, directly under its toolbar, so it stays next to the checked rows.
  const togglePieceStage = (st: Stage) =>
    setBulkStages(cur =>
      cur.includes(st) ? cur.filter(x => x !== st) : [...cur, st]
    );
  const presets: { label: string; stages: Stage[] }[] = [
    { label: "Delivered + Erected", stages: ["delivered", "erected"] },
    { label: "Erected + Bolted", stages: ["erected", "bolted"] },
    { label: "All five", stages: [...STAGES] },
  ];
  // Bulk milestone bar: inside the piece list, directly under its toolbar, so it stays next to the checked rows.
  const bulkPanel = (!!checked.length || !!bulkResult) && (
    <div
      role="group"
      aria-label={`Bulk field update for ${checked.length} selected pieces`}
      aria-busy={bulkBusy}
      className="flex shrink-0 flex-col gap-2 border-b bg-muted/50 p-2 text-xs"
    >
      {!!checked.length && (
        <>
          <div
            className="flex flex-wrap items-center gap-1"
            role="group"
            aria-label="Milestones to record"
          >
            <span className="mr-1 font-medium">Milestones:</span>
            {STAGES.map(st => (
              <Button
                key={st}
                type="button"
                size="sm"
                variant={bulkStages.includes(st) ? "default" : "outline"}
                aria-pressed={bulkStages.includes(st)}
                className="h-8 capitalize"
                disabled={bulkBusy}
                onClick={() => togglePieceStage(st)}
              >
                {st}
              </Button>
            ))}
            <span className="mx-1 text-muted-foreground">|</span>
            {presets.map(pr => (
              <Button
                key={pr.label}
                type="button"
                size="sm"
                variant="ghost"
                className="h-8"
                disabled={bulkBusy}
                onClick={() => setBulkStages(pr.stages)}
              >
                {pr.label}
              </Button>
            ))}
          </div>
          {(() => {
            const byKey = new Map(catalog.map(p => [p.key, p]));
            const outdated = checked.filter(k => {
              const p = byKey.get(k);
              return !!p && stale(p);
            }).length;
            return outdated > 0 ? (
              <label className="flex items-start gap-2 rounded border border-amber-500/40 bg-amber-500/10 px-2 py-1">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={carryForward}
                  disabled={bulkBusy}
                  onChange={e => setCarryForward(e.target.checked)}
                />
                <span>
                  <b>
                    {outdated} selected piece{outdated === 1 ? " is" : "s are"}{" "}
                    out of date
                  </b>{" "}
                  — their drawing was re-issued or re-attached since milestones
                  were recorded. Tick to <b>carry forward</b> their existing
                  milestones (only if the piece did not actually change). Each
                  carry-forward is logged in the piece history. Unticked, they
                  are skipped.
                </span>
              </label>
            ) : null;
          })()}
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Bulk completion"
              className="h-8 rounded border bg-background px-2"
              value={bulkDone ? "complete" : "undo"}
              disabled={bulkBusy}
              onChange={e => setBulkDone(e.target.value === "complete")}
            >
              <option value="complete">Mark complete</option>
              <option value="undo">Undo (mark not done)</option>
            </select>
            <input
              type="date"
              aria-label="Bulk work date"
              className="h-8 rounded border bg-background px-2"
              value={bulkDate}
              disabled={bulkBusy}
              onChange={e => setBulkDate(e.target.value)}
            />
            <Input
              aria-label="Bulk update note"
              className="h-8 w-56"
              value={bulkNote}
              disabled={bulkBusy}
              onChange={e => setBulkNote(e.target.value)}
              placeholder="Field note / reason (optional)"
              maxLength={2000}
            />
            <Button
              size="sm"
              className="h-8"
              disabled={!api.canEdit || bulkBusy || !bulkStages.length}
              onClick={() => void saveBulk()}
            >
              {bulkBusy
                ? "Saving…"
                : `Save ${bulkStages.length || ""} milestone${bulkStages.length === 1 ? "" : "s"} to ${checked.length} ${checked.length === 1 ? "piece" : "pieces"}`}
            </Button>
          </div>
        </>
      )}
      {bulkResult && (
        <div
          role={bulkResult.ok ? "status" : "alert"}
          className={
            "flex items-start gap-2 rounded border px-2 py-1 " +
            (bulkResult.ok
              ? "border-green-600/40 bg-green-600/10"
              : "border-red-600/40 bg-red-600/10")
          }
        >
          <span className="flex-1">
            {bulkResult.ok ? "✓ " : "⚠ "}
            {bulkResult.text}
          </span>
          <button
            type="button"
            className="text-muted-foreground underline"
            onClick={() => setBulkResult(null)}
          >
            Dismiss
          </button>
        </div>
      )}
    </div>
  );
  const register = (
    <section
      aria-label="Piece list"
      className="ks-verif-register flex flex-col rounded border bg-background"
      data-list={layout}
    >
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b p-2">
        <div
          role="group"
          aria-label="Erection filter"
          className="flex flex-wrap gap-1"
        >
          {quickFilters.map(q => (
            <Button
              key={q.value}
              size="sm"
              variant={filter === q.value ? "default" : "outline"}
              aria-pressed={filter === q.value}
              className="h-8"
              onClick={() => {
                setFilter(q.value);
                setPage(0);
              }}
            >
              {q.label}
              <span className="ml-1 font-mono tabular-nums">{q.n}</span>
            </Button>
          ))}
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-1">
          <Button
            variant="outline"
            size="sm"
            className="h-8"
            title="Select every piece that matches the current scope, search and filter"
            disabled={bulkBusy || !filtered.length}
            onClick={() => setChecked(filtered.map(p => p.key))}
          >
            Select all matching ({filtered.length})
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="h-8"
            disabled={!checked.length}
            onClick={() => setChecked([])}
          >
            Clear selection
          </Button>
        </div>
      </div>
      {bulkPanel}
      <div ref={listRef} className="ks-verif-list flex-1 overflow-auto">
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-[1] bg-background shadow-[0_1px_0_var(--ks-rule)]">
            <tr className="text-left">
              <th className="w-9 p-2">
                <span className="sr-only">Select</span>
              </th>
              <th className="p-2">Piece / component</th>
              <th className="p-2">Check</th>
              <th className="p-2">Erected</th>
              <th className="w-10 p-2">
                <span className="sr-only">Locate in model</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {filtered
              .slice(page * REGISTER_PAGE, (page + 1) * REGISTER_PAGE)
              .map(p => {
                const record = workspace[p.key];
                const erected = isStageDone(record, p.fingerprint, "erected");
                const erectedOn = erected
                  ? stageDate(record, p.fingerprint, "erected")
                  : null;
                const placed = !!p.geometry && !p.imported;
                const isSelected = selected === p.key;
                return (
                  <tr
                    key={p.key}
                    data-row-key={p.key}
                    aria-selected={isSelected}
                    className={
                      "border-t " +
                      (isSelected
                        ? "bg-blue-500/15 dark:bg-blue-400/20"
                        : erected
                          ? "bg-emerald-500/[0.07] dark:bg-emerald-400/[0.08]"
                          : "")
                    }
                  >
                    <td
                      className={
                        "border-l-4 px-2 py-1.5 " +
                        (erected
                          ? "border-l-emerald-600 dark:border-l-emerald-400"
                          : "border-l-transparent")
                      }
                    >
                      <input
                        aria-label={`Select ${p.name} ${p.key}`}
                        type="checkbox"
                        checked={checkedSet.has(p.key)}
                        title="Shift-click to select or clear a range"
                        disabled={bulkBusy}
                        onClick={e => {
                          shiftRange.current = (e as React.MouseEvent).shiftKey;
                        }}
                        onChange={e => {
                          const on = e.target.checked,
                            anchor = lastChecked.current;
                          lastChecked.current = p.key;
                          setChecked(keys => {
                            const next = new Set(keys);
                            const order = filtered.map(x => x.key);
                            const a = anchor ? order.indexOf(anchor) : -1,
                              b = order.indexOf(p.key);
                            const range =
                              shiftRange.current && a >= 0 && b >= 0
                                ? order.slice(
                                    Math.min(a, b),
                                    Math.max(a, b) + 1
                                  )
                                : [p.key];
                            for (const k of range)
                              on ? next.add(k) : next.delete(k);
                            return [...next];
                          });
                        }}
                      />
                    </td>
                    <td className="w-full max-w-0 px-2 py-1.5">
                      <div className="flex min-w-0 items-baseline gap-1.5">
                        <button
                          className="min-w-0 truncate text-left font-medium underline-offset-2 hover:underline"
                          title={p.name}
                          onClick={() => select(p.key)}
                        >
                          {p.name}
                        </button>
                        <span className="shrink-0 text-muted-foreground">
                          {p.category}
                          {p.imported
                            ? " · IFC"
                            : !p.geometry
                              ? " · unplaced"
                              : ""}
                        </span>
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-2 py-1.5">
                      {stale(p)
                        ? "Changed"
                        : checkedDimension(p)
                          ? "Checked"
                          : "Pending"}
                    </td>
                    <td className="whitespace-nowrap px-2 py-1.5">
                      {erected ? (
                        <span className="inline-flex items-center rounded-full bg-emerald-100 px-2 py-0.5 font-medium text-emerald-900 dark:bg-emerald-400/15 dark:text-emerald-200">
                          Erected{erectedOn ? ` · ${fmtDate(erectedOn)}` : ""}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">
                          <span aria-hidden="true">—</span>
                          <span className="sr-only">Not erected</span>
                        </span>
                      )}
                    </td>
                    <td className="px-1 py-1 text-right">
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7"
                        disabled={!placed}
                        aria-label={`Locate ${p.name} in the 3D model`}
                        title={
                          placed
                            ? "Zoom the 3D model to this piece"
                            : "This piece is not placed in the 3D model"
                        }
                        onClick={() => locate(p.key)}
                      >
                        <LocateFixed className="h-4 w-4" />
                      </Button>
                    </td>
                  </tr>
                );
              })}
            {!filtered.length && (
              <tr>
                <td
                  colSpan={5}
                  className="p-4 text-center text-muted-foreground"
                >
                  No pieces match this filter.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-t p-2 text-xs">
        <span>
          {checked.length} selected · {filtered.length} matching
        </span>
        <div className="ml-auto flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            className="h-8"
            disabled={page === 0}
            onClick={() => setPage(p => p - 1)}
          >
            Previous pieces
          </Button>
          <span>
            Page {page + 1} of {pageCount}
          </span>
          <Button
            size="sm"
            variant="outline"
            className="h-8"
            disabled={(page + 1) * REGISTER_PAGE >= filtered.length}
            onClick={() => setPage(p => p + 1)}
          >
            Next pieces
          </Button>
        </div>
      </div>
    </section>
  );
  return (
    <div className="space-y-4 text-[var(--ks-ink)]">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">
            Drawing verification & erection
          </h2>
          <p className="text-sm text-muted-foreground">
            Compare each piece to a drawing detail, save workspace corrections,
            and record field milestones.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={exportCsv}>
            Export piece CSV
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              void (async () => {
                const events = [];
                let afterId = 0;
                let throughId: number | undefined;
                do {
                  const page = await historyUtils.model.workspaceHistory.fetch({
                    projectId: api.projectId,
                    afterId,
                    throughId,
                  });
                  throughId = page.throughId;
                  events.push(...page.events);
                  if (page.nextCursor === null) break;
                  afterId = page.nextCursor;
                } while (true);
                download(
                  "model-workspace-history.json",
                  JSON.stringify(
                    {
                      projectId: api.projectId,
                      exported: new Date().toISOString(),
                      throughId,
                      workspace,
                      events,
                    },
                    null,
                    2
                  ),
                  "application/json"
                );
              })().catch(e => toast.error(errMsg(e)));
            }}
          >
            Export full history
          </Button>
        </div>
      </div>
      <p className="rounded border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
        Verification and erection are separate. A checked dimension does not
        certify a whole component. Generated stair treads, rails and supports
        are illustrative components, not fabricator piece marks. Counts
        represent model pieces, not tonnage. Workspace corrections preserve the
        original builders.
      </p>
      {!catalog.length &&
      !imports.rows.some(row => row.visible && row.status === "ready") ? (
        <p className="rounded border p-5">
          No model pieces yet. Read framing drawings, save manual stairs, or run
          the Auto builder first.
        </p>
      ) : (
        <>
          <div className="flex flex-wrap gap-2 items-end">
            <label className="text-xs">
              Model group
              <select
                aria-label="Workspace model group"
                className="block rounded border bg-background p-2"
                value={actualScope}
                onChange={e => {
                  setScope(e.target.value);
                  setSelected(null);
                  setChecked([]);
                  setPage(0);
                  setCam({ v: "fit", n: Date.now() });
                }}
              >
                {scopes.map(s => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
            <label className="text-xs">
              Search pieces
              <Input
                aria-label="Search workspace pieces"
                value={search}
                onChange={e => {
                  setSearch(e.target.value);
                  setPage(0);
                }}
                placeholder="Mark, name or component"
              />
            </label>
            <label className="text-xs">
              Show
              <select
                aria-label="Workspace status filter"
                className="block rounded border bg-background p-2"
                value={filter}
                onChange={e => {
                  setFilter(e.target.value);
                  setPage(0);
                }}
              >
                <option value="all">All pieces</option>
                <option value="unchecked">No current dimension check</option>
                <option value="stale">Changed since recorded</option>
                <option value="not-erected">Not erected</option>
                {STAGES.map(s => (
                  <option key={s} value={s}>
                    {s} complete
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs">
              Color by milestone
              <select
                aria-label="Workspace color milestone"
                className="block rounded border bg-background p-2"
                value={colorStage}
                onChange={e =>
                  setColorStage(e.target.value as typeof colorStage)
                }
              >
                <option value="none">Materials</option>
                {STAGES.map(s => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
            <label className="flex gap-2 text-xs pb-2">
              <input
                type="checkbox"
                checked={original}
                onChange={e => setOriginal(e.target.checked)}
              />
              Compare original geometry
            </label>
          </div>
          <div className="flex flex-wrap gap-4 rounded border p-3 text-sm">
            <b>{scoped.length} pieces in group</b>
            {STAGES.map(s => (
              <span key={s}>
                {s}: {counts[s]}/{scoped.length}
              </span>
            ))}
            <span>
              Dimension checks: {scoped.filter(checkedDimension).length}
            </span>
          </div>
          <ImportedModelsPanel api={imports} canEdit={api.canEdit} />
          <ProductionCapture
            projectId={api.projectId}
            pieces={catalog
              .filter(p =>
                (checked.length
                  ? checked
                  : selected
                    ? [selected]
                    : []
                ).includes(p.key)
              )
              .map(p => ({ key: p.key, fingerprint: p.fingerprint }))}
          />
          <div className="grid gap-4 xl:grid-cols-2 items-start">
            <div className="ks-verif-left" data-list={layout}>
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                {(["fit", "top", "front", "side", "3d"] as const).map(v => (
                  <Button
                    key={v}
                    size="sm"
                    variant="outline"
                    onClick={() => setCam({ v, n: Date.now() })}
                  >
                    {v === "3d"
                      ? "Perspective"
                      : v[0].toUpperCase() + v.slice(1)}
                  </Button>
                ))}
                {colorStage !== "none" && (
                  <span className="text-xs self-center">
                    Color groups: Complete / Not recorded ({colorStage})
                  </span>
                )}
                <Button
                  variant="outline"
                  size="sm"
                  className="hidden xl:inline-flex"
                  aria-pressed={listLayout === "beside"}
                  title={
                    listLayout === "below"
                      ? "Show the piece list next to the 3D model at full window height"
                      : "Show the piece list under the 3D model"
                  }
                  onClick={toggleLayout}
                >
                  {listLayout === "below" ? (
                    <PanelRightOpen className="mr-1 h-4 w-4" />
                  ) : (
                    <PanelRightClose className="mr-1 h-4 w-4" />
                  )}
                  {listLayout === "below"
                    ? "List beside model"
                    : "List below model"}
                </Button>
                <FullscreenButton active={fs.active} onToggle={fs.toggle} />
              </div>
              <div
                ref={fsRef}
                data-fs-bare
                className="ks-verif-viewer relative h-[clamp(320px,calc(100vh-260px),1600px)] shrink-0 rounded border overflow-hidden"
              >
                <FullscreenViewerBar
                  active={fs.active}
                  onExit={fs.exit}
                  views={(["fit", "top", "front", "side", "3d"] as const).map(
                    v => ({
                      label:
                        v === "3d"
                          ? "Perspective"
                          : v[0].toUpperCase() + v.slice(1),
                      onClick: () => setCam({ v, n: Date.now() }),
                    })
                  )}
                />
                {!model.pieces.length &&
                !importLayers.some(layer => layer.visible) ? (
                  <p className="p-5">
                    No placed geometry for this filter. Use the piece list.
                  </p>
                ) : noGL ? (
                  <PlanView model={model} sel={selected} onPick={select} />
                ) : (
                  <View3D
                    model={model}
                    imports={importLayers}
                    sel={selected}
                    onPick={select}
                    colorBy={colorStage === "none" ? "steel" : "sequence"}
                    view={cam}
                    focus={focus}
                    label="Verification workspace model"
                    onNoGL={() => setNoGL(true)}
                  />
                )}
              </div>
              {layout === "below" && register}
            </div>
            <div className="min-w-0 space-y-3">
              {layout === "beside" && register}
              {(selectedPiece?.imported || importedNode) && (
                <ImportProperties
                  piece={selectedPiece?.imported}
                  nodeName={importedNode}
                  projectId={api.projectId}
                  canPlan={api.canEdit}
                  onClose={() => select(null)}
                />
              )}
              {selectedPiece ? (
                <PieceVerification
                  key={selectedPiece.key + selectedPiece.fingerprint}
                  piece={selectedPiece}
                  record={workspace[selectedPiece.key]}
                  api={api}
                  busy={update.isPending}
                  onSave={save}
                />
              ) : (
                <div className="rounded border p-6 text-muted-foreground">
                  Select a model piece or register row to open its drawing
                  evidence, corrections and erection history.
                </div>
              )}
            </div>
          </div>
        </>
      )}
      <details className="rounded border p-3">
        <summary className="cursor-pointer text-sm font-semibold">
          Historical pieces no longer in the current model ({archived.length})
        </summary>
        <p className="my-2 text-xs">
          History is retained; it is not transferred to new geometry or included
          in current totals. Export full history for the complete journal.
        </p>
        <div className="max-h-60 overflow-auto">
          {archived.map(([key, r]) => (
            <p key={key} className="text-xs mb-1">
              {r.name} · {r.events.length} events · {key}
            </p>
          ))}
        </div>
      </details>
    </div>
  );
}
