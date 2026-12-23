import { EmptyState, ErrorState, Loading } from "@/components/ks/Layout";
import { TaskDrawer } from "@/features/tasks/TaskDrawer";
import { useAssignmentLabel } from "@/features/tasks/AssignPopover";
import { MoveToDialog, ShiftDialog } from "@/features/tasks/BulkDialogs";
import { FullscreenButton } from "@/components/ks/FullscreenButton";
import { COLUMNS, entryWidth, type GridColumn } from "@/features/gantt/editing";
import {
  BarGroup,
  FilterChips,
  StatStrip,
  ToolbarShell,
} from "@/features/gantt/CommandBar";
import {
  KeyboardShortcuts,
  type RowAction,
} from "@/features/gantt/RowControls";
import { Input } from "@/components/ui/input";
import { ConfirmDialog } from "@/components/ks/ConfirmDialog";
import { ScheduleLegend } from "@/features/gantt/ScheduleLegend";
import {
  ColumnPicker,
  ExportMenu,
  ReadinessButton,
} from "@/features/gantt/ScheduleDataTools";
import {
  keepToggle,
  ScheduleViewTools,
} from "@/features/gantt/ScheduleViewTools";
import { useWbsDrag } from "@/features/tasks/useWbsDrag";
import { FIXED_WIDTH } from "@/features/gantt/WbsGrid";
import { ReadinessDialog } from "@/features/gantt/Readiness";
import {
  exportSchedule,
  ImportDialog,
  PackageDialog,
} from "@/features/gantt/ScheduleTools";
import {
  ancestorIds,
  DAY_WIDTH,
  DIVIDER_WIDTH,
  ROW_HEIGHT,
  type Zoom,
} from "@/features/gantt/model";
import { addDays, diffDays, fmtDate } from "@/lib/format";
import { useRefData } from "@/lib/ref";
import { cn } from "@/lib/utils";
import { Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useJob } from "./JobContext";
import { useScheduleQuery } from "../../features/gantt/useScheduleQuery";
import { useScheduleRows } from "../../features/gantt/useScheduleRows";
import { ScheduleChart } from "../../features/gantt/ScheduleChart";
import { type LinkType } from "../../features/gantt/linkType";
import { AddTools, EditTools } from "../../features/gantt/ScheduleBars";
import {
  CellEditBar,
  LinkEditor,
  QuickAddBar,
} from "../../features/gantt/ScheduleEditBars";
import { useScheduleState } from "../../features/gantt/useScheduleState";

export default function Schedule() {
  const { projectId, data: job, can } = useJob();
  const { today } = useRefData();
  const assignmentLabel = useAssignmentLabel();
  const query = useScheduleQuery(projectId);
  const st = useScheduleState({ can, job, projectId, query, today });

  useEffect(() => {
    st.setTaskId(null);
    st.setSelectedDependency(null);
    st.setSelected(new Set());
    st.setSearch("");
    st.setFilter("all");
    st.setRowError(null);
    st.setCollapsed(new Set());
    st.gestures.reset();
    st.pendingFocus.current = null;
  }, [projectId]);

  useEffect(() => {
    if (!st.user.data?.id || st.loadedColumns.current === st.columnKey) return;
    st.loadedColumns.current = st.columnKey;
    try {
      const stored = JSON.parse(localStorage.getItem(st.columnKey) ?? "null");
      if (Array.isArray(stored))
        st.setColumns(
          COLUMNS.filter(c => c.key === "name" || stored.includes(c.key)).map(
            c => c.key
          )
        );
    } catch {
      /* use defaults */
    }
  }, [st.columnKey, st.user.data?.id]);

  function changeColumns(next: GridColumn[]) {
    st.setColumns(next);
    if (st.user.data?.id)
      try {
        localStorage.setItem(st.columnKey, JSON.stringify(next));
      } catch {
        /* storage unavailable */
      }
  }

  useEffect(() => {
    const node = st.scrollRef.current;
    if (!node) return;
    const observer = new ResizeObserver(() => {
      st.setViewport(v => ({
        ...v,
        width: node.clientWidth,
        height: node.clientHeight,
        top: node.scrollTop,
        left: node.scrollLeft,
      }));
      st.setPaneWidth(width =>
        Math.max(
          300,
          Math.min(
            st.paneChosen.current
              ? width
              : entryWidth(st.columnsRef.current, FIXED_WIDTH) + 2,
            Math.max(300, node.clientWidth - 180)
          )
        )
      );
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [query.isLoading, !!query.data, st.rows.length > 0]);

  useEffect(() => {
    if (!st.allTasks) return;
    const id = Number(st.taskParam);
    const key = st.taskParam ? `${projectId}:${st.taskParam}` : null;
    if (st.handledTaskParam.current === key) return;
    st.handledTaskParam.current = key;
    if (st.taskParam && Number.isInteger(id) && id > 0) {
      st.setTaskId(id);
      st.pendingFocus.current = id;
      const ancestors = ancestorIds(st.allTasks, id);
      st.setCollapsed(current => {
        if (!ancestors.some(parent => current.has(parent))) return current;
        const next = new Set(current);
        ancestors.forEach(parent => next.delete(parent));
        return next;
      });
    }
  }, [st.taskParam, st.allTasks, projectId]);

  useEffect(() => {
    const node = st.scrollRef.current;
    if (!node || !st.allTasks) return;
    const focusId = st.pendingFocus.current;
    if (focusId) {
      const index = st.rows.findIndex(r => r.task.id === focusId);
      if (index >= 0) {
        const task = st.rows[index].task;
        node.scrollTop = Math.max(0, index * ROW_HEIGHT - ROW_HEIGHT);
        node.scrollLeft = task.startDate
          ? Math.max(
              0,
              diffDays(st.range.first, task.startDate) * st.dayWidth - 64
            )
          : 0;
        st.pendingFocus.current = null;
        st.initializedProject.current = projectId;
      }
    } else if (st.initializedProject.current !== projectId) {
      const dates = st.allTasks
        .map(t => t.startDate)
        .filter((d): d is string => !!d)
        .sort();
      node.scrollLeft = Math.max(
        0,
        diffDays(st.range.first, dates[0] ?? today) * st.dayWidth - 40
      );
      st.initializedProject.current = projectId;
    }
    st.setViewport(v => ({ ...v, top: node.scrollTop, left: node.scrollLeft }));
  }, [st.rows, st.allTasks, st.range.first, projectId, st.dayWidth, today]);

  useEffect(() => {
    if (st.selectedLink) {
      st.setLinkType(st.selectedLink.type as LinkType);
      st.setLag(st.selectedLink.lagDays);
    }
  }, [st.selectedLink?.id, st.selectedLink?.type, st.selectedLink?.lagDays]);

  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        st.gestures.reset();
        st.setSelectedDependency(null);
        // Native fullscreen normally handles Escape, but not every host/browser
        // delivers its native exit. Respect dialogs/editors, then exit explicitly.
        if (
          st.fs.active &&
          !event.defaultPrevented &&
          !document.querySelector(
            '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [role="menu"][data-state="open"]'
          )
        )
          st.fs.exit();
      }
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [st.fs.active, st.fs.exit]);

  function openTask(id: number) {
    if (st.gestures.clickSuppressed()) return;
    st.setSelectedDependency(null);
    st.setTaskId(id);
  }
  function closeDrawer() {
    st.setTaskId(null);
    if (st.taskParam) {
      const url = new URL(window.location.href);
      url.searchParams.delete("task");
      window.history.replaceState(
        window.history.state,
        "",
        `${url.pathname}${url.search}${url.hash}`
      );
    }
  }
  function toggleRow(id: number) {
    st.setCollapsed(current => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  function changeZoom(value: Zoom) {
    const node = st.scrollRef.current;
    const half = Math.max(0, st.viewport.width - st.paneWidth) / 2;
    const centerDay = ((node?.scrollLeft ?? 0) + half) / st.dayWidth;
    st.setFitWidth(null);
    st.setZoom(value);
    requestAnimationFrame(() => {
      if (node) {
        node.scrollLeft = Math.max(0, centerDay * DAY_WIDTH[value] - half);
        st.setViewport(v => ({ ...v, left: node.scrollLeft }));
      }
    });
  }
  function goToday() {
    const node = st.scrollRef.current;
    if (node)
      node.scrollLeft = Math.max(
        0,
        (diffDays(st.range.first, today) + 0.5) * st.dayWidth -
          (node.clientWidth - st.paneWidth) / 2
      );
  }

  const rowDrag = useWbsDrag({
    tasks: st.allTasks ?? [],
    enabled: st.editable && !st.busy && !st.filtered && !st.editor.dirty,
    selection: st.selected,
    expanded: id => !st.collapsed.has(id),
    onDrop: (ids, parentId, beforeId) => {
      st.ops.moveTasks(ids, parentId, beforeId);
    },
  });

  function selectRow(id: number, rangeSelection: boolean) {
    st.setSelected(current => {
      const next = new Set(current);
      const from = st.rows.findIndex(
        row => row.task.id === st.selectionAnchor.current
      );
      const to = st.rows.findIndex(row => row.task.id === id);
      if (rangeSelection && from >= 0 && to >= 0)
        st.rows
          .slice(Math.min(from, to), Math.max(from, to) + 1)
          .forEach(row => next.add(row.task.id));
      else if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    st.selectionAnchor.current = id;
  }
  const {
    rowAvailable,
    rowBlock,
    rowAction,
    addRow,
    why,
    whyTask,
    bulkPercent,
    quickAdd,
    confirmDelete,
    confirmBulkDelete,
  } = useScheduleRows({
    allTasks: st.allTasks,
    bulkDelete: st.bulkDelete,
    busy: st.busy,
    createTask: st.createTask,
    deleteTask: st.deleteTask,
    editable: st.editable,
    editor: st.editor,
    filtered: st.filtered,
    history: st.history,
    invalidate: st.invalidate,
    job,
    newTaskId: st.newTaskId,
    openTask,
    ops: st.ops,
    prefs: st.prefs,
    progressable: st.progressable,
    projectId,
    query,
    quickAnchor: st.quickAnchor,
    quickBusy: st.quickBusy,
    quickRef: st.quickRef,
    removeTask: st.removeTask,
    rowLock: st.rowLock,
    rows: st.rows,
    scrollRef: st.scrollRef,
    selected: st.selected,
    setBulkBusy: st.setBulkBusy,
    setBulkDelete: st.setBulkDelete,
    setBulkDialog: st.setBulkDialog,
    setCollapsed: st.setCollapsed,
    setConfirmSubtask: st.setConfirmSubtask,
    setDeleteTask: st.setDeleteTask,
    setDialogIds: st.setDialogIds,
    setFilter: st.setFilter,
    setNewTaskId: st.setNewTaskId,
    setQuick: st.setQuick,
    setQuickBusy: st.setQuickBusy,
    setQuickError: st.setQuickError,
    setQuickNote: st.setQuickNote,
    setRowError: st.setRowError,
    setSearch: st.setSearch,
    setSelected: st.setSelected,
    setTaskId: st.setTaskId,
    summaryIds: st.summaryIds,
    taskId: st.taskId,
    today,
    undoDelete: st.undoDelete,
    undoUpdate: st.undoUpdate,
    updateCell: st.updateCell,
  });
  function zoomStep(direction: number) {
    const levels: Zoom[] = ["month", "week", "day"];
    const next =
      levels[Math.max(0, Math.min(2, levels.indexOf(st.zoom) + direction))];
    changeZoom(next);
  }
  function fitProject() {
    const dates = (st.allTasks ?? [])
      .flatMap(task => [task.startDate, task.finishDate])
      .filter((day): day is string => !!day)
      .sort();
    if (!dates.length) return;
    const first = addDays(dates[0], -3);
    const span = Math.max(7, diffDays(first, dates[dates.length - 1]) + 4);
    const width =
      Math.max(160, st.viewport.width - st.paneWidth - DIVIDER_WIDTH - 20) /
      span;
    st.setFitWidth(width);
    st.setZoom(width >= 28 ? "day" : width >= 9 ? "week" : "month");
    requestAnimationFrame(() => {
      if (st.scrollRef.current)
        st.scrollRef.current.scrollLeft = Math.max(
          0,
          diffDays(st.range.first, first) * width
        );
    });
  }
  useEffect(() => {
    const node = st.scrollRef.current;
    if (!node) return;
    const wheel = (event: WheelEvent) => {
      if (
        !event.ctrlKey ||
        !event.deltaY ||
        event.clientX <
          node.getBoundingClientRect().left + st.paneWidth + DIVIDER_WIDTH
      )
        return;
      event.preventDefault();
      zoomStep(event.deltaY < 0 ? 1 : -1);
    };
    node.addEventListener("wheel", wheel, { passive: false });
    return () => node.removeEventListener("wheel", wheel);
  }, [
    st.zoom,
    st.dayWidth,
    st.paneWidth,
    st.viewport.width,
    !!query.data,
    st.rows.length > 0,
  ]);

  // Whichever row was touched last, in the grid or on the chart. The open task alone would send Indent to the wrong row.
  const [cursorId, setCursorId] = useState<number | null>(null);
  const activeId = st.editor.state.active?.taskId ?? null;
  useEffect(() => {
    if (activeId != null) setCursorId(activeId);
  }, [activeId]);
  useEffect(() => {
    if (st.taskId != null) setCursorId(st.taskId);
  }, [st.taskId]);
  // Leaving a cell saves it, wherever the click lands.
  const { flush } = st.editor;
  const flushRef = useRef(flush);
  flushRef.current = flush;
  useEffect(() => {
    const click = (event: MouseEvent) => {
      // The path as it was at the click: a re-render may already have replaced the target.
      const inside = event
        .composedPath()
        .some(
          node =>
            node instanceof HTMLElement && node.dataset.cellEditor !== undefined
        );
      if (!inside) void flushRef.current();
    };
    // Before the click reaches a button or cell, so what it does next runs on the saved row.
    document.addEventListener("click", click, true);
    return () => document.removeEventListener("click", click, true);
  }, []);

  if (query.isLoading) return <Loading label="Loading job schedule…" />;
  if (query.error || !query.data) return <ErrorState error={query.error} />;
  // The row the Edit buttons act on: the checked rows, else the row last clicked in the grid or opened.
  const checkedRows = st.rows.filter(row => st.selected.has(row.task.id));
  const targetId = st.selected.size
    ? (checkedRows[checkedRows.length - 1]?.task.id ?? [...st.selected][0])
    : cursorId;
  const targetTask =
    (targetId != null && query.data.tasks.find(t => t.id === targetId)) || null;
  const blocked = (action: RowAction) =>
    targetTask ? rowBlock(action, targetTask) : "Click a row first.";
  const act = (action: RowAction) => {
    if (targetTask) rowAction(action, targetTask);
  };
  const docked = st.inspector && st.wide;
  const rulerProps = {
    first: st.range.first,
    days: st.range.days,
    dayWidth: st.dayWidth,
    zoom: st.zoom,
    visibleDayStart: st.visibleDayStart,
    visibleDayEnd: st.visibleDayEnd,
    today,
  };
  const externalCount = query.data.dependencies.filter(d =>
    query.data.external.some(
      t => t.id === d.predecessorId || t.id === d.successorId
    )
  ).length;

  return (
    <div
      ref={st.containerRef}
      data-fs-flex
      className="bg-[var(--ks-paper)] p-4 text-[var(--ks-ink)]"
    >
      <StatStrip
        stats={st.stats}
        shown={st.rows.length}
        filter={st.filter}
        onFilter={st.setFilter}
      />
      <ToolbarShell>
        {st.editable && (
          <AddTools
            addRow={addRow}
            busy={st.busy}
            quickRef={st.quickRef}
            setImportOpen={st.setImportOpen}
            setPackageOpen={st.setPackageOpen}
            targetTask={targetTask}
          />
        )}
        {st.editable && (
          <EditTools
            act={act}
            allTasks={st.allTasks}
            busy={st.busy}
            blocked={blocked}
            history={st.history}
            selected={st.selected}
            setBulkDelete={st.setBulkDelete}
          />
        )}
        <ScheduleViewTools
          zoom={st.zoom}
          onZoom={changeZoom}
          onZoomStep={zoomStep}
          onFit={fitProject}
          onToday={goToday}
          onExpandAll={() => st.setCollapsed(new Set())}
          onCollapseAll={() => st.setCollapsed(new Set(st.summaryIds))}
          critical={st.critical}
          onCritical={() => st.setCritical(v => !v)}
          baselineActive={st.activeBaseline}
          showBaseline={st.showBaseline && st.activeBaseline}
          onBaseline={() => st.setShowBaseline(v => !v)}
          showLinks={st.showDependencies}
          onLinks={() => {
            st.setShowDependencies(value => !value);
            st.setSelectedDependency(null);
          }}
          showLabels={st.showLabels}
          onLabels={() =>
            st.setShowLabels(value => keepToggle("sbp.gantt.labels", value))
          }
          inspector={st.inspector}
          wide={st.wide}
          onInspector={() =>
            st.setInspector(value => keepToggle("sbp.gantt.inspector", value))
          }
        />
        <BarGroup label="Data" className="pr-0">
          <ReadinessButton
            readiness={query.data?.readiness}
            onOpen={() => st.setReadinessOpen({ taskId: null })}
          />
          <ColumnPicker columns={st.columns} onChange={changeColumns} />
          <ExportMenu
            disabled={!query.data?.tasks.length}
            pdfBusy={st.pdfBusy}
            onExport={kind => {
              if (kind === "pdf-tabloid") void st.exportPdf("tabloid");
              else if (kind === "pdf-letter") void st.exportPdf("letter");
              else if (query.data)
                exportSchedule(
                  kind,
                  query.data,
                  `${job.project.code} ${job.project.name}`,
                  assignmentLabel,
                  job.project.code ?? undefined
                );
            }}
          />
          <FullscreenButton active={st.fs.active} onToggle={st.fs.toggle} />
          <KeyboardShortcuts />
        </BarGroup>
      </ToolbarShell>
      <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            aria-label="Search schedule"
            placeholder="Search tasks, WBS, location…"
            className="h-8 w-64 pl-8 [@media(pointer:coarse)]:h-11"
            value={st.search}
            onChange={event => st.setSearch(event.target.value)}
          />
        </div>
        <FilterChips filter={st.filter} onFilter={st.setFilter} />
        {st.filtered && (
          <span className="text-muted-foreground">
            Parents kept. Move up and down are off while filtered.
          </span>
        )}
        <span className="num ml-auto text-xs text-muted-foreground">
          {st.rows.length} of {st.allTasks?.length ?? 0} rows
        </span>
      </div>
      {st.importOpen && (
        <ImportDialog
          open
          onClose={() => st.setImportOpen(false)}
          projectId={projectId}
          onImported={async entry => {
            st.history.push(entry);
            st.setSearch("");
            st.setFilter("all");
            await st.invalidate(projectId);
          }}
        />
      )}
      {st.packageOpen && (
        <PackageDialog
          open
          onClose={() => st.setPackageOpen(false)}
          projectId={projectId}
          onInserted={async entry => {
            st.history.push(entry);
            st.setSearch("");
            st.setFilter("all");
            await st.invalidate(projectId);
          }}
        />
      )}
      {query.data && st.readinessOpen && (
        <ReadinessDialog
          open
          onClose={() => st.setReadinessOpen(null)}
          projectId={projectId}
          data={query.data}
          canEdit={st.editable}
          focusTaskId={st.readinessOpen.taskId}
          onChanged={() => st.invalidate(projectId)}
        />
      )}
      {/* Fixed height on purpose: this line changes with the active row, and the grid under it must never move under the pointer. */}
      {st.rows.length > 0 && (
        <p
          role="status"
          aria-label="Why this task is scheduled here"
          data-hint={
            why?.short && whyTask ? `${whyTask.name}: ${why.short}` : undefined
          }
          className={cn(
            "mb-2 line-clamp-2 min-h-[30px] overflow-hidden rounded-md border px-3 py-1.5 text-[12.5px] leading-[16px] md:line-clamp-1 md:h-[30px]",
            why?.level === "late"
              ? "border-[var(--ks-red-strong)]/40 bg-[var(--ks-red-strong)]/5"
              : "border-[var(--ks-rule)] bg-[var(--ks-rule-soft)]"
          )}
        >
          {why?.short && whyTask ? (
            <>
              <span className="font-semibold text-[var(--ks-ink)]">
                Why {whyTask.wbs ? `${whyTask.wbs} ` : ""}
                {whyTask.name}
                {whyTask.startDate
                  ? ` starts ${fmtDate(whyTask.startDate)}`
                  : ""}
                :
              </span>{" "}
              <span className="text-[var(--ks-ink-2)]">{why.short}</span>
            </>
          ) : (
            <span className="text-muted-foreground">
              Click a task to see what sets its start: a predecessor, a
              readiness gate or a constraint.
            </span>
          )}
        </p>
      )}
      {st.rowError && !st.deleteTask && !st.bulkDelete && (
        <p role="alert" className="mb-2 text-xs text-[var(--ks-red-strong)]">
          {st.rowError}
        </p>
      )}
      {st.selectedLink && (
        <LinkEditor
          busy={st.busy}
          editable={st.editable}
          lag={st.lag}
          linkType={st.linkType}
          removeLink={st.removeLink}
          selectedLink={st.selectedLink}
          setLag={st.setLag}
          setLinkType={st.setLinkType}
          setSelectedDependency={st.setSelectedDependency}
          taskNames={st.taskNames}
          updateLink={st.updateLink}
        />
      )}
      {!st.rows.length ? (
        <EmptyState
          title={st.filtered ? "No matching tasks." : "No schedule tasks yet."}
          body={
            st.filtered
              ? "Change the search or filter to show more tasks."
              : "Use Add task above, or add erection sequences in Sequences & Tasks."
          }
        />
      ) : (
        <ScheduleChart
          activeBaseline={st.activeBaseline}
          allTasks={st.allTasks}
          bodyRef={st.bodyRef}
          bulkPercent={bulkPercent}
          busy={st.busy}
          closeDrawer={closeDrawer}
          collapsed={st.collapsed}
          columns={st.columns}
          contentWidth={st.contentWidth}
          critical={st.critical}
          docked={docked}
          editable={st.editable}
          editor={st.editor}
          endIndex={st.endIndex}
          gestures={st.gestures}
          gridBodyRef={st.gridBodyRef}
          gridHeaderRef={st.gridHeaderRef}
          history={st.history}
          invalidate={st.invalidate}
          openTask={openTask}
          ops={st.ops}
          paneWidth={st.paneWidth}
          progressable={st.progressable}
          projectId={projectId}
          query={query}
          resizeRef={st.resizeRef}
          rollups={st.rollups}
          rowAction={rowAction}
          rowAvailable={rowAvailable}
          rowDrag={rowDrag}
          rows={st.rows}
          rulerProps={rulerProps}
          scrollRef={st.scrollRef}
          selected={st.selected}
          selectedDependency={st.selectedDependency}
          selectRow={selectRow}
          setBulkDelete={st.setBulkDelete}
          setBulkDialog={st.setBulkDialog}
          setDialogIds={st.setDialogIds}
          setPaneWidth={st.setPaneWidth}
          setReadinessOpen={st.setReadinessOpen}
          setSelected={st.setSelected}
          setSelectedDependency={st.setSelectedDependency}
          setViewport={st.setViewport}
          showBaseline={st.showBaseline}
          showDependencies={st.showDependencies}
          showLabels={st.showLabels}
          startIndex={st.startIndex}
          taskId={st.taskId}
          toggleRow={toggleRow}
          viewport={st.viewport}
        />
      )}
      {/* Under the grid, so opening a cell never moves the rows under the pointer. */}
      {st.editor.state.draft && <CellEditBar editor={st.editor} />}
      {st.editable && (
        <QuickAddBar
          busy={st.busy}
          quick={st.quick}
          quickAdd={quickAdd}
          quickBusy={st.quickBusy}
          quickError={st.quickError}
          quickNote={st.quickNote}
          quickRef={st.quickRef}
          setQuick={st.setQuick}
          setQuickError={st.setQuickError}
        />
      )}
      <ScheduleLegend
        busy={st.busy}
        editable={st.editable}
        externalCount={externalCount}
        constraintViolated={query.data.tasks.some(t => t.constraintViolated)}
      />
      {st.ops.dialog}
      <MoveToDialog
        open={st.bulkDialog === "move"}
        onOpenChange={open => !open && st.setBulkDialog(null)}
        ops={st.ops}
        tasks={st.allTasks ?? []}
        ids={st.dialogIds}
      />
      <ShiftDialog
        open={st.bulkDialog === "shift"}
        onOpenChange={open => !open && st.setBulkDialog(null)}
        ops={st.ops}
        ids={st.dialogIds}
        title={`${st.dialogIds.length} selected rows`}
      />
      <ConfirmDialog
        open={!!st.deleteTask}
        onClose={() => {
          st.setDeleteTask(null);
          st.setRowError(null);
        }}
        title={`Delete “${st.deleteTask?.name}”?`}
        description="This uses the existing task deletion rules. Its entire subtree, assignments, checklists and dependency links will be deleted. This cannot be undone. Existing time-entry restrictions, if any, are enforced by the server."
        error={st.rowError}
        busy={st.removeTask.isPending}
        destructive
        confirmLabel="Delete task and subtasks"
        busyLabel="Deleting…"
        onConfirm={() => void confirmDelete()}
      />
      <ConfirmDialog
        open={!!st.confirmSubtask}
        onClose={() => st.setConfirmSubtask(null)}
        title={`Turn “${st.confirmSubtask?.name}” into a summary?`}
        description="Adding a subtask makes this a summary. Its dates and progress will roll up from its children and its dependency links will be removed. Re-link the detail tasks afterward if needed."
        confirmLabel="Add subtask and remove links"
        onConfirm={() => {
          const task = st.confirmSubtask;
          st.setConfirmSubtask(null);
          if (task) void addRow(task, "subtask", true);
        }}
      />
      <ConfirmDialog
        open={!!st.bulkDelete}
        onClose={() => {
          st.setBulkDelete(null);
          st.setRowError(null);
        }}
        title={`Delete ${st.bulkDelete?.length === 1 ? `“${st.bulkDelete[0].name}”` : `${st.bulkDelete?.length ?? 0} rows`}?`}
        description="Each row is deleted with its entire subtree, assignments, checklists and dependency links. This cannot be undone. A row with time entered against it is refused by the server and the rest stop there."
        error={st.rowError}
        busy={st.bulkBusy}
        destructive
        confirmLabel={`Delete ${st.bulkDelete?.length === 1 ? "row" : `${st.bulkDelete?.length ?? 0} rows`}`}
        busyLabel="Deleting…"
        onConfirm={() => void confirmBulkDelete()}
      >
        {st.bulkDelete && st.bulkDelete.length > 1 && (
          <ul className="max-h-40 overflow-y-auto rounded-md border border-[var(--ks-rule)] px-3 py-2 text-[12.5px]">
            {st.bulkDelete.map(task => (
              <li key={task.id} className="truncate">
                <span className="num text-muted-foreground">{task.wbs}</span>{" "}
                {task.name}
              </li>
            ))}
          </ul>
        )}
      </ConfirmDialog>
      {!docked && (
        <TaskDrawer
          projectId={projectId}
          taskId={st.taskId}
          onClose={closeDrawer}
          onChanged={() => void st.invalidate(projectId)}
        />
      )}
    </div>
  );
}
