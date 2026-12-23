import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { fmtDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  CalendarClock,
  ChevronDown,
  CornerDownRight,
  Percent,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import { useState, type ComponentProps, type ReactNode } from "react";
import {
  SCHEDULE_FILTERS,
  type ScheduleFilter,
  type ScheduleStats,
} from "./editing";

/** Buttons in the bar are compact with a mouse and full tap height on a touch screen. */
export const TOOL_HEIGHT = "h-8 [@media(pointer:coarse)]:h-11";

/**
 * The schedule's tool bar. On a desk it is always open. On a phone its thirty-odd buttons would fill
 * the first screen and push the schedule out of sight, so it sits behind one "Schedule tools" button.
 */
export function ToolbarShell({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mb-2">
      <Button
        type="button"
        variant="outline"
        aria-expanded={open}
        aria-controls="schedule-tools"
        onClick={() => setOpen(value => !value)}
        className="h-11 w-full justify-between md:hidden"
      >
        <span className="inline-flex items-center gap-2">
          <SlidersHorizontal className="size-4" aria-hidden />
          Schedule tools
        </span>
        <ChevronDown
          aria-hidden
          className={cn("size-4", open && "rotate-180")}
        />
      </Button>
      <div
        id="schedule-tools"
        role="toolbar"
        aria-label="Schedule tools"
        className={cn(
          "flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-[var(--ks-rule)] bg-[var(--ks-surface)] px-2 py-1.5 md:flex",
          open ? "mt-2 flex" : "hidden"
        )}
      >
        {children}
      </div>
    </div>
  );
}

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
      <span className="label-caps mr-1 hidden text-xs xl:inline">{label}</span>
      {children}
    </div>
  );
}

/** Square icon button. The label is its accessible name and its tooltip, on hover and on keyboard focus. */
export function IconTool({
  label,
  shortcut,
  pressed,
  danger,
  blocked,
  className,
  children,
  onClick,
  ...props
}: {
  label: string;
  shortcut?: string;
  pressed?: boolean;
  danger?: boolean;
  /** Why it cannot be used now. The button stays reachable and says so when pressed, instead of going dead. */
  blocked?: string | null;
} & Omit<ComponentProps<typeof Button>, "aria-label" | "title">) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          size="sm"
          variant={pressed ? "secondary" : "outline"}
          aria-label={label}
          aria-pressed={pressed}
          aria-keyshortcuts={shortcut?.replace("Ctrl", "Control")}
          className={cn(
            TOOL_HEIGHT,
            "w-8 px-0 [@media(pointer:coarse)]:w-11",
            danger &&
              "text-[var(--ks-red-strong)] hover:border-[var(--ks-red-strong)] hover:bg-[var(--ks-red-soft)]",
            blocked && "opacity-50",
            className
          )}
          aria-disabled={blocked ? true : undefined}
          onClick={
            blocked
              ? () => toast.message(blocked, { id: "schedule-blocked" })
              : onClick
          }
          {...props}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={4}>
        {label}
        {shortcut && (
          <kbd className="ml-2 rounded border border-white/25 px-1 font-mono text-xs">
            {shortcut}
          </kbd>
        )}
      </TooltipContent>
    </Tooltip>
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
      <span className="label-caps block text-xs">{label}</span>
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
      data-hint={title}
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
    <div className={cell} data-hint={title}>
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
        title="Job % complete, by the job's progress method: the same figure as the portfolio and overview"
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
