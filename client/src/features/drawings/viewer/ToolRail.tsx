/** The tools down the left edge. A group shows the tool last used from it; its corner opens the rest. */
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { Redo2, Undo2 } from "lucide-react";
import { useState } from "react";
import { TOOL_ICONS } from "./chrome";
import { MARK_TOOLS, type Tool, type ToolDef } from "./tools";

const GROUPS: { id: ToolDef["group"]; more: string }[] = [
  { id: "note", more: "More note tools" },
  { id: "shape", more: "More shapes" },
  { id: "line", more: "More line tools" },
  { id: "measure", more: "More measuring tools" },
];
const named = (t: ToolDef) => (t.key ? `${t.label} (${t.key})` : t.label);

function RailButton({
  t,
  on,
  onPick,
  className,
}: {
  t: ToolDef;
  on: boolean;
  onPick: (t: Tool) => void;
  className?: string;
}) {
  const Icon = TOOL_ICONS[t.id];
  return (
    <button
      type="button"
      aria-label={named(t)}
      title={named(t)}
      aria-pressed={on}
      onClick={() => onPick(t.id)}
      className={cn(
        "grid size-9 place-items-center rounded-[4px] text-[var(--ks-solid-ink)]",
        on
          ? "bg-[var(--ks-accent)] text-white"
          : "hover:bg-[var(--ks-graphite-3)]",
        className
      )}
    >
      <Icon className="size-[18px]" />
    </button>
  );
}

export function ToolRail({
  tool,
  canMark,
  onPick,
  onScale,
  focusSheet,
  undo,
  redo,
  canUndo,
  canRedo,
  touch,
}: {
  tool: Tool;
  canMark: boolean;
  onPick: (t: Tool) => void;
  /** opens the scale dialog from the measuring group */
  onScale: () => void;
  /** hands the keyboard back to the drawing after a menu closes */
  focusSheet: () => void;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  /** fingers, not a mouse: each group is one full-size button that opens its list, instead of a tool with a small corner */
  touch: boolean;
}) {
  const [last, setLast] = useState<Record<string, string>>({});
  const now = MARK_TOOLS.find(t => t.id === tool);
  // whatever picked it (a key, the palette), the group shows the tool in use
  if (now && last[now.group] !== now.id)
    setLast({ ...last, [now.group]: now.id });
  const of = (g: ToolDef["group"]) => MARK_TOOLS.filter(t => t.group === g);
  const line = <span className="my-1 h-px w-6 bg-[var(--ks-graphite-3)]" />;
  return (
    <div
      role="toolbar"
      aria-label="Markup tools"
      aria-orientation="vertical"
      className="z-[4] flex w-[46px] flex-none flex-col items-center gap-0.5 overflow-y-auto border-r border-[var(--ks-graphite-3)] bg-[var(--ks-graphite-2)] py-1.5"
    >
      {of("view").map(t => (
        <RailButton key={t.id} t={t} on={tool === t.id} onPick={onPick} />
      ))}
      {canMark && (
        <>
          {line}
          {GROUPS.map(g => {
            const list = of(g.id),
              shown = list.find(t => t.id === last[g.id]) ?? list[0],
              Shown = TOOL_ICONS[shown.id];
            return (
              <div key={g.id} className="relative">
                {!touch && (
                  <RailButton
                    t={shown}
                    on={tool === shown.id}
                    onPick={onPick}
                  />
                )}
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      aria-label={
                        touch && tool === shown.id
                          ? `${g.more}, now ${shown.label}`
                          : g.more
                      }
                      title={g.more}
                      className={
                        touch
                          ? cn(
                              "relative grid size-[44px] place-items-center rounded-[4px] text-[var(--ks-solid-ink)]",
                              tool === shown.id &&
                                "bg-[var(--ks-accent)] text-white"
                            )
                          : "absolute -bottom-0.5 -right-1 grid size-[18px] place-items-end rounded-[4px] p-[4px] hover:bg-[var(--ks-graphite)]"
                      }
                    >
                      {touch && <Shown className="size-[18px]" />}
                      <svg
                        viewBox="0 0 6 6"
                        className={cn(
                          "size-[6px]",
                          touch && "absolute bottom-1 right-1"
                        )}
                        aria-hidden
                      >
                        <path d="M6 0V6H0Z" fill="var(--ks-sidebar-muted)" />
                      </svg>
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    side="right"
                    align="start"
                    sideOffset={10}
                    className="min-w-[210px]"
                    onCloseAutoFocus={e => {
                      e.preventDefault();
                      focusSheet();
                    }}
                  >
                    {list.map(t => {
                      const Icon = TOOL_ICONS[t.id];
                      return (
                        <DropdownMenuItem
                          key={t.id}
                          onSelect={() => onPick(t.id)}
                        >
                          <Icon className="size-4" />
                          {t.label}
                          <DropdownMenuShortcut>{t.key}</DropdownMenuShortcut>
                        </DropdownMenuItem>
                      );
                    })}
                    {g.id === "measure" && (
                      <DropdownMenuItem onSelect={onScale}>
                        <TOOL_ICONS.cal className="size-4" />
                        Set scale…
                      </DropdownMenuItem>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            );
          })}
          {of("stamp").map(t => (
            <RailButton key={t.id} t={t} on={tool === t.id} onPick={onPick} />
          ))}
          {line}
          {[
            {
              label: "Undo (Ctrl+Z)",
              Icon: Undo2,
              run: undo,
              may: canUndo,
            },
            {
              label: "Redo (Ctrl+Y)",
              Icon: Redo2,
              run: redo,
              may: canRedo,
            },
          ].map(({ label, Icon, run, may }) => (
            <button
              key={label}
              type="button"
              aria-label={label}
              title={label}
              disabled={!may}
              onClick={run}
              className="grid size-9 place-items-center rounded-[4px] hover:bg-[var(--ks-graphite-3)] disabled:opacity-35 disabled:hover:bg-transparent"
            >
              <Icon className="size-[18px]" />
            </button>
          ))}
        </>
      )}
    </div>
  );
}
