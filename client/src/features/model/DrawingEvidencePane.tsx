import { useEffect, useState } from "react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { openPdfUrl } from "../drawings/pdf";
import { MD, type SheetLite } from "./domain";
import { drawingDistance, evidenceSchema } from "@shared/workspace";
import type { z } from "zod";
export type Evidence = z.infer<typeof evidenceSchema>;
type Point = [number, number];
export function DrawingEvidencePane({
  sheets,
  initial,
  onChange,
  onMeasure,
}: {
  sheets: SheetLite[];
  initial?: Partial<Evidence>;
  onChange: (e: Evidence | null) => void;
  onMeasure: (feet: number) => void;
}) {
  const [sid, setSid] = useState(initial?.sheetId ?? 0),
    [rev, setRev] = useState(initial?.rev ?? 0),
    [page, setPage] = useState(initial?.page ?? 1);
  const [region, setRegion] = useState<[Point, Point] | undefined>(
      initial?.region
    ),
    [cal, setCal] = useState(initial?.calibration),
    [measure, setMeasure] = useState<[Point, Point] | undefined>(
      initial?.measurement
    );
  const [mode, setMode] = useState<"region" | "calibrate" | "measure">(
      "region"
    ),
    [points, setPoints] = useState<Point[]>([]),
    [known, setKnown] = useState(String(initial?.calibration?.feet ?? ""));
  const [image, setImage] = useState(""),
    [size, setSize] = useState<Point>([1, 1]),
    [pages, setPages] = useState(1),
    [zoom, setZoom] = useState(100),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(false);
  const sheet = sheets.find(s => s.id === sid),
    url = sheet?.revs.find(r => r.n === rev)?.pdf;
  const distance = cal && measure ? drawingDistance(cal, measure, size) : null;
  const reset = () => {
    setRegion(undefined);
    setCal(undefined);
    setMeasure(undefined);
    setPoints([]);
    setKnown("");
    onChange(null);
  };
  useEffect(() => {
    let stopped = false;
    let doc: Awaited<ReturnType<typeof openPdfUrl>> | undefined;
    if (
      initial?.sourceIdentity &&
      initial.sourceIdentity !== sheet?.revs.find(r => r.n === rev)?.identity
    ) {
      setRegion(undefined);
      setCal(undefined);
      setMeasure(undefined);
    }
    setImage("");
    setError("");
    setLoading(!!url);
    onChange(null);
    if (!url) {
      setError("Select a sheet with a PDF attachment.");
      return;
    }
    void (async () => {
      try {
        doc = await openPdfUrl(url);
        if (stopped) return;
        setPages(doc.numPages);
        if (page > doc.numPages)
          throw new Error("This PDF does not contain the selected page.");
        const pg = await doc.getPage(page),
          base = pg.getViewport({ scale: 1 }),
          vp = pg.getViewport({ scale: Math.min(2, 2200 / base.width) }),
          canvas = document.createElement("canvas");
        canvas.width = vp.width;
        canvas.height = vp.height;
        await pg.render({
          canvasContext: canvas.getContext("2d")!,
          viewport: vp,
        }).promise;
        if (!stopped) {
          setSize([base.width, base.height]);
          setImage(canvas.toDataURL("image/png"));
        }
        pg.cleanup();
      } catch (e) {
        if (!stopped)
          setError(e instanceof Error ? e.message : "Could not open drawing");
      } finally {
        if (!stopped) setLoading(false);
        if (doc) void doc.destroy();
      }
    })();
    return () => {
      stopped = true;
    };
  }, [url, page]);
  useEffect(() => {
    if (!image || !region) {
      onChange(null);
      return;
    }
    const candidate = {
      sourceIdentity: sheet?.revs.find(r => r.n === rev)?.identity,
      sheetId: sid,
      rev,
      page,
      region,
      calibration: cal,
      measurement: measure,
      pageSize: size,
    };
    const parsed = evidenceSchema.safeParse(candidate);
    onChange(parsed.success ? parsed.data : null);
  }, [image, region, cal, measure, size, sid, rev, page]);
  const selectPoint = (p: Point) => {
    if (points.length === 0) {
      setPoints([p]);
      return;
    }
    const pair: [Point, Point] = [points[0], p];
    setPoints([]);
    if (mode === "region") setRegion(pair);
    else if (mode === "measure") setMeasure(pair);
    else {
      const feet = Number(known);
      if (!(feet > 0 && Number.isFinite(feet))) {
        setError("Enter a positive known length in feet before calibrating.");
        return;
      }
      if (
        Math.hypot(pair[1][0] - pair[0][0], pair[1][1] - pair[0][1]) < 0.001
      ) {
        setError("Choose two distinct calibration points.");
        return;
      }
      setCal({ a: pair[0], b: pair[1], feet });
    }
    setError("");
  };
  return (
    <section
      className="min-w-0 space-y-2"
      aria-label="Drawing evidence workspace"
    >
      <div className="flex flex-wrap gap-2">
        <label className="text-xs">
          Evidence sheet
          <select
            aria-label="Evidence sheet"
            className="block max-w-64 rounded border bg-background p-2"
            value={sid}
            onChange={e => {
              const s = sheets.find(s => s.id === Number(e.target.value));
              reset();
              setSid(s?.id ?? 0);
              setRev(s ? (MD.curRev(s)?.n ?? 0) : 0);
              setPage(1);
            }}
          >
            <option value={0}>Choose drawing</option>
            {sheets.map(s => (
              <option key={s.id} value={s.id}>
                {s.sheet} · {s.title}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs">
          Revision
          <select
            aria-label="Evidence revision"
            className="block rounded border bg-background p-2"
            value={rev}
            onChange={e => {
              reset();
              setRev(Number(e.target.value));
              setPage(1);
            }}
          >
            {sheet?.revs
              .filter(r => r.pdf)
              .map(r => (
                <option key={r.n} value={r.n}>
                  {r.n} · {r.state}
                </option>
              ))}
          </select>
        </label>
        <label className="text-xs">
          Page
          <Input
            aria-label="Evidence page"
            className="w-20"
            type="number"
            min={1}
            max={pages}
            value={page}
            onChange={e => {
              const n = Number(e.target.value);
              if (Number.isInteger(n) && n >= 1 && n <= pages) {
                reset();
                setPage(n);
              }
            }}
          />
        </label>
        <label className="text-xs">
          Zoom
          <select
            aria-label="Drawing zoom"
            className="block rounded border bg-background p-2"
            value={zoom}
            onChange={e => setZoom(Number(e.target.value))}
          >
            {[100, 150, 200, 300, 400].map(n => (
              <option key={n} value={n}>
                {n}%
              </option>
            ))}
          </select>
        </label>
      </div>
      {sheet && MD.curRev(sheet)?.n !== rev && (
        <p role="alert" className="text-amber-700 dark:text-amber-400">
          Older drawing revision. Select the current revision before saving
          evidence.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {(["region", "calibrate", "measure"] as const).map(m => (
          <Button
            key={m}
            variant={mode === m ? "default" : "outline"}
            size="sm"
            onClick={() => {
              setMode(m);
              setPoints([]);
            }}
          >
            {m === "region"
              ? "Select detail"
              : m === "calibrate"
                ? "Calibrate scale"
                : "Measure distance"}
          </Button>
        ))}
        <Input
          aria-label="Calibration length in feet"
          type="number"
          min="0.001"
          step="any"
          placeholder="Known length (ft)"
          className="w-40"
          value={known}
          onChange={e => {
            setKnown(e.target.value);
            if (cal) {
              setCal(undefined);
              setMeasure(undefined);
            }
          }}
        />
      </div>
      <p className="text-xs text-muted-foreground">
        {mode === "region"
          ? "Click two opposite corners around the drawing detail."
          : mode === "calibrate"
            ? "Enter a known dimension, then click its two endpoints."
            : "Click two measurement endpoints."}{" "}
        {points.length === 1 ? "First point selected." : ""} Calibrate each
        orthographic view separately; perspective/isometric views are not to
        scale.
      </p>
      {error && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
      <div className="h-[clamp(320px,calc(100vh-260px),1600px)] overflow-auto rounded border bg-muted">
        {loading ? (
          <p className="p-5">Loading drawing…</p>
        ) : image ? (
          <div className="relative" style={{ width: `${zoom}%` }}>
            <img
              src={image}
              alt={`${sheet?.sheet} revision ${rev} page ${page}`}
              className="block w-full"
              draggable={false}
            />
            <svg
              role="img"
              aria-label="Drawing measurement surface"
              viewBox="0 0 1 1"
              preserveAspectRatio="none"
              className="absolute inset-0 h-full w-full cursor-crosshair"
              onClick={e => {
                const r = e.currentTarget.getBoundingClientRect();
                selectPoint([
                  Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)),
                  Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)),
                ]);
              }}
            >
              {region && (
                <rect
                  x={Math.min(region[0][0], region[1][0])}
                  y={Math.min(region[0][1], region[1][1])}
                  width={Math.abs(region[1][0] - region[0][0])}
                  height={Math.abs(region[1][1] - region[0][1])}
                  fill="#f59e0b22"
                  stroke="#d97706"
                  strokeWidth="0.003"
                />
              )}
              {cal && (
                <line
                  x1={cal.a[0]}
                  y1={cal.a[1]}
                  x2={cal.b[0]}
                  y2={cal.b[1]}
                  stroke="#2563eb"
                  strokeWidth="0.003"
                />
              )}
              {measure && (
                <line
                  x1={measure[0][0]}
                  y1={measure[0][1]}
                  x2={measure[1][0]}
                  y2={measure[1][1]}
                  stroke="#16a34a"
                  strokeWidth="0.003"
                />
              )}
              {points.map((p, i) => (
                <circle key={i} cx={p[0]} cy={p[1]} r="0.005" fill="#ef4444" />
              ))}
            </svg>
          </div>
        ) : (
          <p className="p-5">
            Choose a PDF to pin a detail and compare it with the selected model
            piece.
          </p>
        )}
      </div>
      <div className="text-sm">
        {region ? "Detail selected. " : "No detail selected. "}
        {cal ? `Scale calibrated: ${cal.feet} ft. ` : ""}
        {distance != null && (
          <>
            Measured: <b>{distance.toFixed(4)} ft</b>{" "}
            <Button
              size="sm"
              variant="outline"
              onClick={() => onMeasure(distance)}
            >
              Use measured value
            </Button>
          </>
        )}
      </div>
    </section>
  );
}
