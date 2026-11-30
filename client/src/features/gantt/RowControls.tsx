import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Keyboard, MoreHorizontal } from "lucide-react";
import type { GanttTask } from "./model";

export type RowAction =
  | "below"
  | "subtask"
  | "milestone"
  | "duplicate"
  | "indent"
  | "outdent"
  | "up"
  | "down"
  | "delete"
  | "open"
  | "move"
  | "shift";
export const ROW_ACTIONS: {
  action: RowAction;
  label: string;
  shortcut?: string;
}[] = [
  { action: "open", label: "Open task details", shortcut: "Ctrl+Enter" },
  { action: "below", label: "Add task below", shortcut: "Insert" },
  { action: "subtask", label: "Add subtask", shortcut: "Alt+Insert" },
  {
    action: "milestone",
    label: "Add milestone below",
    shortcut: "Shift+Insert",
  },
  { action: "duplicate", label: "Duplicate", shortcut: "Ctrl+D" },
  { action: "indent", label: "Indent", shortcut: "Alt+→" },
  { action: "outdent", label: "Outdent", shortcut: "Alt+←" },
  { action: "up", label: "Move up", shortcut: "Alt+↑" },
  { action: "down", label: "Move down", shortcut: "Alt+↓" },
  { action: "move", label: "Move selected to…" },
  { action: "shift", label: "Shift dates…" },
  { action: "delete", label: "Delete…", shortcut: "Delete" },
];
export function rowShortcut(event: {
  key: string;
  altKey: boolean;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
}): RowAction | null {
  if ((event.ctrlKey || event.metaKey) && event.key === "Enter") return "open";
  if (
    (event.ctrlKey || event.metaKey) &&
    !event.altKey &&
    !event.shiftKey &&
    event.key.toLowerCase() === "d"
  )
    return "duplicate";
  if (event.ctrlKey || event.metaKey) return null;
  if (event.key === "Insert")
    return event.altKey ? "subtask" : event.shiftKey ? "milestone" : "below";
  if (event.key === "Delete" && !event.altKey && !event.shiftKey)
    return "delete";
  if (event.altKey)
    return (
      (
        {
          ArrowUp: "up",
          ArrowDown: "down",
          ArrowLeft: "outdent",
          ArrowRight: "indent",
        } as const
      )[event.key as "ArrowUp"] ?? null
    );
  return null;
}
type Props = {
  task: GanttTask;
  disabled: boolean;
  editable: boolean;
  onAction: (action: RowAction, task: GanttTask) => void;
  available: (action: RowAction, task: GanttTask) => boolean;
};
export function RowMenu({
  task,
  disabled,
  editable,
  onAction,
  available,
}: Props) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="h-10 w-10 shrink-0"
          aria-label={`Actions for ${task.name}`}
          disabled={disabled}
        >
          <MoreHorizontal className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {ROW_ACTIONS.filter(item => editable || item.action === "open").map(
          item => (
            <DropdownMenuItem
              key={item.action}
              className="min-h-11 gap-5"
              disabled={!available(item.action, task)}
              onSelect={() => onAction(item.action, task)}
            >
              {item.label}
              <span className="ml-auto text-[10px] text-muted-foreground">
                {item.shortcut}
              </span>
            </DropdownMenuItem>
          )
        )}
        <DropdownMenuSeparator />
        <div className="max-w-64 px-2 py-1 text-[10px] text-muted-foreground">
          Moves carry children. Summary dates and progress roll up.
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
export function RowContext({
  children,
  task,
  disabled,
  editable,
  onAction,
  available,
}: Props & { children: ReactNode }) {
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent>
        {ROW_ACTIONS.filter(item => editable || item.action === "open").map(
          item => (
            <ContextMenuItem
              key={item.action}
              className="min-h-11 gap-5"
              disabled={disabled || !available(item.action, task)}
              onSelect={() => onAction(item.action, task)}
            >
              {item.label}
              <span className="ml-auto text-[10px] text-muted-foreground">
                {item.shortcut}
              </span>
            </ContextMenuItem>
          )
        )}
        <ContextMenuSeparator />
        <div className="px-2 py-1 text-[10px] text-muted-foreground">
          Shift+F: full screen
        </div>
      </ContextMenuContent>
    </ContextMenu>
  );
}
export function KeyboardShortcuts() {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          size="sm"
          variant="outline"
          aria-label="Keyboard shortcuts"
          title="Keyboard shortcuts"
          className="h-8 w-8 px-0 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
        >
          <Keyboard className="size-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 text-xs">
        <h3 className="mb-2 font-semibold">Schedule keyboard shortcuts</h3>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-2">
          <dt>Click / F2 / Enter</dt>
          <dd>Edit active cell</dd>
          <dt>Type a character</dt>
          <dd>Replace cell value</dd>
          <dt>Enter</dt>
          <dd>Save, next row</dd>
          <dt>Tab / Shift+Tab</dt>
          <dd>Save, next / previous cell</dd>
          <dt>Ctrl+D</dt>
          <dd>Duplicate the row</dd>
          <dt>Esc</dt>
          <dd>Cancel edit / exit full screen</dd>
          <dt>Arrow keys</dt>
          <dd>Navigate when not editing</dd>
          <dt>Space</dt>
          <dd>Toggle row selection</dd>
          <dt>Shift+Space</dt>
          <dd>Select row range</dd>
          <dt>Shift+F</dt>
          <dd>Toggle full screen</dd>
          <dt>Ctrl+wheel</dt>
          <dd>Zoom timeline</dd>
          {ROW_ACTIONS.filter(item => item.shortcut).map(item => (
            <div key={item.action} className="contents">
              <dt>{item.shortcut}</dt>
              <dd>{item.label}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-muted-foreground">
          Row shortcuts apply in the grid, not inside an editor. Failed edits
          keep the typed value; use Save / Retry or Revert. Automatic finish
          edits adjust working duration; scheduling logic may move dates.
        </p>
      </PopoverContent>
    </Popover>
  );
}
