/**
 * Auto builder (plan §14): one button builds the job's 3D model from its drawings. It reads any current sheet not read yet
 * (and re-reads sheets read by an older reader when nothing on them was reviewed by hand or tracked; plan §15),
 * then, for plans the grid-line placement cannot place (no grid bubbles: canopies, walkways, plans drawn in parts joined by
 * match lines), analyses each page's view titles, top-of-steel notes, match lines and finish grade, adds the members drawn
 * like a labeled one (typical, not labeled) as Needs-review pieces, and saves the result as the job's `auto` settings.
 * Plans placed by grid lines are never changed by it. Stair assemblies from a stair profile stay available below.
 *
 * The steps run as phases so each one works from data reloaded after the previous one saved.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useFullscreen } from "@/hooks/useFullscreen";
import {
  FullscreenButton,
  FullscreenViewerBar,
} from "@/components/ks/FullscreenButton";
import {
  autoPlanSchema,
  roleOfTitle,
  ROLE_TEXT,
  type SheetRole,
} from "@shared/autoModel";
import { openPdfUrl, pageGeometry } from "../drawings/pdf";
import {
  analyzePage,
  assemble,
  isTypical,
  rereadDecision,
  typicalMembers,
  withTypical,
  type PageFacts,
  type PageGeo,
} from "./autoBuild";
import { StairSetBuilder } from "./StairSetBuilder";
import { dataOf, isConflict, readSheet, type ModelApi } from "./data";
import { MAX, MD, plural, type ReadRec } from "./domain";
import { READER_VERSION } from "./reader";
import { MS } from "./space";
import { View3D } from "./View3D";
import type { CamView } from "./three/types";

type Phase = "idle" | "reading" | "analyze";
type Doc = Awaited<ReturnType<typeof openPdfUrl>>;
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** framing points of a read: live piece ends and column labels (bounds each plan view's framing) */
const ptsOf = (r: ReadRec) => [
  ...r.pcs
    .filter(MD.live)
    .flatMap(q => [
      [q.a[0], q.a[1]] as [number, number],
      [q.a[2], q.a[3]] as [number, number],
    ]),
  ...(r.cols || []).map(c => [c.x, c.y] as [number, number]),
];

export function AutoBuilder({
  api,
  openSheet,
  onOpenModel,
}: {
  api: ModelApi;
  openSheet: (id: number, opts?: { rev?: number }) => void;
  onOpenModel: () => void;
}) {
  const latest = useRef(api);
  latest.current = api;
  const [phase, setPhase] = useState<Phase>("idle"),
    [progress, setProgress] = useState(""),
    [found, setFound] = useState<string[]>([]);
  const cancel = useRef(false),
    running = useRef(false);
  const fsRef = useRef<HTMLDivElement>(null);
  const fs = useFullscreen(fsRef);
  const [cam, setCam] = useState<CamView | null>(null),
    [sel, setSel] = useState<string | null>(null),
    [noGL, setNoGL] = useState(false);

  const model = useMemo(
    () => MS.build(api.sheets, api.recs, api.cfg),
    [api.sheets, api.recs, api.cfg]
  );
  const stairProfile = useMemo(
    () =>
      // Shown to anyone who can set a layout profile, and to readers once there is something to see.
      api.canEdit || !!api.cfg.stairSet || !!api.cfg.stairProfiles,
    [api.canEdit, api.cfg.stairSet, api.cfg.stairProfiles]
  );
  const busy = phase !== "idle";
  const note = (s: string) => setFound(f => [...f, s].slice(-60));
  /** Whether a sheet's current read(s) may be read again, judged on the given (newest) data. */
  const rereadOf = (a: ModelApi, sid: number, rev: number) => {
    const tracked = Object.keys(a.cfg.workspace || {});
    const cols = tracked.some(k => k.startsWith("framing:c:"))
      ? MS.build(a.sheets, a.recs, a.cfg).cols
      : [];
    return rereadDecision(
      a.recs.filter(r => r.sid === sid && r.rev === rev),
      tracked,
      READER_VERSION,
      cols
    );
  };
  const keptText = (sheet: string, why: string) =>
    `${sheet}: kept as first read (${why}). Use Read again on the Sheets view to pick up angles, other members and piece marks.`;

  /** Step 1: read every current drawing not read yet, then reload so step 2 sees the saved reads. */
  const start = async () => {
    if (busy) return;
    cancel.current = false;
    setFound([]);
    setPhase("reading");
    try {
      const a = latest.current;
      const unread: {
        x: (typeof a.sheets)[number];
        rev: ReturnType<typeof MD.curRev>;
        again: boolean;
      }[] = [];
      for (const x of a.sheets) {
        const rev = MD.curRev(x);
        if (!rev || !rev.pdf) continue;
        const rs = a.recs.filter(r => r.sid === x.id && r.rev === rev.n);
        if (!rs.length) {
          unread.push({ x, rev, again: false });
          continue;
        }
        // read by an older reader: refresh it only when no person has worked on its pieces
        const { again: re, keep: why } = rereadOf(a, x.id, rev.n);
        if (!re && !why) continue;
        if (why) note(keptText(x.sheet, why));
        else unread.push({ x, rev, again: true });
      }
      const again = unread.filter(u => u.again).length;
      if (again)
        note(
          `${plural(again, "sheet")} read by an older reader ${again === 1 ? "is" : "are"} read again to pick up angles, other members and piece marks (hand levels and T.O.S. are kept).`
        );
      for (let i = 0; i < unread.length && !cancel.current; i++) {
        const { x, rev, again: re } = unread[i];
        // judged again on the newest data right before reading: someone may have reviewed, tracked or read it meanwhile
        const now = latest.current;
        if (re) {
          const d = rereadOf(now, x.id, rev!.n);
          if (!d.again) {
            if (d.keep) note(keptText(x.sheet, d.keep));
            continue;
          }
        } else if (now.recs.some(r => r.sid === x.id && r.rev === rev!.n))
          continue;
        setProgress(
          `${re ? "Reading again" : "Reading"} ${x.sheet} (${i + 1} of ${unread.length})…`
        );
        try {
          // a re-read replaces the stored read only while the model's tracking/settings are still at this version
          // and the read is still all reader output (the server checks both, under the project lock)
          const res = await readSheet(
            now,
            x,
            rev!,
            re
              ? {
                  auto: {
                    settingsVersion: now.job.data?.settings.version ?? 0,
                  },
                }
              : {}
          );
          if (!res.ok) note(res.why);
        } catch (e) {
          if (re && isConflict(e))
            note(
              `${x.sheet}: kept as it was — someone changed the model or this sheet while it was being read again.`
            );
          else note(x.sheet + ": " + errText(e));
        }
      }
      await latest.current.refresh();
      if (cancel.current) {
        setProgress("Cancelled.");
        setPhase("idle");
        return;
      }
      setPhase("analyze");
    } catch (e) {
      toast.error(errText(e));
      setPhase("idle");
    }
  };

  /** Step 2 (after the reads reloaded): analyse unplaced plans, add typical members, save the placement. */
  useEffect(() => {
    if (phase !== "analyze" || running.current) return;
    running.current = true;
    const docs = new Map<string, Doc>();
    void (async () => {
      try {
        const a = latest.current;
        const sheetOf = new Map(a.sheets.map(x => [x.id, x])),
          byKey = new Map(a.recs.map(r => [r.key, r]));
        const before = MS.build(a.sheets, a.recs, {
          ...a.cfg,
          auto: undefined,
        });
        const targets = before.unplaced
          .filter(u => u.why === MS.NO_GRIDS)
          .map(u => byKey.get(u.rid))
          .filter((r): r is ReadRec => !!r);
        if (!targets.length) {
          setProgress(
            a.recs.length
              ? "Every framing plan is already placed by its grid lines; nothing for the Auto builder to add."
              : "No drawings could be read. Attach PDFs to the current revisions on the Drawings tab."
          );
          return;
        }
        const geoOf = async (r: ReadRec): Promise<PageGeo | null> => {
          const url = sheetOf.get(r.sid)?.revs.find(v => v.n === r.rev)?.pdf;
          if (!url) return null;
          let doc = docs.get(url);
          if (!doc) {
            doc = await openPdfUrl(url);
            docs.set(url, doc);
          }
          const page = await doc.getPage(r.pg);
          try {
            return await pageGeometry(page);
          } finally {
            page.cleanup();
          }
        };
        const pages: PageFacts[] = [],
          geos = new Map<string, PageGeo>();
        for (let i = 0; i < targets.length && !cancel.current; i++) {
          const r = targets[i],
            x = sheetOf.get(r.sid)!;
          setProgress(`Analysing ${x.sheet} (${i + 1} of ${targets.length})…`);
          try {
            const g = await geoOf(r);
            if (!g) {
              note(x.sheet + ": no PDF to analyse.");
              continue;
            }
            geos.set(r.key, g);
            pages.push(
              analyzePage(g, {
                key: r.key,
                sheet: x.sheet,
                title: x.title,
                ppf: r.ppf,
                pts: ptsOf(r),
              })
            );
          } catch (e) {
            note(x.sheet + ": " + errText(e));
          }
        }
        // finish grade is usually written on the elevations
        if (
          !cancel.current &&
          pages.length &&
          !pages.some(p => p.grade.length)
        ) {
          const els = a.recs
            .filter(
              r =>
                roleOfTitle(sheetOf.get(r.sid)?.title) === "elevation" &&
                MD.curRev(sheetOf.get(r.sid)!)?.n === r.rev
            )
            .slice(0, 6);
          for (const r of els) {
            if (cancel.current) break;
            const x = sheetOf.get(r.sid)!;
            setProgress(`Looking for finish grade on ${x.sheet}…`);
            try {
              const g = await geoOf(r);
              if (g)
                pages.push(
                  analyzePage(g, {
                    key: r.key,
                    sheet: x.sheet,
                    title: x.title,
                    ppf: r.ppf,
                  })
                );
            } catch (e) {
              note(x.sheet + ": " + errText(e));
            }
          }
        }
        if (cancel.current) {
          setProgress("Cancelled. Nothing was saved by this step.");
          return;
        }
        const parsed = autoPlanSchema.safeParse(assemble(pages));
        if (!parsed.success) {
          setProgress(
            "The drawings were analysed but the result could not be saved (it failed validation)."
          );
          return;
        }
        const plan = parsed.data;
        // members drawn like a labeled one, on the plans that were placed
        const at = new Date().toISOString();
        let added = 0;
        for (const r of targets) {
          const ar = plan.reads.find(p => p.key === r.key),
            g = geos.get(r.key),
            x = sheetOf.get(r.sid)!;
          if (!g || !ar || !ar.views.some(v => v.g != null)) continue;
          // MAX.pcs: the read's total piece cap (the server's limit)
          const adds = typicalMembers(g, r, MAX.pcs);
          if (!adds.length) continue;
          setProgress(
            `Adding ${plural(adds.length, "typical member")} on ${x.sheet}…`
          );
          try {
            await latest.current.save(
              {
                sid: r.sid,
                rev: r.rev,
                pg: r.pg,
                id: r.id,
                version: r.version,
                v: r.v,
              },
              { ...dataOf(r), pcs: withTypical(r.pcs, adds, at) },
              "Auto builder: " +
                plural(adds.length, "typical member") +
                " added on " +
                x.sheet +
                " (Needs review)",
              { quiet: true }
            );
            added += adds.length;
          } catch (e) {
            note(x.sheet + ": typical members not saved — " + errText(e));
          }
        }
        setProgress("Saving the model placement…");
        const now = latest.current,
          ok = await now.saveSettings(
            { ...now.cfg, auto: plan },
            now.job.data?.settings.version ?? 0
          );
        if (ok) {
          const placed = plan.reads.filter(p =>
            p.views.some(v => v.g != null)
          ).length;
          setProgress(
            `Built: ${plural(placed, "plan")} placed in ${plural(plan.groups, "model group")}` +
              (added
                ? `, ${plural(added, "typical member")} added for review`
                : "") +
              "."
          );
          toast.success("Auto builder saved the model.");
        } else
          setProgress(
            "The placement was not saved. Run the Auto builder again."
          );
      } catch (e) {
        setProgress("Auto builder stopped: " + errText(e));
      } finally {
        docs.forEach(d => void d.destroy());
        running.current = false;
        setPhase("idle");
      }
    })();
  }, [phase]);

  /** what each current sheet is and what the model has from it */
  const rows = useMemo(() => {
    const autoBy = new Map((api.cfg.auto?.reads ?? []).map(a => [a.key, a]));
    return api.sheets.map(x => {
      const rev = MD.curRev(x),
        reads = rev
          ? api.recs.filter(r => r.sid === x.id && r.rev === rev.n)
          : [],
        role: SheetRole =
          reads.map(r => autoBy.get(r.key)?.role).find(Boolean) ??
          roleOfTitle(x.title),
        pcs = model.pieces.filter(p => p.sid === x.id),
        cols = model.cols.filter(c => c.sid === x.id).length,
        review = pcs.filter(p => p.st === "auto").length,
        typical = reads.reduce(
          (n, r) => n + r.pcs.filter(p => MD.live(p) && isTypical(p)).length,
          0
        ),
        why = Array.from(
          new Set(
            model.unplaced.filter(u => u.sheet === x.sheet).map(u => u.why)
          )
        );
      const status = !rev
        ? "No drawing file on the current revision."
        : !rev.pdf
          ? "Only a preview image — attach the PDF to read it."
          : !reads.length
            ? "Not read yet."
            : pcs.length || cols
              ? `In the model: ${plural(pcs.length, "piece")}, ${plural(cols, "column")}` +
                (typical ? ` (${typical} typical added)` : "") +
                (review ? ` — ${review} need review` : "")
              : why.join("; ") || ROLE_TEXT[role];
      return { x, rev, role, status, inModel: pcs.length > 0 || cols > 0 };
    });
  }, [api.sheets, api.recs, api.cfg.auto, model]);
  const review = model.pieces.filter(p => p.st === "auto").length,
    empty = !model.pieces.length && !model.cols.length,
    plan = api.cfg.auto;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-[760px]">
          <h2 className="text-lg font-semibold">Auto builder</h2>
          <p className="text-sm text-muted-foreground">
            Builds the job’s 3D model from its drawings: reads every current
            sheet, places plans by their grid lines, and places plans without
            grid lines (canopies, walkways, plans split by match lines) from
            their view titles, top-of-steel notes and match lines. Members drawn
            like a labeled one are added as “Needs review”. Elevations, details,
            isometric views and anchor bolt plans are used for reference, not
            modeled.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button disabled={!api.canEdit || busy} onClick={() => void start()}>
            {busy ? "Building…" : plan ? "Rebuild 3D model" : "Build 3D model"}
          </Button>
          {busy && (
            <Button
              variant="outline"
              onClick={() => {
                cancel.current = true;
                setProgress("Cancelling after the current drawing…");
              }}
            >
              Cancel
            </Button>
          )}
          <Button variant="outline" disabled={empty} onClick={onOpenModel}>
            Open 3D model
          </Button>
        </div>
      </div>
      {!api.canEdit && (
        <p className="text-sm text-muted-foreground">
          You can view the result; building needs edit rights on this job’s
          model.
        </p>
      )}
      {(progress || busy) && (
        <p
          className="rounded border border-[var(--ks-rule)] bg-[var(--ks-paper)] p-3 text-sm"
          role="status"
          aria-live="polite"
        >
          {progress || "Working…"}
        </p>
      )}
      {found.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-5 text-[13px] text-muted-foreground">
          {found.map((s, i) => (
            <li key={i}>{s}</li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded border border-[var(--ks-rule)] px-3 py-2 text-[13px]">
        <span className="font-semibold">
          {plural(model.pieces.length, "piece")} ·{" "}
          {plural(model.cols.length, "column")} ·{" "}
          {plural(model.groups, "group")}
        </span>
        {review > 0 && (
          <span className="text-[var(--ks-amber)]">
            {review} need review on the Pieces list
          </span>
        )}
        {plan && (
          <span className="text-muted-foreground">
            Last auto build {new Date(plan.at).toLocaleString()}
            {plan.base != null
              ? ` · base at finish grade ${plan.baseText || plan.base + " ft"}`
              : ""}
          </span>
        )}
        <span className="ml-auto inline-flex items-center gap-2">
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
            empty || noGL
              ? []
              : [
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
                ]
          }
        />
        {empty ? (
          <div className="grid h-full place-items-center p-6 text-center text-[13px] text-muted-foreground">
            {api.recs.length
              ? "No framing plan is placed yet. Run Build 3D model."
              : "Nothing to show yet: build the model from the drawings."}
          </div>
        ) : (
          <View3D
            model={model}
            sel={sel}
            colorBy="review"
            view={cam}
            onPick={k => setSel(k)}
            onNoGL={() => setNoGL(true)}
            label={
              "Auto-built 3D model: " +
              plural(model.pieces.length, "piece") +
              ", " +
              plural(model.cols.length, "column")
            }
          />
        )}
      </div>
      <section className="space-y-2">
        <h3 className="text-[15px] font-semibold">
          What each sheet gave the model
        </h3>
        <div className="overflow-x-auto rounded border border-[var(--ks-rule)]">
          <table className="w-full text-[13px]">
            <thead className="bg-[var(--ks-paper)] text-left text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">Sheet</th>
                <th className="px-3 py-2 font-medium">Title</th>
                <th className="px-3 py-2 font-medium">What it is</th>
                <th className="px-3 py-2 font-medium">Result</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ x, rev, role, status, inModel }) => (
                <tr
                  key={x.id}
                  className="border-t border-[var(--ks-rule)] align-top"
                >
                  <td className="px-3 py-1.5">
                    <button
                      type="button"
                      className="num underline-offset-2 hover:underline"
                      onClick={() =>
                        openSheet(x.id, rev ? { rev: rev.n } : undefined)
                      }
                    >
                      {x.sheet}
                    </button>
                  </td>
                  <td className="px-3 py-1.5">{x.title}</td>
                  <td className="px-3 py-1.5 text-muted-foreground">
                    {ROLE_TEXT[role].split(" — ")[0]}
                  </td>
                  <td
                    className={
                      "px-3 py-1.5 " + (inModel ? "" : "text-muted-foreground")
                    }
                  >
                    {status}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {plan && plan.notes.length > 0 && (
          <details className="text-[13px]">
            <summary className="cursor-pointer text-muted-foreground">
              How the plans were joined ({plan.notes.length})
            </summary>
            <ul className="mt-1 list-disc space-y-0.5 pl-5">
              {plan.notes.map((n, i) => (
                <li key={i}>{n}</li>
              ))}
            </ul>
          </details>
        )}
        <p className="text-[12px] text-muted-foreground">
          Assisted model from the drawings: sizes are nominal and positions are
          as drawn. Check added pieces on the Pieces list before using counts or
          weights. It is not a fabrication, erection or engineering model.
        </p>
      </section>
      {stairProfile && (
        <details className="rounded border border-[var(--ks-rule)] p-3">
          <summary className="cursor-pointer text-[15px] font-semibold">
            Multi-flight stair assemblies (from this job’s stair layout profile)
          </summary>
          <div className="mt-3">
            <StairSetBuilder api={api} openSheet={openSheet} />
          </div>
        </details>
      )}
    </div>
  );
}
