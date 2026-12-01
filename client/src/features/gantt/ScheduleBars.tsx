import { Button } from "@/components/ui/button";
import { topSelected } from "@/features/gantt/editing";
import { BarGroup, IconTool, TOOL_HEIGHT } from "@/features/gantt/CommandBar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useGridEditor } from "@/features/gantt/useGridEditor";
import { type RowAction } from "@/features/gantt/RowControls";
import { useUndoStack } from "@/features/gantt/ScheduleTools";
import { type GanttTask } from "@/features/gantt/model";
import { cn } from "@/lib/utils";
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  Copy,
  IndentDecrease,
  IndentIncrease,
  Boxes,
  Redo2,
  Undo2,
  Upload,
  Trash2,
  Plus,
} from "lucide-react";

export function AddTools({
  addRow,
  busy,
  editor,
  quickRef,
  setImportOpen,
  setPackageOpen,
  targetTask,
}: {
  addRow: (
    task: GanttTask | null,
    action: "below" | "subtask" | "milestone" | "sequence",
    confirmed?: boolean
  ) => Promise<void>;
  busy: boolean;
  editor: ReturnType<typeof useGridEditor>;
  quickRef: React.RefObject<HTMLInputElement | null>;
  setImportOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setPackageOpen: React.Dispatch<React.SetStateAction<boolean>>;
  targetTask: GanttTask | null;
}) {
  return (
    <BarGroup label="Add">
      <div className="inline-flex">
        <Button
          size="sm"
          className={cn(TOOL_HEIGHT, "rounded-r-none")}
          disabled={busy || !!editor.state.draft}
          title={
            targetTask
              ? `Add a task below ${targetTask.name} (Insert)`
              : "Add a task at the end"
          }
          onClick={() => void addRow(targetTask, "below")}
        >
          <Plus className="size-4" />
          Add task
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              size="sm"
              aria-label="More things to add"
              className={cn(
                TOOL_HEIGHT,
                "rounded-l-none border-l border-white/25 px-1.5"
              )}
              disabled={busy || !!editor.state.draft}
            >
              <ChevronDown className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-64">
            <DropdownMenuItem
              className="min-h-9 gap-5"
              onSelect={() => void addRow(targetTask, "below")}
            >
              Task
              <span className="ml-auto text-[10px] text-muted-foreground">
                Insert
              </span>
            </DropdownMenuItem>
            <DropdownMenuItem
              className="min-h-9 gap-5"
              onSelect={() => void addRow(targetTask, "milestone")}
            >
              Milestone
              <span className="ml-auto text-[10px] text-muted-foreground">
                Shift+Insert
              </span>
            </DropdownMenuItem>
            <DropdownMenuItem
              className="min-h-9"
              onSelect={() => void addRow(targetTask, "sequence")}
            >
              Erection sequence
            </DropdownMenuItem>
            <DropdownMenuItem
              className="min-h-9 gap-5"
              disabled={!targetTask}
              onSelect={() => targetTask && void addRow(targetTask, "subtask")}
            >
              {targetTask
                ? `Subtask of ${targetTask.wbs || "the open row"}`
                : "Subtask (pick a row first)"}
              <span className="ml-auto text-[10px] text-muted-foreground">
                Alt+Insert
              </span>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className="min-h-9"
              onSelect={() => setPackageOpen(true)}
            >
              <Boxes className="size-4" /> Steel package…
            </DropdownMenuItem>
            <DropdownMenuItem
              className="min-h-9"
              onSelect={() => setImportOpen(true)}
            >
              <Upload className="size-4" /> Import a file…
            </DropdownMenuItem>
            <DropdownMenuItem
              className="min-h-9"
              onSelect={() =>
                requestAnimationFrame(() => quickRef.current?.focus())
              }
            >
              Type or paste a list…
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </BarGroup>
  );
}

export function EditTools({
  act,
  allTasks,
  busy,
  can_,
  editor,
  history,
  selected,
  setBulkDelete,
}: {
  act: (action: RowAction) => void;
  allTasks: GanttTask[] | undefined;
  busy: boolean;
  can_: (action: RowAction) => boolean;
  editor: ReturnType<typeof useGridEditor>;
  history: ReturnType<typeof useUndoStack>;
  selected: Set<number>;
  setBulkDelete: import("react").Dispatch<
    import("react").SetStateAction<GanttTask[] | null>
  >;
}) {
  return (
    <BarGroup label="Edit">
      <IconTool
        label={history.next ? `Undo ${history.next}` : "Undo"}
        shortcut="Ctrl+Z"
        disabled={!history.next || history.busy}
        onClick={() => void history.undo()}
      >
        <Undo2 className="size-4" />
      </IconTool>
      <IconTool
        label={history.nextRedo ? `Redo ${history.nextRedo}` : "Redo"}
        shortcut="Ctrl+Y"
        disabled={!history.nextRedo || history.busy}
        onClick={() => void history.redo()}
      >
        <Redo2 className="size-4" />
      </IconTool>
      <IconTool
        label="Outdent"
        shortcut="Alt+←"
        disabled={!can_("outdent")}
        onClick={() => act("outdent")}
      >
        <IndentDecrease className="size-4" />
      </IconTool>
      <IconTool
        label="Indent"
        shortcut="Alt+→"
        disabled={!can_("indent")}
        onClick={() => act("indent")}
      >
        <IndentIncrease className="size-4" />
      </IconTool>
      <IconTool
        label="Move up"
        shortcut="Alt+↑"
        disabled={!can_("up")}
        onClick={() => act("up")}
      >
        <ArrowUp className="size-4" />
      </IconTool>
      <IconTool
        label="Move down"
        shortcut="Alt+↓"
        disabled={!can_("down")}
        onClick={() => act("down")}
      >
        <ArrowDown className="size-4" />
      </IconTool>
      <IconTool
        label="Duplicate"
        shortcut="Ctrl+D"
        disabled={!can_("duplicate")}
        onClick={() => act("duplicate")}
      >
        <Copy className="size-4" />
      </IconTool>
      <IconTool
        label={
          selected.size > 1 ? `Delete ${selected.size} selected rows` : "Delete"
        }
        shortcut="Delete"
        danger
        disabled={
          selected.size > 1 ? busy || !!editor.state.draft : !can_("delete")
        }
        onClick={() =>
          selected.size > 1
            ? setBulkDelete(topSelected(allTasks ?? [], selected))
            : act("delete")
        }
      >
        <Trash2 className="size-4" />
      </IconTool>
    </BarGroup>
  );
}
