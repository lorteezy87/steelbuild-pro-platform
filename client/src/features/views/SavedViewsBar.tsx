import { useState } from "react";
import { Columns3, SlidersHorizontal } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SimpleSelect } from "@/components/ks/Controls";
import { trpc } from "@/lib/trpc";
import { errMsg } from "@/lib/format";
import { VIEW_COLUMNS, VIEW_GROUPS } from "@shared/views";
import { ColumnChooser } from "./ColumnChooser";
import type { SavedViewsController } from "./useSavedViews";

export function SavedViewsBar({
  view,
  flatOnly = false,
  disabled = false,
}: {
  view: SavedViewsController;
  flatOnly?: boolean;
  disabled?: boolean;
}) {
  const [columnsOpen, setColumnsOpen] = useState(false);
  const [nameDialog, setNameDialog] = useState<"new" | "rename" | null>(null);
  const [name, setName] = useState("");
  const [deleting, setDeleting] = useState(false);
  const utils = trpc.useUtils();
  const save = trpc.views.save.useMutation();
  const remove = trpc.views.remove.useMutation();
  const selected = view.selected;
  const writable = !!selected?.canEdit;
  const busy = disabled || save.isPending || remove.isPending;
  const tree = flatOnly && view.config.filters.mode !== "flat";
  async function persist(
    mode: "new" | "update" | "rename" | "share",
    newName?: string
  ) {
    if (mode !== "new" && !writable) return;
    try {
      const result = await save.mutateAsync({
        id: mode === "new" ? undefined : selected!.id,
        listKey: view.listKey,
        name: newName ?? selected!.name,
        config:
          mode === "rename" || mode === "share"
            ? selected!.config
            : view.config,
        isShared:
          mode === "share"
            ? !selected!.isShared
            : mode === "new"
              ? false
              : selected!.isShared,
      });
      await utils.views.list.invalidate({ listKey: view.listKey });
      view.accept(result.id);
      setNameDialog(null);
      toast.success(
        mode === "share"
          ? selected!.isShared
            ? "View is private."
            : "View shared with everyone."
          : "View saved."
      );
    } catch (e) {
      toast.error(errMsg(e));
    }
  }
  const action = (fn: () => Promise<unknown>) => {
    void fn().catch(e => toast.error(errMsg(e)));
  };
  const openName = (mode: "new" | "rename") => {
    setName(mode === "rename" ? (selected?.name ?? "") : "");
    setNameDialog(mode);
  };
  const selector = (
    <>
      <DropdownMenuLabel>My views</DropdownMenuLabel>
      <DropdownMenuItem onSelect={() => view.select(null)}>
        Built-in default{view.selectedId == null ? " · Selected" : ""}
      </DropdownMenuItem>
      {(view.query.data ?? [])
        .filter(v => v.mine)
        .map(v => (
          <DropdownMenuItem key={v.id} onSelect={() => view.select(v.id)}>
            {v.name}
            {v.id === view.defaultId ? " · Default" : ""}
            {v.id === view.selectedId ? " · Selected" : ""}
            {v.isShared ? " · Shared" : ""}
          </DropdownMenuItem>
        ))}
      <DropdownMenuSeparator />
      <DropdownMenuLabel>Shared with me</DropdownMenuLabel>
      {(view.query.data ?? [])
        .filter(v => !v.mine)
        .map(v => (
          <DropdownMenuItem key={v.id} onSelect={() => view.select(v.id)}>
            <span>
              {v.name}
              <span className="block text-xs text-muted-foreground">
                {v.ownerName}
                {v.readOnly ? " · Read-only" : " · Admin editable"}
              </span>
            </span>
          </DropdownMenuItem>
        ))}
      {view.query.isLoading && (
        <DropdownMenuItem disabled>Loading views…</DropdownMenuItem>
      )}
      {view.query.error && (
        <DropdownMenuItem onSelect={() => void view.query.refetch()}>
          Could not load views · Retry
        </DropdownMenuItem>
      )}
      <DropdownMenuSeparator />
      <DropdownMenuItem disabled={busy} onSelect={() => openName("new")}>
        Save as new
      </DropdownMenuItem>
      <DropdownMenuItem
        disabled={busy || !writable}
        onSelect={() => void persist("update")}
      >
        Update current
      </DropdownMenuItem>
      <DropdownMenuItem
        disabled={busy || !writable}
        onSelect={() => openName("rename")}
      >
        Rename
      </DropdownMenuItem>
      <DropdownMenuItem
        disabled={busy || !writable}
        onSelect={() => void persist("share")}
      >
        {selected?.isShared ? "Make private" : "Share with everyone"}
      </DropdownMenuItem>
      <DropdownMenuItem
        disabled={busy || !selected}
        onSelect={() => action(() => view.setDefault(selected!.id))}
      >
        Set as default
      </DropdownMenuItem>
      <DropdownMenuItem
        disabled={busy || !view.defaultId}
        onSelect={() => action(() => view.setDefault(null))}
      >
        Clear default
      </DropdownMenuItem>
      <DropdownMenuItem
        disabled={busy || !writable}
        onSelect={() => setDeleting(true)}
      >
        Delete
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={() => setColumnsOpen(true)}>
        Columns…
      </DropdownMenuItem>
      <DropdownMenuItem disabled={busy} onSelect={view.reset}>
        Reset to default
      </DropdownMenuItem>
    </>
  );
  const layoutControls = (
    <>
      <div className="w-36">
        <SimpleSelect
          value={view.config.groupBy ?? null}
          onChange={v => view.setGroup(v ?? undefined)}
          options={VIEW_GROUPS(view.listKey).map(c => ({
            value: c.id,
            label: `Group: ${c.label}`,
          }))}
          allowNone
          noneLabel="No grouping"
          size="sm"
          disabled={busy || tree}
        />
      </div>
      <div className="w-36">
        <SimpleSelect
          value={view.config.sort?.field ?? null}
          onChange={v =>
            view.setSort(
              v ? { field: v, dir: view.config.sort?.dir ?? "asc" } : undefined
            )
          }
          options={VIEW_COLUMNS[view.listKey]
            .filter(c => c.sortable)
            .map(c => ({ value: c.id, label: `Sort: ${c.label}` }))}
          allowNone
          noneLabel="Original order"
          size="sm"
          disabled={busy || tree}
        />
      </div>
      {view.config.sort && (
        <Button
          size="sm"
          variant="ghost"
          disabled={busy || tree}
          onClick={() =>
            view.setSort({
              ...view.config.sort!,
              dir: view.config.sort!.dir === "asc" ? "desc" : "asc",
            })
          }
        >
          {view.config.sort.dir === "asc" ? "Ascending" : "Descending"}
        </Button>
      )}
    </>
  );
  return (
    <div
      className="flex max-w-full flex-wrap items-center gap-2"
      role="group"
      aria-label="Saved list views"
    >
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" variant="outline" disabled={busy}>
            <SlidersHorizontal className="size-3.5" />
            <span className="sm:hidden">View</span>
            <span className="hidden max-w-40 truncate sm:inline">
              Views · {selected?.name ?? "Default"}
            </span>
            {view.modified && (
              <span className="text-xs text-[var(--ks-accent-ink)]">
                Modified
              </span>
            )}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          className="ks-touch max-h-[80dvh] w-72 overflow-y-auto max-sm:[&_[role=menuitem]]:min-h-12"
        >
          {selector}
          <div className="flex flex-wrap gap-2 px-2 py-2 sm:hidden">
            {layoutControls}
          </div>
        </DropdownMenuContent>
      </DropdownMenu>
      <div className="hidden flex-wrap items-center gap-2 sm:flex">
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => setColumnsOpen(true)}
        >
          <Columns3 className="size-3.5" />
          Columns
        </Button>
        {layoutControls}
        {view.modified && (
          <Button
            size="sm"
            variant="ghost"
            onClick={view.reset}
            disabled={busy}
          >
            Reset
          </Button>
        )}
      </div>
      {flatOnly && (
        <span className="text-[11px] text-muted-foreground">
          Tree keeps WBS order; sort and group in flat mode.
        </span>
      )}
      <ColumnChooser
        listKey={view.listKey}
        columns={view.config.columns}
        onChange={view.setColumns}
        open={columnsOpen}
        onOpenChange={setColumnsOpen}
      />
      <Dialog
        open={nameDialog !== null}
        onOpenChange={o => !o && setNameDialog(null)}
      >
        <DialogContent className="ks-touch bg-[var(--ks-paper)] sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {nameDialog === "rename" ? "Rename view" : "Save as new view"}
            </DialogTitle>
            <DialogDescription>
              A new view is private until you share it. Views store list layout
              and filters, never job data.
            </DialogDescription>
          </DialogHeader>
          <Input
            aria-label="View name"
            maxLength={120}
            autoFocus
            value={name}
            onChange={e => setName(e.target.value)}
            onKeyDown={e => {
              if (e.key === "Enter" && name.trim() && !busy)
                void persist(nameDialog!, name.trim());
            }}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setNameDialog(null)}>
              Cancel
            </Button>
            <Button
              disabled={busy || !name.trim()}
              onClick={() => void persist(nameDialog!, name.trim())}
            >
              Save view
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={deleting} onOpenChange={setDeleting}>
        <DialogContent className="ks-touch bg-[var(--ks-paper)] sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Delete view?</DialogTitle>
            <DialogDescription>
              This deletes {selected?.name ?? "the view"} for everyone it is
              shared with. List data is unchanged.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleting(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={busy || !writable}
              onClick={() =>
                action(async () => {
                  const id = selected!.id;
                  await remove.mutateAsync({ id });
                  await utils.views.list.invalidate({ listKey: view.listKey });
                  setDeleting(false);
                  toast.success("View deleted.");
                  if (view.defaultId === id) await view.setDefault(null);
                })
              }
            >
              Delete view
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
