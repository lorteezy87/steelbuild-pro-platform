import { addDays, diffDays, fmtDate, fmtTons, parseDay } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useId, useMemo, type PointerEvent, type RefObject } from "react";
import {
  barGeometry,
  dependencyPath,
  HEADER_HEIGHT,
  ROW_HEIGHT,
  rulerSegments,
  type Dependency,
  type GanttTask,
  type TaskList,
  type TaskRow,
  type Zoom,
  rulerSpans,
} from "./model";

export type GestureMode = "move" | "resize" | "link" | "progress";
export type DragPreview = {
  taskId: number;
  mode: GestureMode;
  start: string;
  finish: string;
  duration: number;
  x: number;
  y: number;
  targetId: number | null;
  changed: boolean;
  percentComplete?: number;
  /** Summary drag: per-task previewed dates (work-calendar shift; started tasks unchanged). */
  shift?: {
    dates: Map<number, { start: string; finish: string }>;
    workDays: number;
  };
};
export type TimelineProps = {
  rows: TaskRow[];
  dependencies: Dependency[];
  external: TaskList["external"];
  baseline: TaskList["baseline"];
  first: string;
  days: number;
  dayWidth: number;
  today: string;
  zoom: Zoom;
  visibleDayStart: number;
  visibleDayEnd: number;
  startIndex: number;
  endIndex: number;
  selectedId: number | null;
  selectedDependency: number | null;
  /** Write each task's name beside its bar. */
  labels?: boolean;
  critical: boolean;
  showBaseline: boolean;
  editable: boolean;
  progressable: boolean;
  busy: boolean;
  preview: DragPreview | null;
  bodyRef: RefObject<HTMLDivElement | null>;
  onOpen: (id: number) => void;
  onSelectDependency: (id: number) => void;
  onBegin: (
    event: PointerEvent<HTMLElement>,
    task: GanttTask,
    mode: GestureMode
  ) => void;
  onMove: (event: PointerEvent<HTMLElement>) => void;
  onEnd: (event: PointerEvent<HTMLElement>) => void;
  onCancel: () => void;
};

export function TimelineRuler({
  first,
  days,
  dayWidth,
  zoom,
  visibleDayStart,
  visibleDayEnd,
  today,
  stickyLeft = 0,
}: Pick<
  TimelineProps,
  | "first"
  | "days"
  | "dayWidth"
  | "zoom"
  | "visibleDayStart"
  | "visibleDayEnd"
  | "today"
> & {
  /** Width of the task grid pinned over the left of the scroller: month labels stop at its edge, not under it. */
  stickyLeft?: number;
}) {
  const segments = rulerSegments(
    first,
    days,
    zoom,
    visibleDayStart,
    visibleDayEnd
  );
  const spans = rulerSpans(first, days, zoom, visibleDayStart, visibleDayEnd);
  const todayX = (diffDays(first, today) + 0.5) * dayWidth;
  return (
    <div
      className="ruler-ticks relative shrink-0 border-b border-[var(--ks-rule)] bg-[var(--ks-rule-soft)]"
      style={{
        width: days * dayWidth,
        height: HEADER_HEIGHT,
        backgroundSize: `${dayWidth}px 10px`,
        backgroundRepeat: "repeat-x",
        backgroundPosition: "left bottom",
      }}
    >
      {/* Upper band: the month (the year at month zoom). Its label stays in view while the month is on screen. */}
      {spans.map(span => (
        <div
          key={`span-${span.index}`}
          // Clipped, not scrollable: a scrolling box here would stop the label from sticking to the pane's edge.
          className="absolute top-0 h-[24px] overflow-clip border-b border-l border-[var(--ks-rule)]"
          style={{ left: span.index * dayWidth, width: span.length * dayWidth }}
        >
          <span
            className="sticky inline-block whitespace-nowrap px-2 pt-[5px] text-[12px] font-semibold leading-none text-[var(--ks-ink)]"
            style={{ left: stickyLeft }}
          >
            {span.label}
          </span>
        </div>
      ))}
      {segments.map(segment => (
        <div
          key={segment.index}
          className="absolute bottom-0 top-[24px] border-l border-[var(--ks-rule)] px-1.5 pt-1"
          style={{
            left: segment.index * dayWidth,
            width: segment.length * dayWidth,
          }}
        >
          <div
            className="num truncate text-xs leading-tight text-[var(--ks-ink-2)]"
            data-hint={
              zoom === "week"
                ? `Week of ${fmtDate(segment.day, { year: true })}`
                : fmtDate(segment.day, { year: true })
            }
          >
            {zoom === "day" ? (
              <>
                <span className="text-muted-foreground">
                  {parseDay(segment.day).toLocaleDateString("en-US", {
                    weekday: "narrow",
                    timeZone: "UTC",
                  })}
                </span>{" "}
                {parseDay(segment.day).getUTCDate()}
              </>
            ) : zoom === "week" ? (
              parseDay(segment.day).getUTCDate()
            ) : (
              parseDay(segment.day).toLocaleDateString("en-US", {
                month: "short",
                timeZone: "UTC",
              })
            )}
          </div>
        </div>
      ))}
      {todayX >= 0 && todayX < days * dayWidth && (
        <div
          className="absolute bottom-0 z-10 h-4 border-l-2 border-[var(--ks-accent)]"
          style={{ left: todayX }}
          data-hint={`Today: ${today}`}
        >
          {/* Hangs to the right of the line, so it is whole even when today is the first day shown. */}
          <span className="absolute -top-3.5 left-0 rounded-sm rounded-bl-none bg-[var(--ks-accent)] px-1 text-xs font-medium leading-4 text-white">
            Today
          </span>
        </div>
      )}
    </div>
  );
}

export function Timeline(props: TimelineProps) {
  const { rows, first, days, dayWidth, startIndex, endIndex, preview } = props;
  const width = days * dayWidth;
  const height = rows.length * ROW_HEIGHT;
  const markerId = useId().replace(/:/g, "");
  const baselineById = useMemo(
    () => new Map(props.baseline.map(b => [b.taskId, b])),
    [props.baseline]
  );
  const rowById = useMemo(
    () => new Map(rows.map((r, index) => [r.task.id, { ...r, index }])),
    [rows]
  );
  const externalById = useMemo(
    () => new Map(props.external.map(t => [t.id, t])),
    [props.external]
  );
  const shadeDays = [];
  for (
    let index = Math.max(0, props.visibleDayStart - 8);
    index < Math.min(days, props.visibleDayEnd + 8);
    index++
  ) {
    const day = addDays(first, index);
    const wd = parseDay(day).getUTCDay();
    if (wd === 0 || wd === 6) shadeDays.push(index);
  }
  function geometry(task: GanttTask) {
    const shifted = preview?.shift?.dates.get(task.id);
    if (shifted) {
      return barGeometry(
        shifted.start,
        shifted.finish,
        first,
        dayWidth,
        task.kind === "milestone"
      );
    }
    const start =
      preview?.taskId === task.id && preview.mode !== "link"
        ? preview.start
        : task.startDate;
    const finish =
      preview?.taskId === task.id && preview.mode !== "link"
        ? preview.finish
        : task.finishDate;
    return start && finish
      ? barGeometry(start, finish, first, dayWidth, task.kind === "milestone")
      : null;
  }
  const connectors = props.dependencies.flatMap(dep => {
    const from = rowById.get(dep.predecessorId);
    const to = rowById.get(dep.successorId);
    if (from && to) {
      if (
        Math.max(from.index, to.index) < startIndex ||
        Math.min(from.index, to.index) >= endIndex
      )
        return [];
      const fromBar = geometry(from.task);
      const toBar = geometry(to.task);
      if (!fromBar || !toBar) return [];
      return [
        {
          dep,
          ...dependencyPath(
            dep.type,
            fromBar,
            from.index * ROW_HEIGHT + ROW_HEIGHT / 2,
            toBar,
            to.index * ROW_HEIGHT + ROW_HEIGHT / 2
          ),
          externalName: "",
          driving: props.critical && from.task.isCritical && to.task.isCritical,
        },
      ];
    }
    const local = to ?? from;
    const external = externalById.get(to ? dep.predecessorId : dep.successorId);
    if (
      !local ||
      !external ||
      local.index < startIndex ||
      local.index >= endIndex
    )
      return [];
    const bar = geometry(local.task);
    if (!bar) return [];
    const y = local.index * ROW_HEIGHT + ROW_HEIGHT / 2;
    const x = to
      ? dep.type[1] === "F"
        ? bar.finishX
        : bar.startX
      : dep.type[0] === "S"
        ? bar.startX
        : bar.finishX;
    const stub = to ? Math.max(2, x - 44) : x + 44;
    return [
      {
        dep,
        path: to
          ? `M ${stub} ${y - 12} H ${stub + 10} V ${y} H ${x}`
          : `M ${x} ${y} H ${stub - 10} V ${y - 12} H ${stub}`,
        labelX: stub - 5,
        labelY: y - 16,
        externalName: `${external.projectName}: ${external.name}`,
        driving: false,
        startX: undefined as number | undefined,
        startY: undefined as number | undefined,
      },
    ];
  });

  return (
    <div
      ref={props.bodyRef}
      className="relative shrink-0 bg-[var(--ks-paper)]"
      style={{ width, height }}
    >
      {shadeDays.map(index => (
        <div
          key={index}
          className="pointer-events-none absolute inset-y-0 bg-[var(--ks-bone)]"
          style={{ left: index * dayWidth, width: dayWidth }}
        />
      ))}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage: `linear-gradient(to bottom, transparent ${ROW_HEIGHT - 1}px, var(--ks-rule) ${ROW_HEIGHT - 1}px)`,
          backgroundSize: `100% ${ROW_HEIGHT}px`,
        }}
      />
      {props.today >= first && diffDays(first, props.today) < days && (
        <>
          <div
            className="pointer-events-none absolute inset-y-0 bg-[var(--ks-accent)]/[0.07]"
            style={{
              left: diffDays(first, props.today) * dayWidth,
              width: dayWidth,
            }}
          />
          <div
            className="pointer-events-none absolute inset-y-0 z-10 border-l-2 border-[var(--ks-accent)]"
            style={{ left: (diffDays(first, props.today) + 0.5) * dayWidth }}
          />
        </>
      )}
      <svg
        className="pointer-events-none absolute inset-0 z-[12] overflow-visible"
        width={width}
        height={height}
        aria-label="Task dependencies"
      >
        <defs>
          <marker
            id={markerId}
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerUnits="userSpaceOnUse"
            markerWidth="7"
            markerHeight="7"
            orient="auto-start-reverse"
          >
            <path d="M 0 0 L 10 5 L 0 10 z" fill="context-stroke" />
          </marker>
        </defs>
        {connectors.map(
          ({
            dep,
            path,
            labelX,
            labelY,
            externalName,
            driving,
            startX,
            startY,
          }) => {
            const picked = props.selectedDependency === dep.id;
            const stroke = picked
              ? "var(--ks-accent)"
              : driving
                ? "var(--ks-red-fill)"
                : "var(--ks-ink-2)";
            return (
              <g
                key={dep.id}
                role="button"
                tabIndex={0}
                aria-label={`${dep.type} dependency${dep.lagDays ? `, ${dep.lagDays} day lag` : ""}${externalName ? ` — ${externalName}` : ""}. Open link details.`}
                onClick={() => props.onSelectDependency(dep.id)}
                onKeyDown={event => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    props.onSelectDependency(dep.id);
                  }
                }}
                className="group/link cursor-pointer outline-none"
              >
                <title>
                  {externalName ? `${externalName} — ` : ""}
                  {dep.type} · {dep.lagDays} day lag. Click to inspect
                  {props.editable ? " or remove" : ""}.
                </title>
                <path
                  d={path}
                  stroke="transparent"
                  strokeWidth="12"
                  fill="none"
                  style={{ pointerEvents: "stroke" }}
                />
                {/* A paper-colored line under the link keeps it readable where it crosses bars and grid lines. */}
                <path
                  d={path}
                  stroke="var(--ks-paper)"
                  strokeWidth="4"
                  strokeOpacity="0.85"
                  fill="none"
                />
                <path
                  d={path}
                  stroke={stroke}
                  strokeOpacity={picked || driving ? 1 : 0.6}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  strokeWidth={picked ? 2.25 : driving ? 1.75 : 1.25}
                  strokeDasharray={externalName ? "3 3" : undefined}
                  fill="none"
                  markerEnd={`url(#${markerId})`}
                  className="group-hover/link:[stroke-opacity:1] group-hover/link:[stroke-width:2.25] group-hover/link:[stroke:var(--ks-accent)] group-focus-visible/link:[stroke-opacity:1] group-focus-visible/link:[stroke-width:2.25] group-focus-visible/link:[stroke:var(--ks-accent)]"
                />
                {startX !== undefined && startY !== undefined && (
                  <circle
                    cx={startX}
                    cy={startY}
                    r={picked ? 3 : 2.25}
                    fill="var(--ks-paper)"
                    stroke={stroke}
                    strokeWidth="1.25"
                    className="group-hover/link:[stroke:var(--ks-accent)]"
                  />
                )}
                {/* Finish to start with no lag is the normal case and needs no tag. */}
                {(picked ||
                  externalName ||
                  (props.zoom === "day" &&
                    (dep.type !== "FS" || !!dep.lagDays))) && (
                  <text
                    x={labelX}
                    y={labelY}
                    fontSize="12"
                    fontWeight="600"
                    fill={picked ? "var(--ks-accent-ink)" : "var(--ks-ink-2)"}
                    stroke="var(--ks-paper)"
                    strokeWidth="3"
                    paintOrder="stroke"
                  >
                    {externalName ? "EXT " : ""}
                    {dep.type}
                    {dep.lagDays
                      ? ` ${dep.lagDays > 0 ? "+" : ""}${dep.lagDays}d`
                      : ""}
                  </text>
                )}
              </g>
            );
          }
        )}
        {preview?.mode === "link" &&
          (() => {
            const source = rowById.get(preview.taskId);
            const bar = source ? geometry(source.task) : null;
            if (!source || !bar) return null;
            return (
              <path
                d={`M ${bar.finishX} ${source.index * ROW_HEIGHT + ROW_HEIGHT / 2} H ${bar.finishX + 12} V ${preview.y} H ${preview.x}`}
                stroke="var(--ks-accent)"
                strokeWidth="2"
                strokeDasharray="4 3"
                fill="none"
                markerEnd={`url(#${markerId})`}
              />
            );
          })()}
      </svg>
      {rows.slice(startIndex, endIndex).map(({ task, summary }, offset) => {
        const index = startIndex + offset;
        const top = index * ROW_HEIGHT;
        const bar = geometry(task);
        const baseline = props.showBaseline
          ? baselineById.get(task.id)
          : undefined;
        const ghost =
          baseline?.startDate && baseline.finishDate
            ? barGeometry(
                baseline.startDate,
                baseline.finishDate,
                first,
                dayWidth,
                task.kind === "milestone"
              )
            : null;
        const highlight = props.critical && task.isCritical;
        const canDrag = props.editable && !props.busy && !!bar;
        const editable = canDrag && !summary;
        const activePreview =
          preview?.taskId === task.id && preview.mode !== "link";
        const start = activePreview ? preview.start : task.startDate;
        const finish = activePreview ? preview.finish : task.finishDate;
        const pct = Math.max(
          0,
          Math.min(
            100,
            activePreview && preview.mode === "progress"
              ? (preview.percentComplete ?? task.percentComplete)
              : task.percentComplete
          )
        );
        const late = task.scheduleHealth === "delayed" && pct < 100;
        const tone = late
          ? "var(--ks-red-fill)"
          : task.kind === "sequence"
            ? "var(--ks-accent)"
            : "var(--ks-gantt-fill)";
        const picked = props.selectedId === task.id;
        return (
          <div
            key={task.id}
            className={cn(
              "absolute inset-x-0",
              picked && "bg-[var(--ks-accent-soft)]/60"
            )}
            style={{ top, height: ROW_HEIGHT }}
          >
            {ghost && (
              <div
                className="pointer-events-none absolute rounded-[3px] border border-dashed border-[var(--ks-muted)] bg-[var(--ks-muted)]/20"
                style={{
                  left: ghost.x,
                  width: ghost.width,
                  top: ROW_HEIGHT - 8,
                  height: 5,
                }}
                data-hint={`Baseline: ${fmtDate(baseline?.startDate)} — ${fmtDate(baseline?.finishDate)}`}
              />
            )}
            {!bar ? (
              <button
                type="button"
                className="absolute left-4 top-2 text-xs italic text-muted-foreground"
                onClick={() => props.onOpen(task.id)}
              >
                Unscheduled — open task
              </button>
            ) : (
              <div
                data-gantt-task={task.id}
                data-summary={summary ? "true" : undefined}
                className={cn(
                  "group absolute z-20 select-none rounded-[5px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ks-accent)]",
                  canDrag && "cursor-grab active:cursor-grabbing",
                  !canDrag && "cursor-pointer",
                  preview?.targetId === task.id &&
                    "outline-2 outline-offset-4 outline-[var(--ks-accent)]"
                )}
                role="button"
                tabIndex={0}
                aria-label={`${task.wbs ?? ""} ${task.name}, ${start} to ${finish}, ${Math.round(pct)}% complete${task.isCritical ? ", critical" : ""}`}
                style={{
                  left: bar.x,
                  width: bar.width,
                  top: ROW_HEIGHT / 2 - 10,
                  height: 20,
                  touchAction: canDrag ? "none" : "auto",
                  // Critical: a red ring. Open in the task panel: an accent ring. Both sit off the bar on a paper gap.
                  boxShadow:
                    summary || task.kind === "milestone"
                      ? undefined
                      : highlight
                        ? "0 0 0 1.5px var(--ks-paper), 0 0 0 3.5px var(--ks-red-fill)"
                        : picked
                          ? "0 0 0 1.5px var(--ks-paper), 0 0 0 3.5px var(--ks-accent)"
                          : undefined,
                }}
                data-hint={`${task.name}\n${fmtDate(start)} — ${fmtDate(finish)} · ${Math.round(pct)}%\n${summary ? (props.editable ? "Summary: drag to shift every task under it by work days." : "Summary: dates roll up from detail tasks.") : task.schedulingMode === "manual" ? "Manual: drag shifts start and finish." : "Automatic: drag sets Start No Earlier Than; dependencies still apply."}${task.constraintViolated ? "\nSchedule constraint violated." : ""}`}
                onClick={() => props.onOpen(task.id)}
                onKeyDown={event => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    props.onOpen(task.id);
                  }
                }}
                onPointerDown={event =>
                  canDrag && props.onBegin(event, task, "move")
                }
                onPointerMove={props.onMove}
                onPointerUp={props.onEnd}
                onPointerCancel={props.onCancel}
              >
                {summary ? (
                  <svg
                    width={bar.width}
                    height="20"
                    className="pointer-events-none overflow-visible"
                  >
                    {/* A bracket: a 6px rail with a foot at each end. The accent run along it is progress. */}
                    <path
                      d={`M0 3 H${bar.width} V13 L${Math.max(0, bar.width - 7)} 9 H7 L0 13 Z`}
                      fill="var(--ks-ink-2)"
                    />
                    <rect
                      x="0"
                      y="3"
                      width={(bar.width * pct) / 100}
                      height="3"
                      fill="var(--ks-accent)"
                    />
                  </svg>
                ) : task.kind === "milestone" ? (
                  <div
                    className="pointer-events-none absolute left-[1px] top-[4px] size-[12px] rotate-45 rounded-[2px] border-2"
                    style={{
                      borderColor:
                        highlight || late
                          ? "var(--ks-red-fill)"
                          : "var(--ks-ink-2)",
                      backgroundColor:
                        pct === 100
                          ? "var(--ks-ink-2)"
                          : late
                            ? "var(--ks-red-soft)"
                            : "var(--ks-paper)",
                      boxShadow: picked
                        ? "0 0 0 2px var(--ks-paper), 0 0 0 4px var(--ks-accent)"
                        : undefined,
                    }}
                  />
                ) : (
                  <div
                    className="pointer-events-none absolute inset-0 overflow-hidden rounded-[5px] shadow-[0_1px_2px_rgba(16,24,40,0.16)]"
                    style={{
                      // Remaining work is a tint of the bar's color; done work is the solid color.
                      backgroundColor: `color-mix(in srgb, ${tone} 24%, var(--ks-paper))`,
                      boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${tone} 60%, transparent)`,
                    }}
                  >
                    <div
                      className="absolute inset-y-0 left-0"
                      style={{ width: `${pct}%`, backgroundColor: tone }}
                    />
                    {pct > 0 && pct < 100 && (
                      <div
                        className="absolute inset-y-0 w-px bg-[var(--ks-paper)]/70"
                        style={{ left: `${pct}%` }}
                      />
                    )}
                    {bar.width > 46 && (
                      <span
                        className="num absolute top-1/2 -translate-y-1/2 text-xs font-semibold leading-none"
                        style={
                          pct >= 50
                            ? { left: 6, color: "#fff" }
                            : { right: 6, color: "var(--ks-ink)" }
                        }
                      >
                        {Math.round(pct)}%
                      </span>
                    )}
                  </div>
                )}
                {/* The name rides beside its bar, so the chart reads without looking back at the grid. Tons show only when the task has any. */}
                {(props.labels ||
                  (task.kind === "sequence" &&
                    !summary &&
                    (task.plannedTons > 0 || task.erectedTons > 0))) && (
                  <span
                    className={cn(
                      "pointer-events-none absolute left-full top-1/2 ml-4 max-w-[340px] -translate-y-1/2 truncate whitespace-nowrap text-xs leading-none",
                      summary
                        ? "font-semibold text-[var(--ks-ink)]"
                        : "text-[var(--ks-ink-2)]"
                    )}
                  >
                    {props.labels && task.name}
                    {task.kind === "sequence" &&
                      !summary &&
                      (task.plannedTons > 0 || task.erectedTons > 0) && (
                        <span className="num ml-2 text-xs text-muted-foreground">
                          {fmtTons(task.erectedTons)} /{" "}
                          {fmtTons(task.plannedTons)}
                        </span>
                      )}
                  </span>
                )}
                {props.progressable &&
                  !props.busy &&
                  !summary &&
                  task.kind !== "milestone" && (
                    <span
                      role="button"
                      tabIndex={0}
                      aria-label={`Set percent complete for ${task.name}. Drag to change, or Enter to open task progress.`}
                      data-hint={`Drag progress: ${Math.round(pct)}%`}
                      className="absolute z-30 flex h-11 w-11 -translate-x-1/2 items-end justify-center pb-1 opacity-70 hover:opacity-100 focus:opacity-100 focus-visible:outline-2 focus-visible:outline-[var(--ks-accent)]"
                      style={{ left: `${pct}%`, top: -10, touchAction: "none" }}
                      onClick={event => event.stopPropagation()}
                      onKeyDown={event => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.stopPropagation();
                          event.preventDefault();
                          props.onOpen(task.id);
                        }
                      }}
                      onPointerDown={event => {
                        event.stopPropagation();
                        props.onBegin(event, task, "progress");
                      }}
                    >
                      <span className="h-2 w-3 border border-[var(--ks-paper)] bg-[var(--ks-ink)] [clip-path:polygon(0_0,100%_0,50%_100%)]" />
                    </span>
                  )}
                {editable && (
                  <>
                    {task.kind !== "milestone" && (
                      <span
                        role="button"
                        tabIndex={0}
                        aria-label={`Resize ${task.name}; use task drawer for keyboard date edits`}
                        data-hint="Drag to resize duration"
                        className="absolute inset-y-0 right-0 w-[7px] cursor-ew-resize border-x border-[var(--ks-graphite)]/40 bg-[var(--ks-graphite)]/20 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"
                        onClick={event => event.stopPropagation()}
                        onKeyDown={event => {
                          if (event.key === "Enter") {
                            event.stopPropagation();
                            props.onOpen(task.id);
                          }
                        }}
                        onPointerDown={event => {
                          event.stopPropagation();
                          props.onBegin(event, task, "resize");
                        }}
                      />
                    )}
                    <span
                      role="button"
                      tabIndex={0}
                      aria-label={`Link ${task.name} to a successor; use task drawer for keyboard dependency edits`}
                      data-hint="Drag onto another detail bar to create Finish → Start"
                      className="absolute -right-3 top-1.5 size-[8px] cursor-crosshair rounded-full border border-[var(--ks-accent)] bg-[var(--ks-paper)] opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"
                      onClick={event => event.stopPropagation()}
                      onKeyDown={event => {
                        if (event.key === "Enter") {
                          event.stopPropagation();
                          props.onOpen(task.id);
                        }
                      }}
                      onPointerDown={event => {
                        event.stopPropagation();
                        props.onBegin(event, task, "link");
                      }}
                    />
                  </>
                )}
              </div>
            )}
            {activePreview && (
              <div
                className="num pointer-events-none absolute z-30 whitespace-nowrap border border-[var(--ks-graphite)] bg-[var(--ks-paper)] px-2 py-0.5 text-xs"
                style={{ left: Math.max(0, bar?.x ?? 0), top: -15 }}
              >
                {preview.mode === "progress" ? (
                  <>{preview.percentComplete}% complete</>
                ) : preview.shift ? (
                  <>
                    Shift {preview.shift.workDays > 0 ? "+" : ""}
                    {preview.shift.workDays} work days ·{" "}
                    {fmtDate(preview.start)} → {fmtDate(preview.finish)}
                  </>
                ) : (
                  <>
                    {fmtDate(preview.start)} → {fmtDate(preview.finish)} ·{" "}
                    {preview.duration} work days
                  </>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
