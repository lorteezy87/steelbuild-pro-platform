import { confirmAction } from "@/components/ks/confirmAction";
import { Button } from "@/components/ui/button";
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
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { errMsg } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import {
  createRefusal,
  folderLabel,
  folderName,
  folderPath,
  folderTree,
  moveRefusal,
  nameTaken,
  type Folder,
  type FolderNode,
} from "@shared/documentFolders";
import {
  ChevronRight,
  Folder as FolderIcon,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Home,
  MoreHorizontal,
  Pencil,
  Trash2,
} from "lucide-react";
import {
  useId,
  useMemo,
  useState,
  type DragEvent,
  type ReactNode,
} from "react";
import { toast } from "sonner";

export type FolderRow = Folder & { documents: number; documentsInside: number };
/** What is being dragged or moved: one folder, or some documents. */
export type Moving =
  | { kind: "folder"; id: number }
  | { kind: "documents"; ids: number[] };

const DRAG_TYPE = "application/x-sbp-documents";
export const startDrag = (event: DragEvent, moving: Moving) => {
  event.dataTransfer.setData(DRAG_TYPE, JSON.stringify(moving));
  event.dataTransfer.effectAllowed = "move";
};
const dragged = (event: DragEvent): Moving | null => {
  try {
    const raw = event.dataTransfer.getData(DRAG_TYPE);
    return raw ? (JSON.parse(raw) as Moving) : null;
  } catch {
    return null;
  }
};

/** Folders, and everything that changes them, for one job. */
export function useDocumentFolders(projectId: number) {
  const utils = trpc.useUtils();
  const query = trpc.docFolders.list.useQuery({ projectId });
  const folders = useMemo(() => query.data?.folders ?? [], [query.data]);
  const refresh = () =>
    Promise.all([
      utils.docFolders.list.invalidate({ projectId }),
      utils.collab.documents.invalidate({ projectId }),
      utils.collab.activity.invalidate({ projectId }),
    ]);
  const options = {
    onSuccess: refresh,
    onError: (error: unknown) => {
      toast.error(errMsg(error));
    },
  };
  const create = trpc.docFolders.create.useMutation(options);
  const rename = trpc.docFolders.rename.useMutation(options);
  const moveFolder = trpc.docFolders.move.useMutation(options);
  const remove = trpc.docFolders.remove.useMutation(options);
  const moveDocuments = trpc.docFolders.moveDocuments.useMutation(options);

  /** Move a folder or some documents into a folder (null is the top level). Says what happened. */
  async function move(moving: Moving, to: number | null) {
    const where = folderLabel(folders, to);
    try {
      if (moving.kind === "folder") {
        const refusal = moveRefusal(folders, moving.id, to);
        if (refusal) return void toast.error(refusal);
        const folder = folders.find(f => f.id === moving.id);
        if ((folder?.parentId ?? null) === to) return;
        await moveFolder.mutateAsync({ id: moving.id, parentId: to });
        toast.success(`Moved ${folder?.name ?? "folder"} to ${where}`);
      } else {
        if (!moving.ids.length) return;
        await moveDocuments.mutateAsync({
          projectId,
          documentIds: moving.ids,
          folderId: to,
        });
        toast.success(
          moving.ids.length === 1
            ? `Moved 1 document to ${where}`
            : `Moved ${moving.ids.length} documents to ${where}`
        );
      }
    } catch {
      // The mutation's onError has already said why.
    }
  }

  /** Ask, then remove. Nothing inside is deleted: it moves up a level. */
  async function removeFolder(folder: FolderRow) {
    const up = folderLabel(folders, folder.parentId);
    const inside = folders.filter(f => f.parentId === folder.id).length;
    const contents = [
      folder.documents
        ? `${folder.documents} ${folder.documents === 1 ? "document" : "documents"}`
        : "",
      inside ? `${inside} ${inside === 1 ? "folder" : "folders"}` : "",
    ].filter(Boolean);
    const yes = await confirmAction({
      title: `Remove the folder "${folder.name}"?`,
      body: contents.length
        ? `The ${contents.join(" and ")} in it move to ${up}. No document is deleted.`
        : "The folder is empty. No document is deleted.",
      confirmLabel: "Remove folder",
    });
    if (!yes) return false;
    try {
      await remove.mutateAsync({ id: folder.id });
      toast.success(`Removed folder ${folder.name}`);
      return true;
    } catch {
      return false;
    }
  }

  return {
    query,
    folders,
    topLevelDocuments: query.data?.topLevelDocuments ?? 0,
    create,
    rename,
    move,
    removeFolder,
    busy:
      create.isPending ||
      rename.isPending ||
      moveFolder.isPending ||
      remove.isPending ||
      moveDocuments.isPending,
  };
}
export type DocumentFolders = ReturnType<typeof useDocumentFolders>;

/** Where you are: Documents / Drawings / Erection. Each step is a link and a drop target. */
export function FolderBreadcrumbs({
  folders,
  current,
  onOpen,
  onDrop,
}: {
  folders: Folder[];
  current: number | null;
  onOpen: (id: number | null) => void;
  onDrop?: (moving: Moving, to: number | null) => void;
}) {
  const path = folderPath(folders, current);
  const step = (id: number | null, label: ReactNode, last: boolean) => (
    <DropZone
      key={id ?? "top"}
      onDrop={onDrop ? moving => onDrop(moving, id) : undefined}
      className="rounded"
    >
      {last ? (
        <span aria-current="page" className="px-1 font-semibold">
          {label}
        </span>
      ) : (
        <button
          type="button"
          onClick={() => onOpen(id)}
          className="rounded px-1 text-[var(--ks-accent-ink)] hover:underline"
        >
          {label}
        </button>
      )}
    </DropZone>
  );
  return (
    <nav
      aria-label="Folder path"
      className="flex min-w-0 flex-wrap items-center gap-0.5 text-sm"
    >
      {step(
        null,
        <span className="inline-flex items-center gap-1.5">
          <Home className="size-3.5" aria-hidden />
          Documents
        </span>,
        current === null
      )}
      {path.map((folder, i) => (
        <span key={folder.id} className="inline-flex items-center gap-0.5">
          <ChevronRight
            className="size-3.5 text-muted-foreground"
            aria-hidden
          />
          {step(folder.id, folder.name, i === path.length - 1)}
        </span>
      ))}
    </nav>
  );
}

/** Highlights while something is dragged over it, and hands the drop to its owner. */
export function DropZone({
  onDrop,
  className,
  children,
}: {
  onDrop?: (moving: Moving) => void;
  className?: string;
  children: ReactNode;
}) {
  const [over, setOver] = useState(false);
  if (!onDrop) return <div className={className}>{children}</div>;
  return (
    <div
      className={cn(
        className,
        over &&
          "bg-[var(--ks-accent-soft)] outline-2 outline-[var(--ks-accent)]"
      )}
      onDragOver={event => {
        if (!event.dataTransfer.types.includes(DRAG_TYPE)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={event => {
        setOver(false);
        const moving = dragged(event);
        if (!moving) return;
        event.preventDefault();
        event.stopPropagation();
        onDrop(moving);
      }}
    >
      {children}
    </div>
  );
}

/** The menu on a folder: new subfolder, rename, move, remove. */
export function FolderMenu({
  folder,
  onNew,
  onRename,
  onMove,
  onRemove,
}: {
  folder: Folder;
  onNew: () => void;
  onRename: () => void;
  onMove: () => void;
  onRemove: () => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-7 shrink-0"
          aria-label={`Actions for folder ${folder.name}`}
          onClick={event => event.stopPropagation()}
        >
          <MoreHorizontal className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        onClick={event => event.stopPropagation()}
      >
        <DropdownMenuItem onSelect={onNew}>
          <FolderPlus className="size-4" /> New subfolder
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onRename}>
          <Pencil className="size-4" /> Rename
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onMove}>
          <FolderInput className="size-4" /> Move to
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={onRemove}
          className="text-[var(--ks-red-strong)]"
        >
          <Trash2 className="size-4" /> Remove folder
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The folder tree beside the list, on screens wide enough for it. */
export function FolderTreePane({
  folders,
  topLevelDocuments,
  current,
  editable,
  onOpen,
  onDrop,
  menu,
  onNewTop,
}: {
  folders: FolderRow[];
  topLevelDocuments: number;
  current: number | null;
  editable: boolean;
  onOpen: (id: number | null) => void;
  onDrop: (moving: Moving, to: number | null) => void;
  menu: (folder: FolderRow) => ReactNode;
  onNewTop: () => void;
}) {
  const tree = useMemo(() => folderTree(folders), [folders]);
  const rows = useMemo(() => new Map(folders.map(f => [f.id, f])), [folders]);
  // Closed folders. Everything is open at first; the path to the open folder is always shown.
  const [closed, setClosed] = useState<Set<number>>(new Set());
  const onPath = new Set(folderPath(folders, current).map(f => f.id));
  const render = (node: FolderNode): ReactNode => {
    const open = !closed.has(node.id) || onPath.has(node.id);
    const row = rows.get(node.id)!;
    const selected = current === node.id;
    return (
      <li key={node.id} role="none">
        <DropZone
          onDrop={editable ? moving => onDrop(moving, node.id) : undefined}
          className={cn(
            "group flex items-center gap-0.5 rounded-md pr-1",
            selected
              ? "bg-[var(--ks-accent-soft)] text-[var(--ks-accent-ink)]"
              : "hover:bg-[var(--ks-bone)]"
          )}
        >
          <span style={{ width: (node.depth - 1) * 14 }} aria-hidden />
          {node.children.length ? (
            <button
              type="button"
              aria-label={`${open ? "Collapse" : "Expand"} ${node.name}`}
              aria-expanded={open}
              onClick={() =>
                setClosed(previous => {
                  const next = new Set(previous);
                  if (open) next.add(node.id);
                  else next.delete(node.id);
                  return next;
                })
              }
              className="flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground"
            >
              <ChevronRight
                className={cn("size-3.5", open && "rotate-90")}
                aria-hidden
              />
            </button>
          ) : (
            <span className="size-6 shrink-0" aria-hidden />
          )}
          <button
            type="button"
            role="treeitem"
            aria-selected={selected}
            aria-level={node.depth}
            draggable={editable}
            onDragStart={event =>
              startDrag(event, { kind: "folder", id: node.id })
            }
            onClick={() => onOpen(node.id)}
            className="flex min-w-0 flex-1 items-center gap-2 py-1.5 text-left text-sm"
          >
            {selected ? (
              <FolderOpen className="size-4 shrink-0" aria-hidden />
            ) : (
              <FolderIcon
                className="size-4 shrink-0 text-muted-foreground"
                aria-hidden
              />
            )}
            <span className={cn("truncate", selected && "font-semibold")}>
              {node.name}
            </span>
            <span className="num ml-auto pl-1 text-xs text-muted-foreground">
              {row.documentsInside || ""}
            </span>
          </button>
          {editable && menu(row)}
        </DropZone>
        {open && node.children.length > 0 && (
          <ul role="group">{node.children.map(render)}</ul>
        )}
      </li>
    );
  };
  return (
    <aside
      aria-label="Folders"
      className="hidden w-64 shrink-0 self-start rounded-lg border border-[var(--ks-rule)] bg-[var(--ks-paper)] p-2 lg:block"
    >
      <DropZone
        onDrop={editable ? moving => onDrop(moving, null) : undefined}
        className={cn(
          "flex items-center gap-2 rounded-md px-2",
          current === null
            ? "bg-[var(--ks-accent-soft)] text-[var(--ks-accent-ink)]"
            : "hover:bg-[var(--ks-bone)]"
        )}
      >
        <button
          type="button"
          onClick={() => onOpen(null)}
          aria-current={current === null ? "true" : undefined}
          className="flex min-w-0 flex-1 items-center gap-2 py-1.5 text-left text-sm font-semibold"
        >
          <Home className="size-4 shrink-0" aria-hidden />
          Documents
          <span className="num ml-auto text-xs font-normal text-muted-foreground">
            {topLevelDocuments + folders.reduce((n, f) => n + f.documents, 0) ||
              ""}
          </span>
        </button>
      </DropZone>
      {tree.length > 0 && (
        <ul role="tree" aria-label="Folders" className="mt-1">
          {tree.map(render)}
        </ul>
      )}
      {editable && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onNewTop}
          className="mt-2 w-full justify-start text-muted-foreground"
        >
          <FolderPlus className="size-4" /> New folder
        </Button>
      )}
    </aside>
  );
}

/** Name a new folder, or rename one. Says why a name cannot be used, under the field. */
export function FolderNameDialog({
  mode,
  folders,
  parentId,
  folder,
  busy,
  onClose,
  onSubmit,
}: {
  mode: "new" | "rename";
  folders: Folder[];
  /** New: where it goes. */
  parentId: number | null;
  /** Rename: which folder. */
  folder?: Folder;
  busy: boolean;
  onClose: () => void;
  onSubmit: (name: string) => Promise<unknown>;
}) {
  const [value, setValue] = useState(folder?.name ?? "");
  const [error, setError] = useState<string | null>(null);
  const id = useId();
  const where = folderLabel(
    folders,
    mode === "new" ? parentId : (folder?.parentId ?? null)
  );
  const submit = async () => {
    const cleaned = folderName(value);
    if ("error" in cleaned) return setError(cleaned.error);
    const refusal =
      mode === "new"
        ? createRefusal(folders, parentId, cleaned.name)
        : folder &&
            nameTaken(folders, folder.parentId ?? null, cleaned.name, folder.id)
          ? `A folder named "${cleaned.name}" is already here.`
          : null;
    if (refusal) return setError(refusal);
    try {
      await onSubmit(cleaned.name);
      onClose();
    } catch (failure) {
      setError(errMsg(failure));
    }
  };
  return (
    <Dialog open onOpenChange={open => !open && !busy && onClose()}>
      <DialogContent className="bg-[var(--ks-paper)] sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {mode === "new"
              ? "New folder"
              : `Rename ${folder?.name ?? "folder"}`}
          </DialogTitle>
          <DialogDescription>
            {mode === "new" ? `In ${where}.` : `It stays in ${where}.`}
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={event => {
            event.preventDefault();
            void submit();
          }}
          className="space-y-2"
        >
          <label htmlFor={id} className="label-caps block">
            Folder name
          </label>
          <Input
            id={id}
            autoFocus
            value={value}
            maxLength={120}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-error` : undefined}
            onChange={event => {
              setValue(event.target.value);
              setError(null);
            }}
            placeholder="Erection drawings"
            className="bg-[var(--ks-paper)]"
          />
          {error && (
            <p
              id={`${id}-error`}
              role="alert"
              className="text-xs text-[var(--ks-red-strong)]"
            >
              {error}
            </p>
          )}
          <DialogFooter className="pt-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {mode === "new" ? "Create folder" : "Rename folder"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Pick where a folder or some documents go. Places that are not allowed say why. */
export function MoveDialog({
  moving,
  label,
  folders,
  from,
  busy,
  onClose,
  onMove,
}: {
  moving: Moving;
  /** What is moving, for the title: a folder's name or "3 documents". */
  label: string;
  folders: Folder[];
  /** Where it is now; undefined when the documents come from several folders. */
  from: number | null | undefined;
  busy: boolean;
  onClose: () => void;
  onMove: (to: number | null) => Promise<void>;
}) {
  const [to, setTo] = useState<number | null | undefined>(undefined);
  const tree = useMemo(() => folderTree(folders), [folders]);
  const flat: FolderNode[] = [];
  const walk = (nodes: FolderNode[]) =>
    nodes.forEach(node => {
      flat.push(node);
      walk(node.children);
    });
  walk(tree);
  const refusalFor = (id: number | null) =>
    id === from
      ? "It is already here."
      : moving.kind === "folder"
        ? moveRefusal(folders, moving.id, id)
        : null;
  const option = (id: number | null, name: string, depth: number) => {
    const refusal = refusalFor(id);
    const picked = to === id;
    return (
      <li key={id ?? "top"}>
        <button
          type="button"
          role="radio"
          aria-checked={picked}
          aria-disabled={refusal ? true : undefined}
          onClick={() => (refusal ? toast.error(refusal) : setTo(id))}
          className={cn(
            "flex min-h-10 w-full items-center gap-2 rounded-md px-2 text-left text-sm",
            picked
              ? "bg-[var(--ks-accent-soft)] font-semibold text-[var(--ks-accent-ink)]"
              : refusal
                ? "cursor-not-allowed text-muted-foreground"
                : "hover:bg-[var(--ks-bone)]"
          )}
          style={{ paddingLeft: 8 + depth * 16 }}
        >
          {id === null ? (
            <Home className="size-4 shrink-0" aria-hidden />
          ) : (
            <FolderIcon className="size-4 shrink-0" aria-hidden />
          )}
          <span className="truncate">{name}</span>
          {id === from && (
            <span className="ml-auto text-xs font-normal">Current</span>
          )}
        </button>
      </li>
    );
  };
  return (
    <Dialog open onOpenChange={open => !open && !busy && onClose()}>
      <DialogContent className="bg-[var(--ks-paper)] sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Move {label}</DialogTitle>
          <DialogDescription>
            {from === undefined
              ? "Choose where they go."
              : `Choose where it goes. It is in ${folderLabel(folders, from)} now.`}
          </DialogDescription>
        </DialogHeader>
        <ul
          role="radiogroup"
          aria-label="Destination"
          className="max-h-[50dvh] overflow-y-auto rounded-md border border-[var(--ks-rule)] p-1"
        >
          {option(null, "Documents (top level)", 0)}
          {flat.map(node => option(node.id, node.name, node.depth))}
        </ul>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={busy}
            onClick={async () => {
              if (to === undefined)
                return void toast.error("Choose a destination first.");
              await onMove(to);
              onClose();
            }}
          >
            Move here
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
