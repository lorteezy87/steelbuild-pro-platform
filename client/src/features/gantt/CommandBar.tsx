import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { fmtDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  CalendarClock,
  CornerDownRight,
  Percent,
  Trash2,
  X,
} from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import {
  SCHEDULE_FILTERS,
  type ScheduleFilter,
  type ScheduleStats,
} from "./editing";

/** Buttons in the bar are compact with a mouse and full tap height on a touch screen. */
export const TOOL_HEIGHT = "h-8 [@media(pointer:coarse)]:h-11";

/** One labeled cluster of the command bar: Add, Edit, View, Show, Data. */
export function BarGroup({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        "flex flex-wrap items-center gap-1 border-[var(--ks-rule)] pr-3 [&:not(:last-child)]:border-r",
        className
      )}
    >
      <span className="label-caps mr-1 hidden text-[11px] xl:inline">
        {label}
      </span>
      {children}
    </div>
  );
}

/** Square icon button. The label is its accessible name and its hover title. */
export function IconTool({
  label,
  shortcut,
  pressed,
  danger,
  className,
  children,
  ...props
}: {
  label: string;
  shortcut?: string;
  pressed?: boolean;
  danger?: boolean;
} & Omit<ComponentProps<typeof Button>, "aria-label" | "title">) {
  return (
    <Button
      type="button"
      size="sm"
      variant={pressed ? "secondary" : "outline"}
      aria-label={label}
      aria-pressed={pressed}
      title={shortcut ? `${label} (${shortcut})` : label}
      className={cn(
        TOOL_HEIGHT,
        "w-8 px-0 [@media(pointer:coarse)]:w-11",
        danger &&
          "text-[var(--ks-red-strong)] hover:border-[var(--ks-red-strong)] hover:bg-[var(--ks-red-soft)]",
        className
      )}
      {...props}
    >
      {children}
    </Button>
  );
}

/** On/off chip for what the timeline shows. */
export function ToggleTool({
  pressed,
  className,
  children,
  ...props
}: { pressed: boolean } & ComponentProps<typeof Button>) {
  return (
    <Button
      type="button"
      size="sm"
      variant={pressed ? "secondary" : "outline"}
      aria-pressed={pressed}
      className={cn(
        TOOL_HEIGHT,
        "gap-1.5 px-2",
        pressed &&
          "border border-[var(--ks-accent)] bg-[var(--ks-accent-soft)] text-[var(--ks-accent-ink)] hover:bg-[var(--ks-accent-soft)]",
        className
      )}
      {...props}
    >
      {children}
    </Button>
  );
}

function Stat({
  label,
  value,
  tone,
  active,
  onClick,
  title,
}: {
  label: string;
  value: ReactNode;
  tone?: "red";
  active?: boolean;
  onClick?: () => void;
  title?: string;
}) {
  const body = (
    <>
      <span className="label-caps block text-[11px]">{label}</span>
      <span
        className={cn(
          "num block text-[15px] font-semibold leading-tight text-[var(--ks-ink)]",
          tone === "red" && "text-[var(--ks-red-strong)]"
        )}
      >
        {value}
      </span>
    </>
  );
  const cell =
    "min-w-[84px] border-r border-[var(--ks-rule)] px-3 py-1.5 text-left last:border-r-0";
  return onClick ? (
    <button
      type="button"
      title={title}
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        cell,
        "hover:bg-[var(--ks-surface)] focus-visible:outline-2 focus-visible:outline-[var(--ks-accent)]",
        active && "bg-[var(--ks-accent-soft)]"
      )}
    >
      {body}
    </button>
  ) : (
    <div className={cell} title={title}>
      {body}
    </div>
  );
}

/** The numbers above the schedule. Late, Blocked and Critical filter the grid when clicked. */
export function StatStrip({
  stats,
  shown,
  filter,
  onFilter,
  disabled,
}: {
  stats: ScheduleStats;
  /** Rows on screen after search and filter. */
  shown: number;
  filter: ScheduleFilter;
  onFilter: (filter: ScheduleFilter) => void;
  disabled?: boolean;
}) {
  const toggle = (key: ScheduleFilter) =>
    disabled ? undefined : () => onFilter(filter === key ? "all" : key);
  return (
    <div
      aria-label="Schedule summary"
      className="mb-2 flex flex-wrap items-stretch overflow-hidden rounded-md border border-[var(--ks-rule)] bg-[var(--ks-paper)]"
    >
      <Stat
        label="Tasks"
        value={stats.tasks}
        title={`${shown} rows shown, summaries included`}
      />
      <Stat
        label="Complete"
        value={`${stats.complete}%`}
        title="Weighted by work days"
      />
      <Stat
        label="Late"
        value={stats.late}
        tone={stats.late ? "red" : undefined}
        active={filter === "late"}
        onClick={toggle("late")}
        title="Unfinished and behind. Click to show only these."
      />
      <Stat
        label="Blocked"
        value={stats.blocked}
        tone={stats.blocked ? "red" : undefined}
        active={filter === "blocked"}
        onClick={toggle("blocked")}
        title="Held by an open readiness item. Click to show only these."
      />
      <Stat
        label="Critical"
        value={stats.critical}
        active={filter === "critical"}
        onClick={toggle("critical")}
        title="Unfinished tasks on the critical path. Click to show only these."
      />
      <Stat
        label="Finish"
        value={stats.finish ? fmtDate(stats.finish) : "TBD"}
        title="Latest finish date in the schedule"
      />
    </div>
  );
}

/** Quick filters beside the search box. */
export function FilterChips({
  filter,
  onFilter,
  disabled,
}: {
  filter: ScheduleFilter;
  onFilter: (filter: ScheduleFilter) => void;
  disabled?: boolean;
}) {
  return (
    <div
      role="group"
      aria-label="Filter schedule"
      className="flex flex-wrap items-center gap-1"
    >
      {SCHEDULE_FILTERS.map(item => (
        <button
          key={item.key}
          type="button"
          disabled={disabled}
          aria-pressed={filter === item.key}
          onClick={() => onFilter(item.key)}
          className={cn(
            "h-7 rounded-full border border-[var(--ks-rule)] bg-[var(--ks-paper)] px-2.5 text-[12px] font-medium text-[var(--ks-ink-2)] hover:border-[var(--ks-muted)] disabled:opacity-50 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:px-3.5",
            filter === item.key &&
              "border-[var(--ks-accent)] bg-[var(--ks-accent-soft)] text-[var(--ks-accent-ink)]"
          )}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

const PERCENTS = [0, 25, 50, 75, 100];

/** Floats at the bottom of the window while rows are checked, so it is in reach wherever the grid is scrolled. */
export function BulkBar({
  count,
  editable,
  progressable,
  disabled,
  onShift,
  onMove,
  onPercent,
  onDelete,
  onClear,
}: {
  count: number;
  editable: boolean;
  progressable: boolean;
  disabled: boolean;
  onShift: () => void;
  onMove: () => void;
  onPercent: (value: number) => void;
  onDelete: () => void;
  onClear: () => void;
}) {
  const item =
    "inline-flex h-8 items-center gap-1.5 rounded px-2 text-[12.5px] font-medium text-white hover:bg-white/10 disabled:opacity-50 [@media(pointer:coarse)]:h-11";
  return (
    <div
      role="toolbar"
      aria-label={`Actions for ${count} selected rows`}
      className="fixed bottom-5 left-1/2 z-50 flex max-w-[calc(100vw-16px)] -translate-x-1/2 flex-wrap items-center gap-1 rounded-lg bg-[var(--ks-graphite)] px-3 py-1.5 text-white shadow-[0_8px_24px_rgba(16,24,40,0.28)]"
    >
      <span className="num mr-1 text-[12.5px] font-medium">
        {count} selected
      </span>
      {editable && (
        <>
          <span className="h-4 w-px bg-white/20" aria-hidden />
          <button
            type="button"
            className={item}
            disabled={disabled}
            onClick={onShift}
          >
            <CalendarClock className="size-3.5" /> Shift dates
          </button>
          <button
            type="button"
            className={item}
            disabled={disabled}
            onClick={onMove}
          >
            <CornerDownRight className="size-3.5" /> Move to
          </button>
        </>
      )}
      {progressable && (
        <Popover>
          <PopoverTrigger asChild>
            <button type="button" className={item} disabled={disabled}>
              <Percent className="size-3.5" /> Set percent
            </button>
          </PopoverTrigger>
          <PopoverContent side="top" className="w-auto p-2">
            <p className="mb-1.5 text-[12px] text-muted-foreground">
              Percent complete for the selected tasks. Summaries roll up.
            </p>
            <div className="flex gap-1">
              {PERCENTS.map(value => (
                <Button
                  key={value}
                  size="sm"
                  variant="outline"
                  className={cn(TOOL_HEIGHT, "num px-2.5")}
                  onClick={() => onPercent(value)}
                >
                  {value}%
                </Button>
              ))}
            </div>
          </PopoverContent>
        </Popover>
      )}
      {editable && (
        <>
          <span className="h-4 w-px bg-white/20" aria-hidden />
          <button
            type="button"
            className={cn(item, "text-[var(--ks-sidebar-red)]")}
            disabled={disabled}
            onClick={onDelete}
          >
            <Trash2 className="size-3.5" /> Delete
          </button>
        </>
      )}
      <button
        type="button"
        className={cn(item, "text-[var(--ks-sidebar-muted)]")}
        onClick={onClear}
      >
        <X className="size-3.5" /> Clear
      </button>
    </div>
  );
}
