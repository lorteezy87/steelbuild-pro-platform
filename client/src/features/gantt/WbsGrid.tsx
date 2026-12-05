import { ScheduleHealth } from "@/components/ks/Status";
import { fmtDateShort, fmtNum } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  ChevronDown,
  ChevronRight,
  AlertTriangle,
  GripVertical,
  ExternalLink,
  Copy,
  CornerDownRight,
  Plus,
  Trash2,
} from "lucide-react";
import { type ReactNode, type RefObject } from "react";
import type { useWbsDrag } from "@/features/tasks/useWbsDrag";
import {
  HEADER_HEIGHT,
  ROW_HEIGHT,
  type GanttTask,
  type TaskRow,
} from "./model";
import {
  COLUMNS,
  canEditCell,
  isEditColumn,
  isTbd,
  type GridColumn,
} from "./editing";
import {
  RowContext,
  RowMenu,
  rowShortcut,
  type RowAction,
} from "./RowControls";
import type { GridEditor } from "./useGridEditor";
import { BlockedBadge } from "./Readiness";

export const FIXED_WIDTH = 120;
export const gridWidth = (columns: GridColumn[]) =>
  FIXED_WIDTH +
  COLUMNS.filter(c => columns.includes(c.key)).reduce((n, c) => n + c.width, 0);
function Columns({ columns }: { columns: GridColumn[] }) {
  return (
    <colgroup>
      <col style={{ width: 40 }} />
      <col style={{ width: 40 }} />
      <col style={{ width: 40 }} />
      {COLUMNS.filter(c => columns.includes(c.key)).map(c => (
        <col key={c.key} style={{ width: c.width }} />
      ))}
    </colgroup>
  );
}
export function WbsHeader({
  paneWidth,
  headerRef,
  gridRef,
  columns,
}: {
  paneWidth: number;
  headerRef: RefObject<HTMLDivElement | null>;
  gridRef: RefObject<HTMLDivElement | null>;
  columns: GridColumn[];
}) {
  return (
    <div
      ref={headerRef}
      className="sticky left-0 z-30 shrink-0 overflow-x-auto border-r border-[var(--ks-rule)] bg-[var(--ks-rule-soft)]"
      style={{ width: paneWidth, height: HEADER_HEIGHT }}
      onScroll={event => {
        if (gridRef.current)
          gridRef.current.scrollLeft = event.currentTarget.scrollLeft;
      }}
    >
      <table
        className="ks-table"
        style={{ width: gridWidth(columns), tableLayout: "fixed" }}
        aria-label="Schedule columns"
      >
        <Columns columns={columns} />
        <thead>
          <tr style={{ height: HEADER_HEIGHT - 16 }}>
            <th className="!px-0">
              <span className="sr-only">Reorder</span>
            </th>
            <th className="!px-0">
              <span className="sr-only">Select</span>
            </th>
            <th className="!px-0">
              <span className="sr-only">Actions</span>
            </th>
            {COLUMNS.filter(c => columns.includes(c.key)).map(c => (
              <th key={c.key} className="truncate">
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
      </table>
    </div>
  );
}
function EditorInput({ editor, label }: { editor: GridEditor; label: string }) {
  const draft = editor.state.draft!;
  return (
    <input
      aria-label={label}
      aria-invalid={!!draft.error}
      aria-describedby={draft.error ? "gantt-edit-error" : undefined}
      className="h-9 w-full min-w-0 rounded border border-[var(--ks-accent)] bg-[var(--ks-paper)] px-1 text-xs text-[var(--ks-ink)] outline-none focus:ring-2 focus:ring-[var(--ks-accent)]"
      value={draft.text}
      readOnly={draft.saving}
      onChange={event => editor.change(event.target.value)}
      onClick={event => event.stopPropagation()}
      onKeyDown={event => {
        event.stopPropagation();
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape") {
          event.preventDefault();
          editor.cancel();
        } else if (event.key === "Enter" || event.key === "Tab") {
          event.preventDefault();
          void editor.save(
            event.key === "Enter" ? "down" : event.shiftKey ? "backtab" : "tab"
          );
        }
      }}
    />
  );
}
const QUICK: {
  action: RowAction;
  label: string;
  icon: typeof Plus;
  danger?: boolean;
}[] = [
  { action: "below", label: "Add task below", icon: Plus },
  { action: "subtask", label: "Add subtask", icon: CornerDownRight },
  { action: "duplicate", label: "Duplicate", icon: Copy },
  { action: "delete", label: "Delete", icon: Trash2, danger: true },
];
/**
 * Open is always there. Add, subtask, duplicate and delete appear over the end of the name while the pointer is on the row,
 * so they cost no column width; the row menu and the keyboard reach the same actions without a pointer.
 */
function RowQuickActions({
  task,
  editable,
  onAction,
  available,
  onOpen,
}: {
  task: GanttTask;
  editable: boolean;
  onAction: (action: RowAction, task: GanttTask) => void;
  available: (action: RowAction, task: GanttTask) => boolean;
  onOpen: (id: number) => void;
}) {
  const button =
    "flex h-8 w-7 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-[var(--ks-rule-soft)] hover:text-[var(--ks-ink)] disabled:opacity-40";
  return (
    <span className="relative flex shrink-0 items-center">
      {editable && (
        <span className="absolute right-full top-1/2 z-10 hidden -translate-y-1/2 items-center rounded border border-[var(--ks-rule)] bg-[var(--ks-paper)] px-0.5 font-normal shadow-[0_1px_3px_rgba(16,24,40,0.12)] group-hover/row:flex [@media(hover:none)]:!hidden">
          {QUICK.map(item => (
            <button
              key={item.action}
              type="button"
              tabIndex={-1}
              data-hint={item.label}
              aria-label={`${item.label}: ${task.name}`}
              disabled={!available(item.action, task)}
              className={cn(
                button,
                item.danger &&
                  "hover:bg-[var(--ks-red-soft)] hover:text-[var(--ks-red-strong)]"
              )}
              onClick={event => {
                event.stopPropagation();
                onAction(item.action, task);
              }}
            >
              <item.icon className="size-3.5" />
            </button>
          ))}
        </span>
      )}
      <button
        type="button"
        tabIndex={-1}
        className="flex h-10 w-8 shrink-0 items-center justify-center text-muted-foreground hover:text-[var(--ks-accent-ink)] [@media(pointer:coarse)]:w-10"
        data-hint="Open task details"
        aria-label={`Open ${task.name} details`}
        onClick={event => {
          event.stopPropagation();
          onOpen(task.id);
        }}
      >
        <ExternalLink className="size-3.5" />
      </button>
    </span>
  );
}
export function WbsGrid({
  rows,
  startIndex,
  endIndex,
  paneWidth,
  selectedId,
  selected,
  collapsed,
  headerRef,
  gridRef,
  onToggle,
  onOpen,
  editable,
  progressable,
  busy,
  drag,
  crew,
  ready,
  blocked,
  preds,
  columns,
  editor,
  onAction,
  available,
  onSelect,
}: {
  editable: boolean;
  progressable: boolean;
  busy: boolean;
  drag: ReturnType<typeof useWbsDrag>;
  crew: (task: GanttTask) => ReactNode;
  /** The readiness chips for a task, and whether it is blocked (shown beside its name). */
  ready?: (task: GanttTask) => ReactNode;
  blocked?: (task: GanttTask) => boolean;
  /** The predecessors cell for a task (text, click to edit). */
  preds?: (task: GanttTask) => ReactNode;
  rows: TaskRow[];
  startIndex: number;
  endIndex: number;
  paneWidth: number;
  selectedId: number | null;
  selected: Set<number>;
  collapsed: Set<number>;
  headerRef: RefObject<HTMLDivElement | null>;
  gridRef: RefObject<HTMLDivElement | null>;
  columns: GridColumn[];
  editor: GridEditor;
  onToggle: (id: number) => void;
  onOpen: (id: number) => void;
  onAction: (action: RowAction, task: GanttTask) => void;
  available: (action: RowAction, task: GanttTask) => boolean;
  onSelect: (id: number, range: boolean) => void;
}) {
  const visible = COLUMNS.filter(c => columns.includes(c.key));
  const firstEdit = visible.find(c => isEditColumn(c.key))?.key ?? "name";
  const currentActive =
    editor.state.active &&
    rows.some(row => row.task.id === editor.state.active?.taskId) &&
    columns.includes(editor.state.active.column)
      ? editor.state.active
      : { taskId: rows[0]?.task.id, column: firstEdit };
  const span = visible.length + 3;
  return (
    <div
      className="sticky left-0 z-20 shrink-0 border-r border-[var(--ks-rule)] bg-[var(--ks-paper)]"
      style={{ width: paneWidth }}
    >
      <div
        ref={gridRef}
        className="overflow-x-hidden"
        onScroll={event => {
          if (headerRef.current)
            headerRef.current.scrollLeft = event.currentTarget.scrollLeft;
        }}
      >
        <table
          role="grid"
          aria-rowcount={rows.length}
          aria-colcount={span}
          aria-multiselectable="true"
          className="ks-table"
          style={{ width: gridWidth(columns), tableLayout: "fixed" }}
          aria-label="Schedule WBS. Use arrows to navigate, Enter to edit."
        >
          <Columns columns={columns} />
          <tbody>
            {startIndex > 0 && (
              <tr aria-hidden>
                <td
                  colSpan={span}
                  style={{
                    padding: 0,
                    height: startIndex * ROW_HEIGHT,
                    border: 0,
                  }}
                />
              </tr>
            )}
            {rows
              .slice(startIndex, endIndex)
              .map(({ task, depth, summary }, offset) => {
                const menuProps = {
                  task,
                  disabled: busy || !!editor.state.draft,
                  editable,
                  onAction,
                  available,
                };
                return (
                  <RowContext key={task.id} {...menuProps}>
                    <tr
                      role="row"
                      aria-rowindex={startIndex + offset + 1}
                      aria-selected={
                        selected.has(task.id) ||
                        selectedId === task.id ||
                        editor.state.active?.taskId === task.id
                      }
                      className={cn(
                        "group/row",
                        summary && "font-semibold",
                        (selected.has(task.id) || selectedId === task.id) &&
                          "is-selected",
                        drag.rowClass(task.id)
                      )}
                      style={{ height: ROW_HEIGHT }}
                      {...drag.rowProps(task)}
                      onKeyDown={event => {
                        if (
                          (event.target as HTMLElement).closest(
                            "input,button,[role=menuitem]"
                          )
                        )
                          return;
                        const action = rowShortcut(event);
                        if (action) {
                          event.preventDefault();
                          if (
                            !busy &&
                            !editor.state.draft &&
                            available(action, task)
                          )
                            onAction(action, task);
                        }
                      }}
                    >
                      <td role="gridcell" aria-readonly className="!p-0">
                        {editable && (
                          <span
                            {...drag.handleProps(task)}
                            role="button"
                            tabIndex={-1}
                            aria-label={`Drag ${task.name}`}
                            data-hint="Drag to reorder, or drop onto a sequence"
                            className="ks-grip flex h-10 w-10 items-center justify-center"
                          >
                            <GripVertical className="size-4" />
                          </span>
                        )}
                      </td>
                      <td role="gridcell" aria-readonly className="!p-0">
                        {/* On a phone the tap area is 44px square, centred on the box, whatever the row height. */}
                        <label className="relative flex h-10 w-10 items-center justify-center max-md:after:absolute max-md:after:left-1/2 max-md:after:top-1/2 max-md:after:size-[44px] max-md:after:-translate-x-1/2 max-md:after:-translate-y-1/2 max-md:after:content-['']">
                          <input
                            type="checkbox"
                            aria-label={`Select ${task.name}`}
                            checked={selected.has(task.id)}
                            disabled={!!editor.state.draft}
                            onChange={() => {}}
                            onClick={event => onSelect(task.id, event.shiftKey)}
                          />
                        </label>
                      </td>
                      <td role="gridcell" aria-readonly className="!p-0">
                        <RowMenu {...menuProps} />
                      </td>
                      {visible.map(column => {
                        const key = column.key;
                        const editing =
                          editor.state.draft?.cell.taskId === task.id &&
                          editor.state.draft.cell.column === key;
                        const canEdit =
                          isEditColumn(key) &&
                          canEditCell(key, summary, {
                            edit: editable,
                            progress: progressable,
                          });
                        const active =
                          currentActive?.taskId === task.id &&
                          currentActive.column === key;
                        let value: ReactNode = null;
                        if (key === "name")
                          value = (
                            <div
                              className="flex min-w-0 items-center"
                              style={{ paddingLeft: Math.min(depth, 8) * 12 }}
                            >
                              {summary ? (
                                <button
                                  type="button"
                                  tabIndex={-1}
                                  className="flex h-10 w-10 shrink-0 items-center justify-center hover:text-[var(--ks-accent-ink)]"
                                  aria-label={`${collapsed.has(task.id) ? "Expand" : "Collapse"} ${task.name}`}
                                  aria-expanded={!collapsed.has(task.id)}
                                  onClick={event => {
                                    event.stopPropagation();
                                    onToggle(task.id);
                                  }}
                                >
                                  {collapsed.has(task.id) ? (
                                    <ChevronRight className="size-4" />
                                  ) : (
                                    <ChevronDown className="size-4" />
                                  )}
                                </button>
                              ) : (
                                <span className="w-2 shrink-0" />
                              )}
                              <span
                                className="min-w-0 flex-1 truncate"
                                data-hint={task.name}
                              >
                                {task.name}
                              </span>
                              {!summary && blocked?.(task) && <BlockedBadge />}
                              {task.constraintViolated && (
                                <AlertTriangle
                                  className="size-3.5 shrink-0 text-[var(--ks-red-strong)]"
                                  aria-label="Schedule constraint violated"
                                />
                              )}
                              <RowQuickActions
                                task={task}
                                editable={editable}
                                onAction={onAction}
                                available={available}
                                onOpen={onOpen}
                              />
                            </div>
                          );
                        else if (key === "wbs") value = task.wbs || "—";
                        else if (key === "crew") value = crew(task);
                        else if (key === "ready")
                          value = summary ? null : (ready?.(task) ?? null);
                        else if (key === "preds")
                          value = summary ? null : (preds?.(task) ?? null);
                        else if (key === "durationDays")
                          value = fmtNum(
                            task.durationDays,
                            task.durationDays % 1 ? 1 : 0
                          );
                        else if (key === "startDate" || key === "finishDate")
                          value = isTbd(task) ? (
                            <span
                              className="text-muted-foreground"
                              data-hint="Dates not known yet. Type a date in Start to schedule it."
                            >
                              TBD
                            </span>
                          ) : (
                            fmtDateShort(task[key])
                          );
                        else if (key === "percentComplete")
                          value = `${Math.round(task.percentComplete)}%`;
                        else
                          value = (
                            <ScheduleHealth
                              value={task.scheduleHealth}
                              className="!gap-1 !px-1 !text-xs"
                            />
                          );
                        return (
                          <td
                            key={key}
                            role="gridcell"
                            aria-readonly={!canEdit}
                            aria-selected={active}
                            data-grid-cell={
                              isEditColumn(key)
                                ? `${task.id}:${key}`
                                : undefined
                            }
                            tabIndex={isEditColumn(key) && active ? 0 : -1}
                            className={cn(
                              "!py-0 !px-1 text-xs outline-none focus:ring-2 focus:ring-inset focus:ring-[var(--ks-accent)]",
                              key !== "name" && "num",
                              active && "bg-[var(--ks-accent-soft)]"
                            )}
                            style={{ height: ROW_HEIGHT }}
                            onFocus={event => {
                              if (!isEditColumn(key)) return;
                              editor.activate({ taskId: task.id, column: key });
                              const pane = gridRef.current;
                              if (pane) {
                                const left = event.currentTarget.offsetLeft;
                                if (left < pane.scrollLeft)
                                  pane.scrollLeft = left;
                                else if (
                                  left + event.currentTarget.offsetWidth >
                                  pane.scrollLeft + pane.clientWidth
                                )
                                  pane.scrollLeft =
                                    left +
                                    event.currentTarget.offsetWidth -
                                    pane.clientWidth;
                              }
                            }}
                            onClick={() => {
                              if (!isEditColumn(key) || editing) return;
                              editor.activate({ taskId: task.id, column: key });
                              if (canEdit && !busy) editor.begin(task, key);
                            }}
                            onKeyDown={event => {
                              if (
                                !isEditColumn(key) ||
                                editing ||
                                (event.target as HTMLElement).closest(
                                  "button,input"
                                )
                              )
                                return;
                              if (rowShortcut(event)) return;
                              const cell = { taskId: task.id, column: key };
                              if (
                                event.key === " " &&
                                !event.altKey &&
                                !event.ctrlKey &&
                                !event.metaKey
                              ) {
                                event.preventDefault();
                                onSelect(task.id, event.shiftKey);
                                return;
                              }
                              if (
                                event.key.startsWith("Arrow") &&
                                !event.altKey
                              ) {
                                event.preventDefault();
                                editor.navigate(
                                  (
                                    {
                                      ArrowUp: "up",
                                      ArrowDown: "down",
                                      ArrowLeft: "left",
                                      ArrowRight: "right",
                                    } as const
                                  )[event.key as "ArrowUp"],
                                  cell
                                );
                              } else if (event.key === "Tab") {
                                event.preventDefault();
                                editor.navigate(
                                  event.shiftKey ? "backtab" : "tab",
                                  cell
                                );
                              } else if (
                                event.key === "Enter" ||
                                event.key === "F2"
                              ) {
                                event.preventDefault();
                                if (canEdit && !busy) editor.begin(task, key);
                              } else if (
                                event.key.length === 1 &&
                                !event.ctrlKey &&
                                !event.metaKey &&
                                !event.altKey &&
                                !(
                                  event.shiftKey &&
                                  event.key.toLowerCase() === "f"
                                )
                              ) {
                                event.preventDefault();
                                if (canEdit && !busy)
                                  editor.begin(task, key, event.key);
                              }
                            }}
                          >
                            {editing ? (
                              <EditorInput
                                editor={editor}
                                label={`Edit ${column.label} for ${task.name}`}
                              />
                            ) : (
                              value
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  </RowContext>
                );
              })}
            {endIndex < rows.length && (
              <tr aria-hidden>
                <td
                  colSpan={span}
                  style={{
                    padding: 0,
                    height: (rows.length - endIndex) * ROW_HEIGHT,
                    border: 0,
                  }}
                />
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
