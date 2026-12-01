/** Bar key and drag hints under the Gantt chart. */
export function ScheduleLegend({
  busy,
  editable,
  externalCount,
  constraintViolated,
}: {
  busy: boolean;
  editable: boolean;
  externalCount: number;
  constraintViolated: boolean;
}) {
  return (
    <>
      <div
        className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[10.5px] text-muted-foreground"
        aria-label="Schedule legend"
      >
        <span className="flex items-center gap-1.5">
          <span className="h-[5px] w-5 bg-[var(--ks-ink-2)] [clip-path:polygon(0_0,100%_0,100%_100%,80%_55%,20%_55%,0_100%)]" />{" "}
          Summary
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-5 rounded-[3px] bg-[var(--ks-accent)]" />{" "}
          Erection sequence
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-5 rounded-[3px] bg-[var(--ks-gantt-fill)]" />{" "}
          Task
        </span>
        <span className="flex items-center gap-1.5">
          <span className="size-2 rotate-45 rounded-[1px] border-2 border-[var(--ks-ink-2)]" />{" "}
          Milestone
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-5 rounded-[3px] border-2 border-[var(--ks-red-fill)]" />{" "}
          Critical
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-5 rounded-[3px] bg-[var(--ks-red-fill)]" />{" "}
          Delayed
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-1.5 w-5 border border-dashed border-[var(--ks-muted)]" />{" "}
          Baseline
        </span>
        {!!externalCount && (
          <span className="num">{externalCount} cross-job links (EXT)</span>
        )}
        <span className="ml-auto">
          {busy
            ? "Recalculating schedule…"
            : editable
              ? "Drag bar: move · drag summary/sequence bar: shift its tasks · right edge: resize · end circle: FS link · grip ⠿: reorder rows · Esc: cancel"
              : "Read-only schedule"}
        </span>
      </div>
      <div className="mt-1 text-[10.5px] text-muted-foreground">
        Work-calendar duration. Automatic drags set Start No Earlier Than;
        manual drags shift dates. Dragging a summary shifts its unstarted detail
        tasks by whole work days; started tasks keep actual dates.
        {constraintViolated && (
          <span className="ml-2 text-[var(--ks-red-strong)]">
            A task constraint is violated. Open the flagged task to inspect it.
          </span>
        )}
      </div>
    </>
  );
}
