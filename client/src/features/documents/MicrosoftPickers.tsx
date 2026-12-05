import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { useConnect, useConnection } from "@/features/connect/Connections";
import { errMsg, fmtDateTime, fmtNum } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import {
  ChevronDown,
  ChevronRight,
  CloudDownload,
  FileText,
  Folder,
  Mail,
  Paperclip,
  Search,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

type Result = { filed: string[]; skipped: { name: string; reason: string }[] };

/** Says what was filed and, by name, what was not and why. */
function report(result: Result, where: string) {
  if (result.filed.length)
    toast.success(
      `Filed ${result.filed.length} ${result.filed.length === 1 ? "document" : "documents"} in ${where}.`
    );
  for (const skipped of result.skipped)
    toast.warning(`${skipped.name} was not filed. ${skipped.reason}`);
  if (!result.filed.length && !result.skipped.length)
    toast.warning("Nothing was filed.");
}

const sizeLabel = (bytes: number) =>
  bytes >= 1024 * 1024
    ? `${fmtNum(bytes / (1024 * 1024), 1)} MB`
    : bytes >= 1024
      ? `${fmtNum(bytes / 1024, 0)} KB`
      : "Under 1 KB";

/**
 * "Add from Microsoft 365" on a job's Documents tab: copy files in from OneDrive, or file an Outlook
 * email. Shown only when the server offers Microsoft 365; asks the person to connect when they have not.
 */
export function AddFromMicrosoft({
  projectId,
  folderId,
  where,
  onFiled,
}: {
  projectId: number;
  /** The folder that is open; new documents go here. */
  folderId: number | null;
  /** That folder's path, for messages. */
  where: string;
  onFiled: () => void;
}) {
  const { available, connected } = useConnection("microsoft");
  const { connect, busy } = useConnect();
  const [open, setOpen] = useState<"drive" | "mail" | null>(null);
  if (!available) return null;
  const pick = (which: "drive" | "mail") => {
    if (connected) return setOpen(which);
    void connect(
      "microsoft",
      `${window.location.pathname}${window.location.search}`
    );
  };
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" variant="outline" disabled={busy}>
            <CloudDownload className="size-3.5" />
            Add from Microsoft 365
            <ChevronDown className="size-3.5" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => pick("drive")}>
            <Folder className="size-4" /> Copy files from OneDrive
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => pick("mail")}>
            <Mail className="size-4" /> File an Outlook email
          </DropdownMenuItem>
          {!connected && (
            <p className="max-w-56 px-2 py-1.5 text-xs text-muted-foreground">
              Either choice takes you to Microsoft to sign in first.
            </p>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {open === "drive" && (
        <OneDrivePicker
          projectId={projectId}
          folderId={folderId}
          where={where}
          onClose={() => setOpen(null)}
          onFiled={onFiled}
        />
      )}
      {open === "mail" && (
        <OutlookPicker
          projectId={projectId}
          folderId={folderId}
          where={where}
          onClose={() => setOpen(null)}
          onFiled={onFiled}
        />
      )}
    </>
  );
}

type PickerProps = {
  projectId: number;
  folderId: number | null;
  where: string;
  onClose: () => void;
  onFiled: () => void;
};

function OneDrivePicker({
  projectId,
  folderId,
  where,
  onClose,
  onFiled,
}: PickerProps) {
  // The path walked so far; the last entry is the folder being shown.
  const [path, setPath] = useState<{ id: string; name: string }[]>([]);
  const [picked, setPicked] = useState<Map<string, string>>(new Map());
  const here = path[path.length - 1]?.id ?? null;
  const list = trpc.microsoft.driveList.useQuery(
    { folderId: here },
    { retry: false }
  );
  const copy = trpc.microsoft.driveImport.useMutation({
    onSuccess: result => {
      report(result, where);
      onFiled();
      onClose();
    },
    onError: e => toast.error(errMsg(e)),
  });
  const toggle = (id: string, name: string) =>
    setPicked(previous => {
      const next = new Map(previous);
      if (next.has(id)) next.delete(id);
      else next.set(id, name);
      return next;
    });
  return (
    <Dialog open onOpenChange={o => !o && !copy.isPending && onClose()}>
      <DialogContent className="bg-[var(--ks-paper)] sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Copy files from OneDrive</DialogTitle>
          <DialogDescription>
            Copies go in {where}. Your OneDrive files are not changed. Maximum
            25 MB per file, 20 files at a time.
          </DialogDescription>
        </DialogHeader>
        <nav
          aria-label="OneDrive folder path"
          className="flex flex-wrap items-center gap-0.5 text-sm"
        >
          <button
            type="button"
            onClick={() => setPath([])}
            className="rounded px-1 text-[var(--ks-accent-ink)] hover:underline"
          >
            OneDrive
          </button>
          {path.map((step, i) => (
            <span key={step.id} className="inline-flex items-center gap-0.5">
              <ChevronRight
                className="size-3.5 text-muted-foreground"
                aria-hidden
              />
              <button
                type="button"
                onClick={() => setPath(path.slice(0, i + 1))}
                className="rounded px-1 text-[var(--ks-accent-ink)] hover:underline"
              >
                {step.name}
              </button>
            </span>
          ))}
        </nav>
        <div className="max-h-[50dvh] min-h-40 overflow-y-auto rounded-md border border-[var(--ks-rule)]">
          {list.isLoading ? (
            <p className="p-4 text-sm text-muted-foreground">
              Reading OneDrive…
            </p>
          ) : list.error ? (
            <p role="alert" className="p-4 text-sm text-[var(--ks-red-strong)]">
              {errMsg(list.error)}
            </p>
          ) : !list.data?.items.length ? (
            <p className="p-4 text-sm text-muted-foreground">
              This folder is empty.
            </p>
          ) : (
            <ul className="divide-y divide-[var(--ks-rule-soft)]">
              {list.data.items.map(item =>
                item.isFolder ? (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() =>
                        setPath([...path, { id: item.id, name: item.name }])
                      }
                      className="flex min-h-11 w-full items-center gap-2 px-3 text-left text-sm hover:bg-[var(--ks-bone)]"
                    >
                      <Folder
                        className="size-4 shrink-0 text-[var(--ks-accent)]"
                        aria-hidden
                      />
                      <span className="truncate font-medium">{item.name}</span>
                      <ChevronRight
                        className="ml-auto size-4 text-muted-foreground"
                        aria-hidden
                      />
                    </button>
                  </li>
                ) : (
                  <li key={item.id}>
                    <label
                      className={`flex min-h-11 items-center gap-2 px-3 text-sm ${item.tooLarge ? "text-muted-foreground" : "cursor-pointer hover:bg-[var(--ks-bone)]"}`}
                    >
                      <Checkbox
                        checked={picked.has(item.id)}
                        disabled={item.tooLarge}
                        onCheckedChange={() => toggle(item.id, item.name)}
                      />
                      <FileText
                        className="size-4 shrink-0 text-muted-foreground"
                        aria-hidden
                      />
                      <span className="min-w-0 flex-1 truncate">
                        {item.name}
                      </span>
                      <span className="num shrink-0 text-xs text-muted-foreground">
                        {item.tooLarge
                          ? "Over 25 MB"
                          : sizeLabel(item.size ?? 0)}
                      </span>
                    </label>
                  </li>
                )
              )}
            </ul>
          )}
        </div>
        <DialogFooter className="items-center gap-2 sm:justify-between">
          <span className="num text-xs text-muted-foreground">
            {picked.size} selected
          </span>
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="button"
              disabled={copy.isPending}
              onClick={() => {
                if (!picked.size)
                  return void toast.error("Tick the files to copy first.");
                if (picked.size > 20)
                  return void toast.error("Copy 20 files or fewer at a time.");
                copy.mutate({
                  projectId,
                  folderId,
                  itemIds: [...picked.keys()],
                });
              }}
            >
              {copy.isPending ? "Copying…" : "Copy to job"}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function OutlookPicker({
  projectId,
  folderId,
  where,
  onClose,
  onFiled,
}: PickerProps) {
  const [typed, setTyped] = useState("");
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [withAttachments, setWithAttachments] = useState(true);
  const list = trpc.microsoft.mailSearch.useQuery({ query }, { retry: false });
  const file = trpc.microsoft.mailFile.useMutation({
    onSuccess: result => {
      report(result, where);
      onFiled();
      onClose();
    },
    onError: e => toast.error(errMsg(e)),
  });
  return (
    <Dialog open onOpenChange={o => !o && !file.isPending && onClose()}>
      <DialogContent className="bg-[var(--ks-paper)] sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>File an Outlook email</DialogTitle>
          <DialogDescription>
            The email is saved in {where} under Correspondence. Your mailbox is
            not changed, and nothing is read beyond what is listed here.
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={event => {
            event.preventDefault();
            setPicked(null);
            setQuery(typed.trim());
          }}
          className="flex gap-2"
        >
          <label className="relative block flex-1">
            <span className="sr-only">Search your mail</span>
            <Search
              aria-hidden
              className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              value={typed}
              onChange={event => setTyped(event.target.value)}
              placeholder="Search your mail"
              maxLength={200}
              className="bg-[var(--ks-paper)] pl-8"
            />
          </label>
          <Button type="submit" variant="outline">
            Search mail
          </Button>
        </form>
        <div className="max-h-[45dvh] min-h-40 overflow-y-auto rounded-md border border-[var(--ks-rule)]">
          {list.isLoading ? (
            <p className="p-4 text-sm text-muted-foreground">Reading mail…</p>
          ) : list.error ? (
            <p role="alert" className="p-4 text-sm text-[var(--ks-red-strong)]">
              {errMsg(list.error)}
            </p>
          ) : !list.data?.messages.length ? (
            <p className="p-4 text-sm text-muted-foreground">
              {query
                ? `No mail matches "${query}".`
                : "No recent mail was found."}
            </p>
          ) : (
            <ul
              role="radiogroup"
              aria-label="Emails"
              className="divide-y divide-[var(--ks-rule-soft)]"
            >
              {list.data.messages.map(message => (
                <li key={message.id}>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={picked === message.id}
                    onClick={() => setPicked(message.id)}
                    className={`block w-full px-3 py-2 text-left ${picked === message.id ? "bg-[var(--ks-accent-soft)]" : "hover:bg-[var(--ks-bone)]"}`}
                  >
                    <span className="flex items-center gap-2 text-sm font-medium">
                      <span className="min-w-0 flex-1 truncate">
                        {message.subject}
                      </span>
                      {message.hasAttachments && (
                        <Paperclip
                          className="size-3.5 shrink-0 text-muted-foreground"
                          aria-label="Has attachments"
                        />
                      )}
                    </span>
                    <span className="flex gap-2 text-xs text-muted-foreground">
                      <span className="min-w-0 flex-1 truncate">
                        {message.from}
                      </span>
                      <span className="num shrink-0">
                        {fmtDateTime(message.receivedAt)}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <label className="flex items-center gap-2 text-sm">
          <Checkbox
            checked={withAttachments}
            onCheckedChange={value => setWithAttachments(value === true)}
          />
          File its attachments as separate documents
        </label>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={file.isPending}
            onClick={() => {
              if (!picked) return void toast.error("Choose an email first.");
              file.mutate({
                projectId,
                folderId,
                messageId: picked,
                withAttachments,
              });
            }}
          >
            {file.isPending ? "Filing…" : "File email"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
