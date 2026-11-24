import { useState } from "react";
import { ArrowDown, ArrowUp, GripVertical } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { VIEW_COLUMNS } from "@shared/views";
import type { ViewList } from "@shared/prefs";

export function ColumnChooser({
  listKey,
  columns,
  onChange,
  open,
  onOpenChange,
}: {
  listKey: ViewList;
  columns: string[];
  onChange: (ids: string[]) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [dragged, setDragged] = useState<string | null>(null);
  const catalog = VIEW_COLUMNS[listKey];
  const ordered = [
    ...columns,
    ...catalog.map(c => c.id).filter(id => !columns.includes(id)),
  ];
  function move(id: string, to: number) {
    const next = columns.filter(k => k !== id);
    next.splice(Math.max(0, Math.min(to, next.length)), 0, id);
    onChange(next);
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="ks-touch max-h-[85dvh] overflow-y-auto bg-[var(--ks-paper)] sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Visible columns</DialogTitle>
          <DialogDescription>
            Check columns to show them. Drag visible columns or use the arrow
            buttons to change their order. Selection and action cells stay
            pinned.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1">
          {ordered.map(id => {
            const column = catalog.find(c => c.id === id)!;
            const index = columns.indexOf(id),
              visible = index >= 0;
            return (
              <div
                key={id}
                draggable={visible}
                onDragStart={e => {
                  setDragged(id);
                  e.dataTransfer.setData("text/plain", id);
                }}
                onDragEnd={() => setDragged(null)}
                onDragOver={e => {
                  if (visible) e.preventDefault();
                }}
                onDrop={e => {
                  e.preventDefault();
                  if (dragged && visible) move(dragged, index);
                  setDragged(null);
                }}
                className="flex min-h-12 items-center gap-2 border border-[var(--ks-rule)] px-2"
              >
                <GripVertical
                  className="size-4 text-muted-foreground"
                  aria-hidden="true"
                />
                <label className="flex min-h-12 min-w-0 flex-1 items-center gap-2 text-sm">
                  <Checkbox
                    checked={visible}
                    disabled={visible && columns.length === 1}
                    onCheckedChange={checked =>
                      onChange(
                        checked
                          ? [...columns, id]
                          : columns.filter(k => k !== id)
                      )
                    }
                  />
                  {column.label}
                </label>
                <Button
                  variant="ghost"
                  size="icon"
                  disabled={!visible || index === 0}
                  aria-label={`Move ${column.label} up`}
                  onClick={() => move(id, index - 1)}
                >
                  <ArrowUp className="size-4" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  disabled={!visible || index === columns.length - 1}
                  aria-label={`Move ${column.label} down`}
                  onClick={() => move(id, index + 1)}
                >
                  <ArrowDown className="size-4" />
                </Button>
              </div>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
}
