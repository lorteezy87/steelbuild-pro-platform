import { Fragment } from "react";
import { cn } from "@/lib/utils";
import {
  ArrowDown,
  ArrowRightLeft,
  ArrowUp,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  Diamond,
  FolderTree,
  GripVertical,
  Indent,
  Layers,
  ListChecks,
  MoreHorizontal,
  Outdent,
  Plus,
  Trash2,
  UserPlus,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ConfirmButton, SimpleSelect } from "@/components/ks/Controls";
import { EmptyState, ErrorState, Loading } from "@/components/ks/Layout";
import { Pill, ProgressBar, ScheduleHealth } from "@/components/ks/Status";
import { CreateTaskDrawer, InlineCell } from "@/features/tasks/GridControls";
import { TaskDrawer } from "@/features/tasks/TaskDrawer";
import { AssignCell, AssignPopover } from "@/features/tasks/AssignPopover";
import { MoveToDialog, ShiftDialog } from "@/features/tasks/BulkDialogs";
import { fmtDateShort, fmtHours, fmtTons } from "@/lib/format";
import {
  CONSTRAINT_TYPES,
  SCHEDULE_HEALTH,
  TASK_KINDS,
  TASK_STATUSES,
} from "@shared/domain";
import { useJob } from "./JobContext";
import { SavedViewsBar } from "@/features/views/SavedViewsBar";
import { ViewCells, ViewGroupHeader } from "@/features/views/ViewTable";
import { useTasksPage } from "../../features/tasks/useTasksPage";
export default function Tasks() {
  const { projectId, data, can } = useJob();
  const pg = useTasksPage({ can, projectId });
  const { shiftIds } = pg;
  return (
    <div className="flex min-h-full flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-[var(--ks-rule)] bg-[var(--ks-paper)] px-4 py-2 sm:px-5 sm:py-3">
        <div className="label-caps mr-2 hidden sm:block">Sequences & Tasks</div>
        <Button
          variant="outline"
          size="sm"
          className="sm:hidden"
          aria-expanded={pg.showFilters}
          aria-controls="task-filters"
          onClick={() => pg.setShowFilters(v => !v)}
        >
          {pg.showFilters
            ? "Hide filters"
            : pg.filtering
              ? "Filters (on)"
              : "Filters"}
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => pg.setCollapsed(new Set())}
        >
          Expand all
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            pg.setCollapsed(
              new Set(pg.all.filter(t => t.isSummary).map(t => t.id))
            )
          }
        >
          Collapse all
        </Button>
        <div className="ml-auto hidden text-[12px] text-muted-foreground lg:block">
          {pg.canEdit
            ? pg.mode === "flat"
              ? "Flat list: check rows for bulk move, assign or shift. Switch to WBS tree to drag."
              : pg.filtering
                ? "Clear filters to drag rows. Check rows for bulk move, assign or shift."
                : "Drag ⠿ to reorder or drop onto a sequence. Check rows for bulk actions. Alt+arrows move the focused row."
            : "Inline edits save on blur. Automatic dates follow constraints."}
        </div>
        {pg.canEdit && (
          <Button
            size="sm"
            onClick={() => pg.setCreating({ parentId: null, kind: "sequence" })}
          >
            <Plus className="size-3.5" />
            Add sequence / task
          </Button>
        )}
      </div>
      <div
        id="task-filters"
        className={cn(
          "flex-wrap items-center gap-2 border-b border-[var(--ks-rule)] px-4 py-2 sm:flex sm:px-5",
          pg.showFilters ? "flex" : "hidden"
        )}
      >
        <div className="w-28">
          <SimpleSelect
            value={pg.mode}
            onChange={v => pg.setMode((v as "tree" | "flat") ?? "tree")}
            options={{ tree: "WBS tree", flat: "Flat list" }}
            size="sm"
          />
        </div>
        <div className="w-40">
          <SimpleSelect
            value={pg.kind}
            onChange={pg.setKind}
            options={TASK_KINDS}
            allowNone
            noneLabel="All kinds"
            size="sm"
          />
        </div>
        <div className="w-36">
          <SimpleSelect
            value={pg.status}
            onChange={pg.setStatus}
            options={TASK_STATUSES}
            allowNone
            noneLabel="All statuses"
            size="sm"
          />
        </div>
        <div className="w-36">
          <SimpleSelect
            value={pg.health}
            onChange={pg.setHealth}
            options={SCHEDULE_HEALTH}
            allowNone
            noneLabel="All health"
            size="sm"
          />
        </div>
        <div className="w-44">
          <SimpleSelect
            value={pg.assignee}
            onChange={pg.setAssignee}
            options={(pg.ref?.users ?? []).map(u => ({
              value: String(u.id),
              label: u.name || `User ${u.id}`,
            }))}
            allowNone
            noneLabel="All assignees"
            size="sm"
          />
        </div>
        <label className="flex items-center gap-1.5 text-[12px]">
          <Checkbox
            checked={pg.critical}
            onCheckedChange={v => pg.setCritical(v === true)}
          />
          Critical only
        </label>
        <Input
          className="ml-auto h-8 w-52 bg-[var(--ks-paper)]"
          value={pg.search}
          onChange={e => pg.setSearch(e.target.value)}
          placeholder="Task, WBS or location…"
          aria-label="Search tasks"
        />
        <span className="num text-[11px] text-muted-foreground">
          {pg.rows.length} rows
        </span>
        <SavedViewsBar view={pg.view} flatOnly />
      </div>
      {pg.canEdit && pg.checked.size > 0 && (
        <div
          className="sticky top-0 z-20 flex flex-wrap items-center gap-2 border-b border-[var(--ks-graphite)] bg-[var(--ks-solid)] px-5 py-2 text-white"
          role="toolbar"
          aria-label="Bulk actions for checked rows"
        >
          <span className="num text-[12.5px] font-semibold">
            {pg.checked.size} row{pg.checked.size === 1 ? "" : "s"} checked
          </span>
          <span className="num text-[11.5px] text-white/70">
            · {pg.selectionRollup.leafIds.length} detail task
            {pg.selectionRollup.leafIds.length === 1 ? "" : "s"}
          </span>
          <div className="ml-3 flex flex-wrap gap-1.5">
            <Button
              size="sm"
              variant="secondary"
              className="h-7"
              disabled={pg.ops.pending}
              onClick={() => pg.setMoveIds(pg.checkedIds)}
            >
              <ArrowRightLeft className="size-3.5" /> Move to…
            </Button>
            <AssignPopover
              ops={pg.ops}
              taskIds={pg.checkedIds}
              rollup={pg.selectionRollup}
              title={`${pg.checked.size} checked row${pg.checked.size === 1 ? "" : "s"}`}
              open={pg.bulkAssignOpen}
              onOpenChange={pg.setBulkAssignOpen}
            >
              <Button
                size="sm"
                variant="secondary"
                className="h-7"
                disabled={pg.ops.pending || !pg.selectionRollup.leafIds.length}
              >
                <UserPlus className="size-3.5" /> Assign…
              </Button>
            </AssignPopover>
            <Button
              size="sm"
              variant="secondary"
              className="h-7"
              disabled={pg.ops.pending || !pg.selectionRollup.leafIds.length}
              onClick={() => pg.setShiftIds(pg.checkedIds)}
            >
              <CalendarClock className="size-3.5" /> Shift dates…
            </Button>
          </div>
          <Button
            size="sm"
            variant="ghost"
            className="ml-auto h-7 text-white hover:bg-[var(--ks-solid-ink)]/10 hover:text-white"
            onClick={() => pg.setChecked(new Set())}
          >
            <X className="size-3.5" /> Clear
          </Button>
        </div>
      )}
      {pg.q.isLoading ? (
        <Loading label="Loading WBS…" />
      ) : pg.q.error ? (
        <ErrorState error={pg.q.error} />
      ) : !pg.rows.length ? (
        <EmptyState
          icon={<FolderTree className="size-8" />}
          title={pg.all.length ? "No matching tasks" : "No tasks planned"}
          body={
            pg.all.length
              ? "Change the filters to show more tasks."
              : "Add the pre-construction tasks and erection sequences for this job."
          }
        />
      ) : (
        <div className="flex-1 overflow-x-auto">
          <table className="ks-table">
            <thead>
              <tr>
                <th className="w-[56px] !pr-0">
                  <span className="flex items-center gap-1">
                    <Checkbox
                      aria-label="Check all visible rows"
                      checked={
                        pg.allVisibleChecked
                          ? true
                          : pg.someVisibleChecked
                            ? "indeterminate"
                            : false
                      }
                      onCheckedChange={() =>
                        pg.setChecked(prev => {
                          const next = new Set(prev);
                          if (pg.allVisibleChecked)
                            pg.rows.forEach(r => next.delete(r.task.id));
                          else pg.rows.forEach(r => next.add(r.task.id));
                          return next;
                        })
                      }
                    />
                  </span>
                </th>
                <ViewCells
                  ids={pg.columnIds}
                  columns={pg.view.config.columns}
                  view={pg.view}
                  sortable={pg.mode === "flat"}
                >
                  <th>WBS</th>
                  <th>Sequence / task</th>
                  <th>Location</th>
                  <th className="right">Duration</th>
                  <th className="right">Effort</th>
                  <th>Start</th>
                  <th>Finish</th>
                  <th>Constraint</th>
                  <th>Predecessors</th>
                  <th>Assignments</th>
                  <th>Complete</th>
                  <th>Status</th>
                  <th>Schedule</th>
                  <th>CP</th>
                  <th>Tons erected / planned</th>
                </ViewCells>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {pg.rows.map(({ task: t, depth, context }, rowIndex) => {
                const sibs = pg.siblings(t),
                  index = sibs.findIndex(s => s.id === t.id);
                const predecessors = (pg.q.data?.dependencies ?? []).filter(
                  d => d.successorId === t.id
                );
                const Icon = t.isSummary
                  ? FolderTree
                  : t.kind === "sequence"
                    ? Layers
                    : t.kind === "milestone"
                      ? Diamond
                      : ListChecks;
                return (
                  <Fragment key={t.id}>
                    {pg.mode === "flat" && (
                      <ViewGroupHeader
                        rows={pg.rows.map(r => r.task)}
                        index={rowIndex}
                        groupBy={pg.view.config.groupBy}
                        get={pg.value}
                        colSpan={pg.view.config.columns.length + 2}
                      />
                    )}
                    <tr
                      key={t.id}
                      tabIndex={0}
                      aria-label={`${t.wbs ?? ""} ${t.name}`}
                      className={`${pg.taskId === t.id ? "is-selected" : pg.checked.has(t.id) ? "is-checked" : ""} ${context ? "text-muted-foreground" : ""} ${pg.drag.rowClass(t.id)} cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--ks-accent)]`}
                      onClick={() => pg.open(t.id)}
                      onKeyDown={e => pg.rowKeys(e, t)}
                      {...pg.drag.rowProps(t)}
                    >
                      <td className="!pr-0" onClick={e => e.stopPropagation()}>
                        <span className="flex items-center gap-1">
                          <Checkbox
                            aria-label={`Check ${t.wbs ?? ""} ${t.name}`}
                            checked={pg.checked.has(t.id)}
                            onClick={e => pg.checkRow(t.id, rowIndex, e)}
                            onKeyDown={e => {
                              if (e.key === " ") e.stopPropagation();
                            }}
                          />
                          {pg.canEdit && (
                            <span
                              {...pg.drag.handleProps(t)}
                              role="button"
                              tabIndex={-1}
                              className={`ks-grip flex h-6 w-4 items-center justify-center ${pg.mode === "flat" || pg.filtering || pg.ops.pending ? "pointer-events-none opacity-30" : ""}`}
                              title={
                                pg.mode === "flat" || pg.filtering
                                  ? "Use unfiltered WBS tree to drag rows"
                                  : pg.checked.has(t.id) && pg.checked.size > 1
                                    ? `Drag ${pg.checked.size} checked rows`
                                    : "Drag to reorder, or drop onto a sequence"
                              }
                              aria-label={`Drag ${t.name}`}
                            >
                              <GripVertical className="size-3.5" />
                            </span>
                          )}
                        </span>
                      </td>
                      <ViewCells
                        ids={pg.columnIds}
                        columns={pg.view.config.columns}
                      >
                        <td className="num">
                          <button
                            className="font-medium hover:text-[var(--ks-accent-ink)]"
                            onClick={e => {
                              e.stopPropagation();
                              pg.open(t.id);
                            }}
                          >
                            {t.wbs}
                          </button>
                        </td>
                        <td className="min-w-80">
                          <div
                            className="flex items-center gap-1"
                            style={{ paddingLeft: depth * 16 }}
                          >
                            {t.isSummary ? (
                              <button
                                aria-label={
                                  pg.collapsed.has(t.id)
                                    ? "Expand task"
                                    : "Collapse task"
                                }
                                onClick={e => {
                                  e.stopPropagation();
                                  pg.toggle(t.id);
                                }}
                              >
                                {!pg.filtering && pg.collapsed.has(t.id) ? (
                                  <ChevronRight className="size-3.5" />
                                ) : (
                                  <ChevronDown className="size-3.5" />
                                )}
                              </button>
                            ) : (
                              <span className="w-3.5" />
                            )}
                            <Icon
                              className={`size-3.5 shrink-0 ${t.kind === "sequence" ? "text-[var(--ks-accent-ink)]" : "text-muted-foreground"}`}
                            />
                            <div
                              className={`min-w-40 flex-1 ${t.isSummary ? "font-semibold" : ""}`}
                            >
                              <InlineCell
                                key={`name:${t.name}`}
                                label={`Name for ${t.wbs}`}
                                value={t.name}
                                disabled={!pg.canEdit}
                                onCommit={name =>
                                  pg.update.mutateAsync({ id: t.id, name })
                                }
                              />
                            </div>
                          </div>
                        </td>
                        <td className="text-[12px]">{t.location || "—"}</td>
                        <td className="w-20">
                          <InlineCell
                            key={`duration:${t.durationDays}`}
                            label={`Duration for ${t.wbs}`}
                            value={t.durationDays}
                            type="number"
                            min={0}
                            max={2000}
                            disabled={
                              !pg.canEdit ||
                              t.isSummary ||
                              t.kind === "milestone"
                            }
                            onCommit={v =>
                              pg.update.mutateAsync({
                                id: t.id,
                                durationDays: Number(v),
                              })
                            }
                          />
                        </td>
                        <td className="right num">{fmtHours(t.effortHours)}</td>
                        <td className="min-w-32">
                          {t.isSummary || !pg.canEdit ? (
                            <span className="num">
                              {fmtDateShort(t.startDate)}
                            </span>
                          ) : (
                            <InlineCell
                              key={`start:${t.startDate}`}
                              label={`Start for ${t.wbs}`}
                              value={t.startDate}
                              type="date"
                              onCommit={v =>
                                t.schedulingMode === "auto" && v
                                  ? pg.dates.mutateAsync({
                                      id: t.id,
                                      startDate: v,
                                    })
                                  : pg.update.mutateAsync({
                                      id: t.id,
                                      startDate: v || null,
                                    })
                              }
                            />
                          )}
                        </td>
                        <td className="min-w-32">
                          {t.schedulingMode === "manual" &&
                          pg.canEdit &&
                          !t.isSummary ? (
                            <InlineCell
                              key={`finish:${t.finishDate}`}
                              label={`Finish for ${t.wbs}`}
                              value={t.finishDate}
                              type="date"
                              onCommit={v =>
                                pg.update.mutateAsync({
                                  id: t.id,
                                  finishDate: v || null,
                                })
                              }
                            />
                          ) : (
                            <span className="num">
                              {fmtDateShort(t.finishDate)}
                            </span>
                          )}
                        </td>
                        <td
                          title={
                            CONSTRAINT_TYPES[
                              t.constraintType as keyof typeof CONSTRAINT_TYPES
                            ]
                          }
                          className={
                            t.constraintViolated
                              ? "hazard text-[var(--ks-red-strong)]"
                              : ""
                          }
                        >
                          <span className="num text-[11px]">
                            {t.constraintType.toUpperCase()}
                            {t.constraintDate
                              ? ` · ${fmtDateShort(t.constraintDate)}`
                              : ""}
                          </span>
                        </td>
                        <td
                          className="max-w-44 text-[11px]"
                          title={predecessors
                            .map(
                              d =>
                                `${pg.all.find(p => p.id === d.predecessorId)?.name ?? pg.q.data?.external.find(p => p.id === d.predecessorId)?.name ?? `Task ${d.predecessorId}`} ${d.type} ${d.lagDays}d`
                            )
                            .join("; ")}
                        >
                          <div className="truncate num">
                            {predecessors
                              .map(
                                d =>
                                  `${pg.all.find(p => p.id === d.predecessorId)?.wbs ?? `#${d.predecessorId}`} ${d.type}${d.lagDays ? `${d.lagDays > 0 ? "+" : ""}${d.lagDays}d` : ""}`
                              )
                              .join(", ") || "—"}
                          </div>
                        </td>
                        <td
                          className="w-48 max-w-48"
                          onClick={e => e.stopPropagation()}
                        >
                          <AssignCell
                            ops={pg.ops}
                            taskId={t.id}
                            title={`${t.wbs ?? ""} ${t.name}`}
                            rollup={pg.rollups.get(t.id)}
                            editable={pg.canEdit}
                          />
                        </td>
                        <td className="min-w-20">
                          <InlineCell
                            key={`pct:${t.percentComplete}`}
                            label={`Percent complete for ${t.wbs}`}
                            value={t.percentComplete}
                            type="number"
                            min={0}
                            max={100}
                            disabled={
                              !pg.canProgress ||
                              t.isSummary ||
                              (t.kind === "sequence" &&
                                (data.project.progressMethod === "tonnage" ||
                                  data.project.progressMethod === "pieces"))
                            }
                            onCommit={v =>
                              pg.update.mutateAsync({
                                id: t.id,
                                percentComplete: Number(v),
                              })
                            }
                          />
                          <ProgressBar value={t.percentComplete} />
                        </td>
                        <td>
                          <Pill
                            tone={
                              t.status === "blocked"
                                ? "red"
                                : t.status === "done"
                                  ? "blue"
                                  : t.status === "in_progress"
                                    ? "orange"
                                    : "gray"
                            }
                          >
                            {TASK_STATUSES[
                              t.status as keyof typeof TASK_STATUSES
                            ] ?? t.status}
                          </Pill>
                        </td>
                        <td>
                          <ScheduleHealth value={t.scheduleHealth} />
                        </td>
                        <td>
                          {t.isCritical && !t.isSummary && (
                            <span
                              className="font-semibold text-[var(--ks-red-strong)]"
                              title={`Critical · ${t.totalFloat ?? 0} work days float`}
                            >
                              CP
                            </span>
                          )}
                        </td>
                        <td className="num whitespace-nowrap">
                          {t.kind === "sequence"
                            ? `${fmtTons(t.erectedTons)} / ${fmtTons(t.plannedTons)}`
                            : "—"}
                        </td>
                      </ViewCells>
                      <td onClick={e => e.stopPropagation()}>
                        <div className="flex gap-1">
                          {pg.canEdit && (
                            <>
                              <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                  <Button
                                    aria-label={`Actions for ${t.name}`}
                                    size="icon"
                                    variant="ghost"
                                    disabled={pg.structurePending}
                                  >
                                    <MoreHorizontal className="size-4" />
                                  </Button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end">
                                  <DropdownMenuLabel>
                                    Add below
                                  </DropdownMenuLabel>
                                  {Object.entries(TASK_KINDS).map(
                                    ([kind, label]) => (
                                      <DropdownMenuItem
                                        key={`sibling:${kind}`}
                                        onClick={() => pg.add(t, kind, false)}
                                      >
                                        <Plus className="size-3.5" />
                                        {label}
                                      </DropdownMenuItem>
                                    )
                                  )}
                                  <DropdownMenuSeparator />
                                  <DropdownMenuLabel>
                                    Add as child
                                  </DropdownMenuLabel>
                                  {Object.entries(TASK_KINDS).map(
                                    ([kind, label]) => (
                                      <DropdownMenuItem
                                        key={`child:${kind}`}
                                        onClick={() => pg.add(t, kind, true)}
                                      >
                                        <Plus className="size-3.5" />
                                        {label}
                                      </DropdownMenuItem>
                                    )
                                  )}
                                  <DropdownMenuSeparator />
                                  <DropdownMenuItem
                                    onClick={() => pg.setMoveIds([t.id])}
                                  >
                                    <ArrowRightLeft className="size-3.5" />
                                    Move to sequence…
                                  </DropdownMenuItem>
                                  <DropdownMenuItem
                                    disabled={!t.startDate}
                                    onClick={() => pg.setShiftIds([t.id])}
                                  >
                                    <CalendarClock className="size-3.5" />
                                    {t.isSummary
                                      ? "Shift sequence dates…"
                                      : "Shift dates…"}
                                  </DropdownMenuItem>
                                  <DropdownMenuSeparator />
                                  <DropdownMenuItem
                                    disabled={index <= 0}
                                    onClick={() =>
                                      pg.indent.mutate({ id: t.id })
                                    }
                                  >
                                    <Indent className="size-3.5" />
                                    Indent
                                  </DropdownMenuItem>
                                  <DropdownMenuItem
                                    disabled={!t.parentId}
                                    onClick={() =>
                                      pg.outdent.mutate({ id: t.id })
                                    }
                                  >
                                    <Outdent className="size-3.5" />
                                    Outdent
                                  </DropdownMenuItem>
                                  <DropdownMenuItem
                                    disabled={index <= 0}
                                    onClick={() => pg.moveRow(t, -1)}
                                  >
                                    <ArrowUp className="size-3.5" />
                                    Move up (Alt+↑)
                                  </DropdownMenuItem>
                                  <DropdownMenuItem
                                    disabled={index >= sibs.length - 1}
                                    onClick={() => pg.moveRow(t, 1)}
                                  >
                                    <ArrowDown className="size-3.5" />
                                    Move down (Alt+↓)
                                  </DropdownMenuItem>
                                </DropdownMenuContent>
                              </DropdownMenu>
                              <ConfirmButton
                                destructive
                                size="icon"
                                variant="ghost"
                                title={`Delete "${t.name}"?`}
                                body={
                                  t.isSummary
                                    ? "This removes the summary and all child tasks, assignments and dependency links."
                                    : "This removes the task, assignments and dependency links."
                                }
                                onConfirm={() => pg.remove.mutate({ id: t.id })}
                                disabled={pg.structurePending}
                              >
                                <Trash2 className="size-3.5" />
                              </ConfirmButton>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {pg.creating && (
        <CreateTaskDrawer
          projectId={projectId}
          target={pg.creating}
          onClose={() => pg.setCreating(null)}
          onCreated={id => {
            pg.setCreating(null);
            void pg.changed();
            pg.open(id);
          }}
        />
      )}
      <MoveToDialog
        open={!!pg.moveIds}
        onOpenChange={o => !o && pg.setMoveIds(null)}
        ops={pg.ops}
        tasks={pg.all}
        ids={pg.moveIds ?? []}
      />
      <ShiftDialog
        open={!!shiftIds}
        onOpenChange={o => !o && pg.setShiftIds(null)}
        ops={pg.ops}
        ids={shiftIds ?? []}
        title={
          shiftIds?.length === 1
            ? `"${pg.all.find(x => x.id === shiftIds[0])?.name ?? "task"}"`
            : `${shiftIds?.length ?? 0} rows`
        }
      />
      {pg.ops.dialog}
      <TaskDrawer
        projectId={projectId}
        taskId={pg.taskId}
        onClose={pg.close}
        onChanged={() => void pg.changed()}
      />
    </div>
  );
}
