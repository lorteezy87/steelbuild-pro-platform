import { ProductionCapture } from "./ProductionCapture";
import { LocateFixed, PanelRightClose, PanelRightOpen } from "lucide-react";
import {
  FullscreenButton,
  FullscreenViewerBar,
} from "@/components/ks/FullscreenButton";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { errMsg, fmtDate } from "@/lib/format";
import { STAGES } from "@shared/workspace";
import { PieceVerification } from "./PieceVerification";
import { View3D, PlanView } from "./View3D";
import type { ModelApi } from "./data";
import { ImportedModelsPanel } from "./imports/ImportedModelsPanel";
import { ImportProperties } from "./imports/ImportProperties";
import { REGISTER_PAGE, isStageDone, stageDate } from "./pieceRegister";
import { useVerificationWorkspace } from "./useVerificationWorkspace";
export function VerificationWorkspace({ api }: { api: ModelApi }) {
  const vw = useVerificationWorkspace({ api });
  // Bulk milestone bar: inside the piece list, directly under its toolbar, so it stays next to the checked rows.
  const bulkPanel = (!!vw.checked.length || !!vw.bulkResult) && (
    <div
      role="group"
      aria-label={`Bulk field update for ${vw.checked.length} selected pieces`}
      aria-busy={vw.bulkBusy}
      className="flex shrink-0 flex-col gap-2 border-b bg-muted/50 p-2 text-xs"
    >
      {!!vw.checked.length && (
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
                variant={vw.bulkStages.includes(st) ? "default" : "outline"}
                aria-pressed={vw.bulkStages.includes(st)}
                className="h-8 capitalize"
                disabled={vw.bulkBusy}
                onClick={() => vw.togglePieceStage(st)}
              >
                {st}
              </Button>
            ))}
            <span className="mx-1 text-muted-foreground">|</span>
            {vw.presets.map(pr => (
              <Button
                key={pr.label}
                type="button"
                size="sm"
                variant="ghost"
                className="h-8"
                disabled={vw.bulkBusy}
                onClick={() => vw.setBulkStages(pr.stages)}
              >
                {pr.label}
              </Button>
            ))}
          </div>
          {(() => {
            const byKey = new Map(vw.catalog.map(p => [p.key, p]));
            const outdated = vw.checked.filter(k => {
              const p = byKey.get(k);
              return !!p && vw.stale(p);
            }).length;
            return outdated > 0 ? (
              <label className="flex items-start gap-2 rounded border border-amber-500/40 bg-amber-500/10 px-2 py-1">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={vw.carryForward}
                  disabled={vw.bulkBusy}
                  onChange={e => vw.setCarryForward(e.target.checked)}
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
              value={vw.bulkDone ? "complete" : "undo"}
              disabled={vw.bulkBusy}
              onChange={e => vw.setBulkDone(e.target.value === "complete")}
            >
              <option value="complete">Mark complete</option>
              <option value="undo">Undo (mark not done)</option>
            </select>
            <input
              type="date"
              aria-label="Bulk work date"
              className="h-8 rounded border bg-background px-2"
              value={vw.bulkDate}
              disabled={vw.bulkBusy}
              onChange={e => vw.setBulkDate(e.target.value)}
            />
            <Input
              aria-label="Bulk update note"
              className="h-8 w-56"
              value={vw.bulkNote}
              disabled={vw.bulkBusy}
              onChange={e => vw.setBulkNote(e.target.value)}
              placeholder="Field note / reason (optional)"
              maxLength={2000}
            />
            <Button
              size="sm"
              className="h-8"
              disabled={!api.canEdit || vw.bulkBusy || !vw.bulkStages.length}
              onClick={() => void vw.saveBulk()}
            >
              {vw.bulkBusy
                ? "Saving…"
                : `Save ${vw.bulkStages.length || ""} milestone${vw.bulkStages.length === 1 ? "" : "s"} to ${vw.checked.length} ${vw.checked.length === 1 ? "piece" : "pieces"}`}
            </Button>
          </div>
        </>
      )}
      {vw.bulkResult && (
        <div
          role={vw.bulkResult.ok ? "status" : "alert"}
          className={
            "flex items-start gap-2 rounded border px-2 py-1 " +
            (vw.bulkResult.ok
              ? "border-green-600/40 bg-green-600/10"
              : "border-red-600/40 bg-red-600/10")
          }
        >
          <span className="flex-1">
            {vw.bulkResult.ok ? "✓ " : "⚠ "}
            {vw.bulkResult.text}
          </span>
          <button
            type="button"
            className="text-muted-foreground underline"
            onClick={() => vw.setBulkResult(null)}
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
      data-list={vw.layout}
    >
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b p-2">
        <div
          role="group"
          aria-label="Erection filter"
          className="flex flex-wrap gap-1"
        >
          {vw.quickFilters.map(q => (
            <Button
              key={q.value}
              size="sm"
              variant={vw.filter === q.value ? "default" : "outline"}
              aria-pressed={vw.filter === q.value}
              className="h-8"
              onClick={() => {
                vw.setFilter(q.value);
                vw.setPage(0);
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
            disabled={vw.bulkBusy || !vw.filtered.length}
            onClick={() => vw.setChecked(vw.filtered.map(p => p.key))}
          >
            Select all matching ({vw.filtered.length})
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="h-8"
            disabled={!vw.checked.length}
            onClick={() => vw.setChecked([])}
          >
            Clear selection
          </Button>
        </div>
      </div>
      {bulkPanel}
      <div ref={vw.listRef} className="ks-verif-list flex-1 overflow-auto">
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
            {vw.filtered
              .slice(vw.page * REGISTER_PAGE, (vw.page + 1) * REGISTER_PAGE)
              .map(p => {
                const record = vw.workspace[p.key];
                const erected = isStageDone(record, p.fingerprint, "erected");
                const erectedOn = erected
                  ? stageDate(record, p.fingerprint, "erected")
                  : null;
                const placed = !!p.geometry && !p.imported;
                const isSelected = vw.selected === p.key;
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
                        checked={vw.checkedSet.has(p.key)}
                        title="Shift-click to select or clear a range"
                        disabled={vw.bulkBusy}
                        onClick={e => {
                          vw.shiftRange.current = (
                            e as React.MouseEvent
                          ).shiftKey;
                        }}
                        onChange={e => {
                          const on = e.target.checked,
                            anchor = vw.lastChecked.current;
                          vw.lastChecked.current = p.key;
                          vw.setChecked(keys => {
                            const next = new Set(keys);
                            const order = vw.filtered.map(x => x.key);
                            const a = anchor ? order.indexOf(anchor) : -1,
                              b = order.indexOf(p.key);
                            const range =
                              vw.shiftRange.current && a >= 0 && b >= 0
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
                          onClick={() => vw.select(p.key)}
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
                      {vw.stale(p)
                        ? "Changed"
                        : vw.checkedDimension(p)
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
                        onClick={() => vw.locate(p.key)}
                      >
                        <LocateFixed className="h-4 w-4" />
                      </Button>
                    </td>
                  </tr>
                );
              })}
            {!vw.filtered.length && (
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
          {vw.checked.length} selected · {vw.filtered.length} matching
        </span>
        <div className="ml-auto flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            className="h-8"
            disabled={vw.page === 0}
            onClick={() => vw.setPage(p => p - 1)}
          >
            Previous pieces
          </Button>
          <span>
            Page {vw.page + 1} of {vw.pageCount}
          </span>
          <Button
            size="sm"
            variant="outline"
            className="h-8"
            disabled={(vw.page + 1) * REGISTER_PAGE >= vw.filtered.length}
            onClick={() => vw.setPage(p => p + 1)}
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
          <Button variant="outline" onClick={vw.exportCsv}>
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
                  const page =
                    await vw.historyUtils.model.workspaceHistory.fetch({
                      projectId: api.projectId,
                      afterId,
                      throughId,
                    });
                  throughId = page.throughId;
                  events.push(...page.events);
                  if (page.nextCursor === null) break;
                  afterId = page.nextCursor;
                } while (true);
                vw.download(
                  "model-workspace-history.json",
                  JSON.stringify(
                    {
                      projectId: api.projectId,
                      exported: new Date().toISOString(),
                      throughId,
                      workspace: vw.workspace,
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
      {!vw.catalog.length &&
      !vw.imports.rows.some(row => row.visible && row.status === "ready") ? (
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
                value={vw.actualScope}
                onChange={e => {
                  vw.setScope(e.target.value);
                  vw.setSelected(null);
                  vw.setChecked([]);
                  vw.setPage(0);
                  vw.setCam({ v: "fit", n: Date.now() });
                }}
              >
                {vw.scopes.map(s => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
            <label className="text-xs">
              Search pieces
              <Input
                aria-label="Search workspace pieces"
                value={vw.search}
                onChange={e => {
                  vw.setSearch(e.target.value);
                  vw.setPage(0);
                }}
                placeholder="Mark, name or component"
              />
            </label>
            <label className="text-xs">
              Show
              <select
                aria-label="Workspace status filter"
                className="block rounded border bg-background p-2"
                value={vw.filter}
                onChange={e => {
                  vw.setFilter(e.target.value);
                  vw.setPage(0);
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
                value={vw.colorStage}
                onChange={e =>
                  vw.setColorStage(e.target.value as typeof vw.colorStage)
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
                checked={vw.original}
                onChange={e => vw.setOriginal(e.target.checked)}
              />
              Compare original geometry
            </label>
          </div>
          <div className="flex flex-wrap gap-4 rounded border p-3 text-sm">
            <b>{vw.scoped.length} pieces in group</b>
            {STAGES.map(s => (
              <span key={s}>
                {s}: {vw.counts[s]}/{vw.scoped.length}
              </span>
            ))}
            <span>
              Dimension checks: {vw.scoped.filter(vw.checkedDimension).length}
            </span>
          </div>
          <ImportedModelsPanel api={vw.imports} canEdit={api.canEdit} />
          <ProductionCapture
            projectId={api.projectId}
            pieces={vw.catalog
              .filter(p =>
                (vw.checked.length
                  ? vw.checked
                  : vw.selected
                    ? [vw.selected]
                    : []
                ).includes(p.key)
              )
              .map(p => ({ key: p.key, fingerprint: p.fingerprint }))}
          />
          <div className="grid gap-4 xl:grid-cols-2 items-start">
            <div className="ks-verif-left" data-list={vw.layout}>
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                {(["fit", "top", "front", "side", "3d"] as const).map(v => (
                  <Button
                    key={v}
                    size="sm"
                    variant="outline"
                    onClick={() => vw.setCam({ v, n: Date.now() })}
                  >
                    {v === "3d"
                      ? "Perspective"
                      : v[0].toUpperCase() + v.slice(1)}
                  </Button>
                ))}
                {vw.colorStage !== "none" && (
                  <span className="text-xs self-center">
                    Color groups: Complete / Not recorded ({vw.colorStage})
                  </span>
                )}
                <Button
                  variant="outline"
                  size="sm"
                  className="hidden xl:inline-flex"
                  aria-pressed={vw.listLayout === "beside"}
                  title={
                    vw.listLayout === "below"
                      ? "Show the piece list next to the 3D model at full window height"
                      : "Show the piece list under the 3D model"
                  }
                  onClick={vw.toggleLayout}
                >
                  {vw.listLayout === "below" ? (
                    <PanelRightOpen className="mr-1 h-4 w-4" />
                  ) : (
                    <PanelRightClose className="mr-1 h-4 w-4" />
                  )}
                  {vw.listLayout === "below"
                    ? "List beside model"
                    : "List below model"}
                </Button>
                <FullscreenButton
                  active={vw.fs.active}
                  onToggle={vw.fs.toggle}
                />
              </div>
              <div
                ref={vw.fsRef}
                data-fs-bare
                className="ks-verif-viewer relative h-[clamp(320px,calc(100vh-260px),1600px)] shrink-0 rounded border overflow-hidden"
              >
                <FullscreenViewerBar
                  active={vw.fs.active}
                  onExit={vw.fs.exit}
                  views={(["fit", "top", "front", "side", "3d"] as const).map(
                    v => ({
                      label:
                        v === "3d"
                          ? "Perspective"
                          : v[0].toUpperCase() + v.slice(1),
                      onClick: () => vw.setCam({ v, n: Date.now() }),
                    })
                  )}
                />
                {!vw.model.pieces.length &&
                !vw.importLayers.some(layer => layer.visible) ? (
                  <p className="p-5">
                    No placed geometry for this filter. Use the piece list.
                  </p>
                ) : vw.noGL ? (
                  <PlanView
                    model={vw.model}
                    sel={vw.selected}
                    onPick={vw.select}
                  />
                ) : (
                  <View3D
                    model={vw.model}
                    imports={vw.importLayers}
                    sel={vw.selected}
                    onPick={vw.select}
                    colorBy={vw.colorStage === "none" ? "steel" : "sequence"}
                    view={vw.cam}
                    focus={vw.focus}
                    label="Verification workspace model"
                    onNoGL={() => vw.setNoGL(true)}
                  />
                )}
              </div>
              {vw.layout === "below" && register}
            </div>
            <div className="min-w-0 space-y-3">
              {vw.layout === "beside" && register}
              {(vw.selectedPiece?.imported || vw.importedNode) && (
                <ImportProperties
                  piece={vw.selectedPiece?.imported}
                  nodeName={vw.importedNode}
                  projectId={api.projectId}
                  canPlan={api.canEdit}
                  onClose={() => vw.select(null)}
                />
              )}
              {vw.selectedPiece ? (
                <PieceVerification
                  key={vw.selectedPiece.key + vw.selectedPiece.fingerprint}
                  piece={vw.selectedPiece}
                  record={vw.workspace[vw.selectedPiece.key]}
                  api={api}
                  busy={vw.update.isPending}
                  onSave={vw.save}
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
          Historical pieces no longer in the current model ({vw.archived.length}
          )
        </summary>
        <p className="my-2 text-xs">
          History is retained; it is not transferred to new geometry or included
          in current totals. Export full history for the complete journal.
        </p>
        <div className="max-h-60 overflow-auto">
          {vw.archived.map(([key, r]) => (
            <p key={key} className="text-xs mb-1">
              {r.name} · {r.events.length} events · {key}
            </p>
          ))}
        </div>
      </details>
    </div>
  );
}
