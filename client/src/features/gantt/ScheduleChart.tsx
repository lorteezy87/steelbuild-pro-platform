import type { Rollup } from "@/features/tasks/AssignPopover";
import type { TaskRow } from "@/features/gantt/model";
import { TaskDrawer } from "@/features/tasks/TaskDrawer";
import { AssignCell } from "@/features/tasks/AssignPopover";
import { topSelected, type GridColumn } from "@/features/gantt/editing";
import { BulkBar } from "@/features/gantt/CommandBar";
import { useGridEditor } from "@/features/gantt/useGridEditor";
import { type RowAction } from "@/features/gantt/RowControls";
import { useTaskOps } from "@/features/tasks/useTaskOps";
import { useWbsDrag } from "@/features/tasks/useWbsDrag";
import { Timeline, TimelineRuler } from "@/features/gantt/Timeline";
import { WbsGrid, WbsHeader } from "@/features/gantt/WbsGrid";
import { ReadinessChips } from "@/features/gantt/Readiness";
import { PredCell, useUndoStack } from "@/features/gantt/ScheduleTools";
import {
  DIVIDER_WIDTH,
  HEADER_HEIGHT,
  ROW_HEIGHT,
  type GanttTask,
  type Zoom,
} from "@/features/gantt/model";
import { useJobInvalidate } from "../../pages/job/JobContext";
import { useBarGestures } from "@/features/gantt/useBarGestures";
import { useScheduleQuery } from "./useScheduleQuery";

export function ScheduleChart({
  activeBaseline,
  allTasks,
  bodyRef,
  bulkPercent,
  busy,
  closeDrawer,
  collapsed,
  columns,
  contentWidth,
  critical,
  docked,
  editable,
  editor,
  endIndex,
  gestures,
  gridBodyRef,
  gridHeaderRef,
  history,
  invalidate,
  openTask,
  ops,
  paneWidth,
  progressable,
  projectId,
  query,
  resizeRef,
  rollups,
  rowAction,
  rowAvailable,
  rowDrag,
  rows,
  rulerProps,
  scrollRef,
  selected,
  selectedDependency,
  selectRow,
  setBulkDelete,
  setBulkDialog,
  setDialogIds,
  setPaneWidth,
  setReadinessOpen,
  setSelected,
  setSelectedDependency,
  setViewport,
  showBaseline,
  showDependencies,
  showLabels,
  startIndex,
  taskId,
  toggleRow,
  viewport,
}: {
  activeBaseline: boolean;
  allTasks: GanttTask[] | undefined;
  bodyRef: React.RefObject<HTMLDivElement | null>;
  bulkPercent: (value: number) => Promise<void>;
  busy: boolean;
  closeDrawer: () => void;
  collapsed: Set<number>;
  columns: GridColumn[];
  contentWidth: number;
  critical: boolean;
  docked: boolean;
  editable: boolean;
  editor: ReturnType<typeof useGridEditor>;
  endIndex: ReturnType<typeof Math.min>;
  gestures: ReturnType<typeof useBarGestures>;
  gridBodyRef: React.RefObject<HTMLDivElement | null>;
  gridHeaderRef: React.RefObject<HTMLDivElement | null>;
  history: ReturnType<typeof useUndoStack>;
  invalidate: ReturnType<typeof useJobInvalidate>;
  openTask: (id: number) => void;
  ops: ReturnType<typeof useTaskOps>;
  paneWidth: number;
  progressable: boolean;
  projectId: number;
  query: ReturnType<typeof useScheduleQuery>;
  resizeRef: React.RefObject<{ x: number; width: number } | null>;
  rollups: Map<number, Rollup>;
  rowAction: (action: RowAction, task: GanttTask) => void;
  rowAvailable: (action: RowAction, task: GanttTask) => boolean;
  rowDrag: ReturnType<typeof useWbsDrag>;
  rows: TaskRow[];
  rulerProps: {
    first: string;
    days: number;
    dayWidth: number;
    zoom: Zoom;
    visibleDayStart: number;
    visibleDayEnd: number;
    today: string;
  };
  scrollRef: React.RefObject<HTMLDivElement | null>;
  selected: Set<number>;
  selectedDependency: number | null;
  selectRow: (id: number, rangeSelection: boolean) => void;
  setBulkDelete: import("react").Dispatch<
    import("react").SetStateAction<GanttTask[] | null>
  >;
  setBulkDialog: import("react").Dispatch<
    import("react").SetStateAction<"move" | "shift" | null>
  >;
  setDialogIds: import("react").Dispatch<
    import("react").SetStateAction<number[]>
  >;
  setPaneWidth: (
    next: number | ((width: number) => number),
    remember?: boolean
  ) => void;
  setReadinessOpen: import("react").Dispatch<
    import("react").SetStateAction<{
      taskId: number | null;
    } | null>
  >;
  setSelected: import("react").Dispatch<
    import("react").SetStateAction<Set<number>>
  >;
  setSelectedDependency: import("react").Dispatch<
    import("react").SetStateAction<number | null>
  >;
  setViewport: React.Dispatch<
    React.SetStateAction<{
      top: number;
      left: number;
      width: number;
      height: number;
    }>
  >;
  showBaseline: boolean;
  showDependencies: boolean;
  showLabels: boolean;
  startIndex: ReturnType<typeof Math.max>;
  taskId: number | null;
  toggleRow: (id: number) => void;
  viewport: { top: number; left: number; width: number; height: number };
}) {
  return (
    <div
      data-fs-grow
      className="relative flex h-[calc(100vh-372px)] min-h-[340px]"
    >
      <div
        ref={scrollRef}
        className="relative isolate h-full min-w-0 flex-1 overflow-auto border border-[var(--ks-rule)] bg-[var(--ks-paper)]"
        onScroll={event => {
          const node = event.currentTarget;
          setViewport(v => ({
            ...v,
            top: node.scrollTop,
            left: node.scrollLeft,
          }));
        }}
      >
        <div style={{ width: contentWidth }}>
          <div
            className="sticky top-0 z-40 flex"
            style={{ width: contentWidth, height: HEADER_HEIGHT }}
          >
            <WbsHeader
              paneWidth={paneWidth}
              headerRef={gridHeaderRef}
              gridRef={gridBodyRef}
              columns={columns}
            />
            <div
              className="sticky z-40 shrink-0 bg-[var(--ks-graphite-3)]"
              style={{ left: paneWidth, width: DIVIDER_WIDTH }}
            />
            <TimelineRuler
              {...rulerProps}
              stickyLeft={paneWidth + DIVIDER_WIDTH}
            />
          </div>
          <div className="flex items-start" style={{ width: contentWidth }}>
            <WbsGrid
              editable={editable}
              progressable={progressable}
              busy={busy}
              editor={editor}
              columns={columns}
              selected={selected}
              onSelect={selectRow}
              onAction={rowAction}
              available={rowAvailable}
              drag={rowDrag}
              preds={task =>
                query.data ? (
                  <PredCell
                    task={task}
                    data={query.data}
                    editable={editable && !busy}
                    onSaved={async entry => {
                      history.push(entry);
                      await invalidate(projectId);
                    }}
                  />
                ) : null
              }
              ready={task => (
                <ReadinessChips
                  state={query.data?.readiness.byTask[task.id]}
                  onOpen={() => setReadinessOpen({ taskId: task.id })}
                />
              )}
              blocked={task => !!query.data?.readiness.byTask[task.id]?.blocked}
              crew={task => (
                <AssignCell
                  ops={ops}
                  taskId={task.id}
                  title={`${task.wbs ?? ""} ${task.name}`}
                  rollup={rollups.get(task.id)}
                  editable={editable}
                  emptyLabel="Assign"
                />
              )}
              rows={rows}
              startIndex={startIndex}
              endIndex={endIndex}
              paneWidth={paneWidth}
              selectedId={taskId}
              collapsed={collapsed}
              headerRef={gridHeaderRef}
              gridRef={gridBodyRef}
              onToggle={toggleRow}
              onOpen={openTask}
            />
            <div
              role="separator"
              tabIndex={0}
              aria-label="Resize WBS pane"
              aria-orientation="vertical"
              aria-valuemin={300}
              aria-valuemax={Math.max(300, viewport.width - 180)}
              aria-valuenow={paneWidth}
              className="sticky z-30 shrink-0 cursor-col-resize bg-[var(--ks-rule)] hover:bg-[var(--ks-accent)] focus:bg-[var(--ks-accent)]"
              style={{
                left: paneWidth,
                width: DIVIDER_WIDTH,
                height: rows.length * ROW_HEIGHT + 17,
                touchAction: "none",
              }}
              onPointerDown={event => {
                resizeRef.current = { x: event.clientX, width: paneWidth };
                event.currentTarget.setPointerCapture(event.pointerId);
                event.preventDefault();
              }}
              onPointerMove={event => {
                if (resizeRef.current)
                  setPaneWidth(
                    Math.max(
                      300,
                      Math.min(
                        Math.max(300, viewport.width - 180),
                        resizeRef.current.width +
                          event.clientX -
                          resizeRef.current.x
                      )
                    )
                  );
              }}
              onPointerUp={event => {
                if (resizeRef.current) setPaneWidth(width => width, true);
                resizeRef.current = null;
                if (event.currentTarget.hasPointerCapture(event.pointerId))
                  event.currentTarget.releasePointerCapture(event.pointerId);
              }}
              onPointerCancel={() => {
                resizeRef.current = null;
              }}
              onKeyDown={event => {
                if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                  event.preventDefault();
                  setPaneWidth(w =>
                    Math.max(
                      300,
                      Math.min(
                        Math.max(300, viewport.width - 180),
                        w + (event.key === "ArrowRight" ? 24 : -24)
                      )
                    )
                  );
                }
              }}
            />
            <Timeline
              {...rulerProps}
              rows={rows}
              labels={showLabels}
              dependencies={showDependencies ? query.data!.dependencies : []}
              external={query.data!.external}
              baseline={query.data!.baseline}
              startIndex={startIndex}
              endIndex={endIndex}
              selectedId={taskId}
              selectedDependency={selectedDependency}
              critical={critical}
              showBaseline={showBaseline && activeBaseline}
              editable={editable}
              progressable={progressable}
              busy={busy || !!editor.state.draft}
              preview={gestures.preview}
              bodyRef={bodyRef}
              onOpen={openTask}
              onSelectDependency={setSelectedDependency}
              onBegin={gestures.begin}
              onMove={gestures.drag}
              onEnd={gestures.end}
              onCancel={gestures.cancel}
            />
          </div>
        </div>
      </div>
      {docked && (
        <TaskDrawer
          docked
          projectId={projectId}
          taskId={taskId}
          onClose={closeDrawer}
          onChanged={() => void invalidate(projectId)}
        />
      )}
      {!!selected.size && (
        <BulkBar
          count={selected.size}
          editable={editable}
          progressable={progressable}
          disabled={busy || !!editor.state.draft}
          onShift={() => {
            setDialogIds([...selected]);
            setBulkDialog("shift");
          }}
          onMove={() => {
            setDialogIds([...selected]);
            setBulkDialog("move");
          }}
          onPercent={value => void bulkPercent(value)}
          onDelete={() => setBulkDelete(topSelected(allTasks ?? [], selected))}
          onClear={() => setSelected(new Set())}
        />
      )}
    </div>
  );
}
