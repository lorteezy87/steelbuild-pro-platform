import { useEffect, useMemo, useRef, useState } from "react";
import { useFullscreen } from "@/hooks/useFullscreen";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { errMsg } from "@/lib/format";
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
import { type CamView } from "./View3D";
import type { ModelApi } from "./data";
import { useImports } from "./imports/useImports";
import { sequenceColor } from "./three/types";
import {
  REGISTER_PAGE,
  isStageDone,
  pageOf,
  readRegisterLayout,
  writeRegisterLayout,
  type RegisterLayout,
} from "./pieceRegister";
import { useWide } from "./useWide";

export function useVerificationWorkspace({ api }: { api: ModelApi }) {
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
  return {
    checked,
    bulkResult,
    bulkBusy,
    bulkStages,
    togglePieceStage,
    presets,
    setBulkStages,
    catalog,
    stale,
    carryForward,
    setCarryForward,
    bulkDone,
    setBulkDone,
    bulkDate,
    setBulkDate,
    bulkNote,
    setBulkNote,
    saveBulk,
    setBulkResult,
    layout,
    quickFilters,
    filter,
    setFilter,
    setPage,
    filtered,
    setChecked,
    listRef,
    page,
    workspace,
    selected,
    checkedSet,
    shiftRange,
    lastChecked,
    select,
    checkedDimension,
    locate,
    pageCount,
    exportCsv,
    historyUtils,
    download,
    imports,
    actualScope,
    setScope,
    setSelected,
    setCam,
    scopes,
    search,
    setSearch,
    colorStage,
    setColorStage,
    original,
    setOriginal,
    scoped,
    counts,
    listLayout,
    toggleLayout,
    fs,
    fsRef,
    model,
    importLayers,
    noGL,
    cam,
    focus,
    setNoGL,
    selectedPiece,
    importedNode,
    update,
    save,
    archived,
  };
}
