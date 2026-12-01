import { useEffect, useMemo, useRef, useState } from "react";
import { useFullscreen } from "@/hooks/useFullscreen";
import { toast } from "sonner";
import {
  flightErrors,
  flightWarnings,
  tracePlanFlight,
  type PlanPoint,
  newFlight,
  stairEvidence,
  stairFlightsSchema,
  type StairFlight,
} from "@shared/stairs";
import { openPdfUrl } from "../drawings/pdf";
import { MD } from "./domain";
import type { ModelApi } from "./data";
import { buildStairs } from "./stairModel";
import { type CamView } from "./View3D";

export function useStairWorkbench({ api }: { api: ModelApi }) {
  const fsRef = useRef<HTMLDivElement>(null);
  const fs = useFullscreen(fsRef);
  const draftKey = `steelbuild-stair-draft:${api.projectId}`;
  const [restored] = useState(() => {
    try {
      const d = JSON.parse(sessionStorage.getItem(draftKey) || "null");
      return d &&
        Number.isInteger(d.version) &&
        stairFlightsSchema.safeParse(d.flights).success
        ? d
        : null;
    } catch {
      return null;
    }
  });
  const [flights, setFlights] = useState<StairFlight[]>(() =>
    structuredClone(restored?.flights ?? api.cfg.stairs ?? [])
  );
  const [version, setVersion] = useState<number>(
    restored?.version ?? api.job.data?.settings.version ?? 0
  );
  const [selected, setSelected] = useState(flights[0]?.id ?? "");
  const [dirty, setDirty] = useState(!!restored),
    [saving, setSaving] = useState(false);
  const [sheetId, setSheetId] = useState(
    api.sheets.find(s => /STAIR.*PLAN/i.test(s.title))?.id ??
      api.sheets[0]?.id ??
      0
  );
  const [page, setPage] = useState(1),
    [pages, setPages] = useState(1);
  const [image, setImage] = useState(""),
    [reading, setReading] = useState(false),
    [error, setError] = useState("");
  const [evidence, setEvidence] = useState<ReturnType<
    typeof stairEvidence
  > | null>(null);
  const [trace, setTrace] = useState<[number, number][]>([]);
  const [reference, setReference] = useState<PlanPoint[]>([]);
  const [traceMode, setTraceMode] = useState<"flight" | "reference">("flight");
  const [planSize, setPlanSize] = useState<PlanPoint>([1, 1]);
  const [calibration, setCalibration] = useState({
    length: 0,
    x: 0,
    y: 0,
    heading: 0,
  });
  const [returnGap, setReturnGap] = useState(0);
  const [cam, setCam] = useState<CamView | null>(null),
    [noGL, setNoGL] = useState(false);
  const [visible, setVisible] = useState<"all" | "selected">("all");
  const [picked, setPicked] = useState<string | null>(null);
  const [color, setColor] = useState<"steel" | "sequence" | "review">("steel");
  useEffect(() => {
    try {
      if (dirty)
        sessionStorage.setItem(draftKey, JSON.stringify({ flights, version }));
      else sessionStorage.removeItem(draftKey);
    } catch {
      /* The visible unsaved indicator remains when browser storage is unavailable. */
    }
  }, [dirty, flights, version, draftKey]);
  const latest = useRef(api);
  latest.current = api;
  const sheet = api.sheets.find(s => s.id === sheetId),
    rev = sheet ? MD.curRev(sheet) : null;
  const current = flights.find(f => f.id === selected);
  useEffect(() => {
    setTrace([]);
  }, [selected]);
  const model = useMemo(
    () =>
      buildStairs(
        visible === "selected"
          ? flights.filter(f => f.id === selected)
          : flights
      ),
    [flights, selected, visible]
  );
  useEffect(() => {
    const stop = (event: BeforeUnloadEvent) => {
      if (dirty) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", stop);
    return () => window.removeEventListener("beforeunload", stop);
  }, [dirty]);
  useEffect(() => {
    let cancelled = false;
    let doc: Awaited<ReturnType<typeof openPdfUrl>> | null = null;
    setImage("");
    setEvidence(null);
    setTrace([]);
    setReference([]);
    setCalibration({ length: 0, x: 0, y: 0, heading: 0 });
    setTraceMode("flight");
    setError("");
    if (!rev?.pdf) {
      setReading(false);
      setError("Attach a PDF to this sheet to read notes and trace flights.");
      return;
    }
    setReading(true);
    void (async () => {
      try {
        doc = await openPdfUrl(rev.pdf!);
        if (cancelled) return;
        setPages(doc.numPages);
        const pg = await doc.getPage(Math.min(page, doc.numPages));
        const text = await pg.getTextContent();
        const notes = stairEvidence(
          text.items.map(t => ("str" in t ? t.str : ""))
        );
        const base = pg.getViewport({ scale: 1 });
        const vp = pg.getViewport({ scale: Math.min(2, 1800 / base.width) });
        const canvas = document.createElement("canvas");
        canvas.width = vp.width;
        canvas.height = vp.height;
        await pg.render({
          canvasContext: canvas.getContext("2d")!,
          viewport: vp,
        }).promise;
        if (!cancelled) {
          setEvidence(notes);
          setPlanSize([base.width, base.height]);
          setImage(canvas.toDataURL("image/png"));
        }
        pg.cleanup();
      } catch (e) {
        if (!cancelled)
          setError(
            e instanceof Error ? e.message : "Drawing could not be read"
          );
      } finally {
        if (!cancelled) setReading(false);
        if (doc) void doc.destroy();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [rev?.pdf, page]);
  const patch = (values: Partial<StairFlight>) => {
    if (!api.canEdit) return;
    setFlights(all =>
      all.map(f =>
        f.id === selected
          ? {
              ...f,
              ...values,
              confirmed:
                values.confirmed === true &&
                !flightWarnings({ ...f, ...values }).length,
            }
          : f
      )
    );
    setDirty(true);
  };
  const add = () => {
    if (flights.length >= 60) return;
    const f = newFlight();
    f.name = `Flight ${flights.length + 1}`;
    f.sheetId = sheetId;
    f.rev = rev?.n ?? null;
    f.page = page;
    f.source = sheet ? `${sheet.sheet} Rev ${rev?.n ?? "—"} p${page}` : "";
    setFlights([...flights, f]);
    setSelected(f.id);
    setDirty(true);
    setTrace([]);
  };
  const save = async () => {
    const valid = stairFlightsSchema.safeParse(flights);
    if (!valid.success) {
      toast.error(valid.error.issues[0].message);
      return;
    }
    setSaving(true);
    const ok = await api.saveSettings(
      { ...latest.current.cfg, stairs: flights },
      version
    );
    setSaving(false);
    if (ok) {
      setDirty(false);
      setVersion(version + 1);
      toast.success("Stair model saved.");
    }
  };
  const errors = current ? flightErrors(current) : [];
  const warnings = current ? flightWarnings(current) : [];
  const point = (p: PlanPoint): PlanPoint => [
    p[0] * planSize[0],
    p[1] * planSize[1],
  ];
  const measured =
    reference.length === 2 && trace.length === 2
      ? tracePlanFlight(
          { ...calibration, a: point(reference[0]), b: point(reference[1]) },
          point(trace[0]),
          point(trace[1])
        )
      : null;
  const noteSource = (note: string) =>
    `${current?.source || ""}\n${sheet?.sheet} Rev ${rev?.n} p${page}: ${note}`.slice(
      -1000
    );
  const appendFlight = (f: StairFlight) => {
    setFlights([...flights, f]);
    setSelected(f.id);
    setDirty(true);
    setTrace([]);
  };
  const stale = current?.sheetId
    ? api.sheets.find(s => s.id === current.sheetId)
    : null;
  const isStale = stale && MD.curRev(stale)?.n !== current?.rev;
  const chooseNote = (note: string) => {
    if (current)
      patch({
        source:
          `${current.source}\n${sheet?.sheet} Rev ${rev?.n} p${page}: ${note}`.slice(
            0,
            1000
          ),
      });
  };
  return {
    flights,
    add,
    dirty,
    saving,
    setFlights,
    setVersion,
    setSelected,
    setDirty,
    save,
    sheetId,
    setSheetId,
    setPage,
    pages,
    page,
    reading,
    error,
    image,
    traceMode,
    setTraceMode,
    setTrace,
    calibration,
    setCalibration,
    current,
    setReference,
    reference,
    trace,
    sheet,
    measured,
    patch,
    rev,
    noteSource,
    point,
    evidence,
    chooseNote,
    selected,
    errors,
    warnings,
    isStale,
    returnGap,
    setReturnGap,
    appendFlight,
    visible,
    setVisible,
    color,
    setColor,
    setCam,
    fs,
    fsRef,
    model,
    noGL,
    picked,
    setPicked,
    cam,
    setNoGL,
  };
}
