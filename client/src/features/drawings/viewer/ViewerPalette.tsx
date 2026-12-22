/** Ctrl+K: every tool, action and sheet by name. */
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@/components/ui/command";
import { FileText } from "lucide-react";
import { TOOL_ICONS } from "./chrome";
import { MARK_TOOLS, type Tool } from "./tools";

export type PaletteAction = { label: string; key?: string; run: () => void };

export function ViewerPalette({
  open,
  onOpenChange,
  canMark,
  onTool,
  actions,
  sheets,
  onSheet,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canMark: boolean;
  onTool: (t: Tool) => void;
  actions: PaletteAction[];
  sheets: { id: number; sheetNumber: string; title: string | null }[];
  onSheet: (id: number) => void;
}) {
  const go = (run: () => void) => () => {
    onOpenChange(false);
    run();
  };
  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Find a tool or sheet"
      description="Type a tool, an action or a sheet number"
    >
      <CommandInput placeholder="Type a tool, an action or a sheet number" />
      <CommandList className="max-h-[50vh]">
        <CommandEmpty>Nothing matches.</CommandEmpty>
        <CommandGroup heading="Tools">
          {MARK_TOOLS.filter(t => canMark || t.group === "view").map(t => {
            const Icon = TOOL_ICONS[t.id];
            return (
              <CommandItem
                key={t.id}
                value={`tool ${t.label}`}
                onSelect={go(() => onTool(t.id))}
              >
                <Icon />
                {t.label}
                <CommandShortcut>{t.key}</CommandShortcut>
              </CommandItem>
            );
          })}
        </CommandGroup>
        <CommandGroup heading="Actions">
          {actions.map(a => (
            <CommandItem
              key={a.label}
              value={`action ${a.label}`}
              onSelect={go(a.run)}
            >
              {a.label}
              {a.key && <CommandShortcut>{a.key}</CommandShortcut>}
            </CommandItem>
          ))}
        </CommandGroup>
        <CommandGroup heading="Sheets">
          {sheets.map(s => (
            <CommandItem
              key={s.id}
              value={`sheet ${s.sheetNumber} ${s.title ?? ""} ${s.id}`}
              onSelect={go(() => onSheet(s.id))}
            >
              <FileText />
              <span className="num font-semibold">{s.sheetNumber}</span>
              <span className="truncate">{s.title}</span>
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}
