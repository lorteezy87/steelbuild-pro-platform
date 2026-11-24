import { useState } from "react";
import { ArrowDown, ArrowUp, GripVertical, Plus, X } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, Panel } from "@/components/ks/Layout";
import {
  BUILTIN_WIDGETS,
  KPI_MEASURES,
  NOTE_MAX_LENGTH,
  WIDGET_SIZES,
} from "@shared/dashboardWidgets";
import { DASHBOARD_WIDGET_CAP } from "@shared/reports";
import type { DashboardWidget } from "../../../../drizzle/schema";
import type { RenderedDashboardWidget } from "../../../../server/services/dashboardWidgets";
import { dashboardSelectClass } from "./DashboardFilters";
import { WidgetContent, WIDGET_SPANS, widgetTitle } from "./WidgetContent";

export function editWidgets(
  widgets: readonly DashboardWidget[]
): DashboardWidget[] {
  return widgets.map((w, i) => ({ ...w, id: w.id ?? `legacy-${i}` }));
}
export function WidgetPicker({
  count,
  onAdd,
}: {
  count: number;
  onAdd: (widget: DashboardWidget) => void;
}) {
  const [choice, setChoice] = useState("builtin:tons");
  const reports = trpc.reports.list.useQuery();
  return (
    <div className="flex flex-wrap items-end gap-3">
      <Field label="Widget picker" className="min-w-0 flex-1">
        <select
          className={`${dashboardSelectClass} w-full`}
          value={choice}
          onChange={e => setChoice(e.target.value)}
          aria-label="Choose a widget"
        >
          <optgroup label="Built-in steel widgets">
            {Object.entries(BUILTIN_WIDGETS).map(([key, item]) => (
              <option key={key} value={`builtin:${key}`}>
                {item.label}
                {item.financial ? " · financial access" : ""}
              </option>
            ))}
          </optgroup>
          <optgroup label="KPI tiles">
            {Object.entries(KPI_MEASURES).map(([key, item]) => (
              <option key={key} value={`kpi:${key}`}>
                {item.label}
              </option>
            ))}
          </optgroup>
          <optgroup label="Saved reports">
            {(reports.data ?? []).map(r => (
              <option key={r.id} value={`report:${r.id}`}>
                {r.name}
                {r.isShared ? "" : " · private"}
              </option>
            ))}
            {!reports.data?.length && (
              <option disabled value="unavailable">
                No available saved reports
              </option>
            )}
          </optgroup>
          <optgroup label="Notes">
            <option value="note:text">Plain-text note</option>
          </optgroup>
        </select>
      </Field>
      <Button
        className="min-h-12"
        variant="outline"
        disabled={count >= DASHBOARD_WIDGET_CAP}
        onClick={() => {
          const [type, key] = choice.split(":");
          const id = crypto.randomUUID();
          const widget: DashboardWidget =
            type === "report"
              ? { id, type: "report", reportId: Number(key), size: "md" }
              : type === "kpi"
                ? {
                    id,
                    type: "kpi",
                    size: "sm",
                    config: {
                      measure: key,
                      higherIsBetter: true,
                      amberPct: 10,
                    },
                  }
                : type === "note"
                  ? { id, type: "note", size: "full", config: { text: "" } }
                  : { id, type: "builtin", size: "md", config: { key } };
          onAdd(widget);
        }}
      >
        <Plus className="size-4" />
        Add widget
      </Button>
      <p className="w-full text-xs text-[var(--ks-muted)]">
        {count} / {DASHBOARD_WIDGET_CAP} widgets. Private reports stay
        unavailable to other viewers.
      </p>
    </div>
  );
}
export function WidgetEditor({
  widgets,
  onChange,
  preview,
}: {
  widgets: DashboardWidget[];
  onChange: (widgets: DashboardWidget[]) => void;
  preview?: RenderedDashboardWidget[];
}) {
  const [dragging, setDragging] = useState<number | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const reports = trpc.reports.list.useQuery();
  const update = (i: number, patch: Partial<DashboardWidget>) =>
    onChange(widgets.map((w, n) => (n === i ? { ...w, ...patch } : w)));
  const move = (from: number, to: number) => {
    if (to < 0 || to >= widgets.length || from === to) return;
    const next = [...widgets];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    onChange(next);
    setAnnouncement(`Widget moved to position ${to + 1}`);
  };
  return (
    <>
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
      <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-12">
        {widgets.map((w, i) => {
          const rendered = preview?.find(p => p.id === w.id) ?? {
            ...w,
            data: null,
            result: null,
            report: null,
            error: null,
          };
          const config = w.config ?? {};
          return (
            <div
              key={w.id ?? i}
              className={WIDGET_SPANS[w.size]}
              onDragOver={e => {
                if (dragging !== null) e.preventDefault();
              }}
              onDrop={e => {
                e.preventDefault();
                if (dragging !== null) move(dragging, i);
                setDragging(null);
              }}
            >
              <Panel
                title={`${i + 1}. ${widgetTitle(rendered)}`}
                actions={
                  <>
                    <button
                      type="button"
                      draggable
                      aria-label={`Drag widget ${i + 1} to reorder`}
                      className="flex min-h-12 min-w-8 items-center justify-center cursor-grab"
                      onDragStart={e => {
                        setDragging(i);
                        e.dataTransfer.setData("text/plain", String(i));
                        e.dataTransfer.effectAllowed = "move";
                      }}
                      onDragEnd={() => setDragging(null)}
                    >
                      <GripVertical className="size-4" />
                    </button>
                    <Button
                      variant="ghost"
                      className="min-h-12 px-2"
                      disabled={i === 0}
                      aria-label={`Move widget ${i + 1} up`}
                      onClick={() => move(i, i - 1)}
                    >
                      <ArrowUp className="size-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      className="min-h-12 px-2"
                      disabled={i === widgets.length - 1}
                      aria-label={`Move widget ${i + 1} down`}
                      onClick={() => move(i, i + 1)}
                    >
                      <ArrowDown className="size-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      className="min-h-12 px-2"
                      aria-label={`Remove widget ${i + 1}`}
                      onClick={() =>
                        onChange(widgets.filter((_, n) => n !== i))
                      }
                    >
                      <X className="size-4" />
                    </Button>
                  </>
                }
              >
                <div className="space-y-3 border-b border-[var(--ks-rule)] p-3">
                  <Field label="Title">
                    <Input
                      value={w.title ?? ""}
                      aria-label={`Widget ${i + 1} title`}
                      maxLength={120}
                      placeholder="Default title"
                      onChange={e =>
                        update(i, { title: e.target.value || undefined })
                      }
                    />
                  </Field>
                  <Field label="Size">
                    <select
                      className={`${dashboardSelectClass} w-full`}
                      value={w.size}
                      aria-label={`Widget ${i + 1} size`}
                      onChange={e =>
                        update(i, {
                          size: e.target.value as DashboardWidget["size"],
                        })
                      }
                    >
                      {Object.entries(WIDGET_SIZES).map(([key, label]) => (
                        <option value={key} key={key}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </Field>
                  {w.type === "builtin" && (
                    <Field label="Steel widget">
                      <select
                        className={`${dashboardSelectClass} w-full`}
                        value={String(config.key)}
                        onChange={e =>
                          update(i, { config: { key: e.target.value } })
                        }
                      >
                        {Object.entries(BUILTIN_WIDGETS).map(([key, item]) => (
                          <option key={key} value={key}>
                            {item.label}
                          </option>
                        ))}
                      </select>
                    </Field>
                  )}
                  {w.type === "note" && (
                    <Field label="Note (plain text)">
                      <textarea
                        className={`${dashboardSelectClass} min-h-32 w-full py-2`}
                        aria-label={`Widget ${i + 1} note`}
                        value={String(config.text ?? "")}
                        maxLength={NOTE_MAX_LENGTH}
                        onChange={e =>
                          update(i, { config: { text: e.target.value } })
                        }
                      />
                      <p className="text-xs text-[var(--ks-muted)]">
                        {String(config.text ?? "").length} / {NOTE_MAX_LENGTH}{" "}
                        characters
                      </p>
                    </Field>
                  )}
                  {w.type === "kpi" && (
                    <>
                      <Field label="KPI source">
                        <select
                          className={`${dashboardSelectClass} w-full`}
                          value={
                            config.measure
                              ? `measure:${config.measure}`
                              : `report:${config.reportId}`
                          }
                          aria-label={`Widget ${i + 1} KPI source`}
                          onChange={e => {
                            const [type, key] = e.target.value.split(":");
                            const {
                              measure: _m,
                              reportId: _r,
                              ...rest
                            } = config;
                            update(i, {
                              config: {
                                ...rest,
                                ...(type === "measure"
                                  ? { measure: key }
                                  : { reportId: Number(key) }),
                              },
                            });
                          }}
                        >
                          <optgroup label="Built-in measures">
                            {Object.entries(KPI_MEASURES).map(([key, item]) => (
                              <option key={key} value={`measure:${key}`}>
                                {item.label}
                              </option>
                            ))}
                          </optgroup>
                          <optgroup label="Saved report metric">
                            {(reports.data ?? []).map(r => (
                              <option key={r.id} value={`report:${r.id}`}>
                                {r.name}
                              </option>
                            ))}
                          </optgroup>
                        </select>
                      </Field>
                      <Field label="Target (optional)">
                        <Input
                          type="number"
                          step="any"
                          value={
                            config.target === undefined
                              ? ""
                              : String(config.target)
                          }
                          aria-label={`Widget ${i + 1} target`}
                          onChange={e =>
                            update(i, {
                              config: {
                                ...config,
                                target:
                                  e.target.value === ""
                                    ? undefined
                                    : Number(e.target.value),
                              },
                            })
                          }
                        />
                      </Field>
                      <Field label="Better direction">
                        <select
                          className={`${dashboardSelectClass} w-full`}
                          value={
                            config.higherIsBetter === false ? "lower" : "higher"
                          }
                          onChange={e =>
                            update(i, {
                              config: {
                                ...config,
                                higherIsBetter: e.target.value === "higher",
                              },
                            })
                          }
                        >
                          <option value="higher">Higher is better</option>
                          <option value="lower">Lower is better</option>
                        </select>
                      </Field>
                      <Field label="Amber band (%)">
                        <Input
                          type="number"
                          min={0}
                          max={100}
                          value={Number(config.amberPct ?? 10)}
                          aria-label={`Widget ${i + 1} amber band percent`}
                          onChange={e =>
                            update(i, {
                              config: {
                                ...config,
                                amberPct: Number(e.target.value),
                              },
                            })
                          }
                        />
                      </Field>
                    </>
                  )}
                  {(w.type === "report" || w.type === undefined) && (
                    <Field label="Saved report">
                      <select
                        className={`${dashboardSelectClass} w-full`}
                        value={w.reportId ?? ""}
                        onChange={e =>
                          update(i, { reportId: Number(e.target.value) })
                        }
                      >
                        {!(reports.data ?? []).some(
                          r => r.id === w.reportId
                        ) && (
                          <option value={w.reportId}>Report unavailable</option>
                        )}
                        {(reports.data ?? []).map(r => (
                          <option key={r.id} value={r.id}>
                            {r.name}
                          </option>
                        ))}
                      </select>
                    </Field>
                  )}
                </div>
                {preview ? (
                  <WidgetContent widget={rendered} />
                ) : (
                  <p className="p-4 text-xs text-[var(--ks-muted)]">
                    Loading preview…
                  </p>
                )}
              </Panel>
            </div>
          );
        })}
      </div>
    </>
  );
}
