import { AddFromMicrosoft } from "@/features/documents/MicrosoftPickers";
import { FILE_TAB } from "@/lib/links";
import { CardTable } from "@/components/ks/CardTable";
import { useEffect, useState } from "react";
import {
  Upload,
  FileText,
  ExternalLink,
  Download,
  Trash2,
  History,
  Pencil,
  Search,
  FolderPlus,
  FolderInput,
  Folder as FolderIcon,
} from "lucide-react";
import {
  DropZone,
  FolderBreadcrumbs,
  FolderMenu,
  FolderNameDialog,
  FolderTreePane,
  MoveDialog,
  startDrag,
  useDocumentFolders,
  type FolderRow,
  type Moving,
} from "@/features/documents/FolderBrowser";
import { folderLabel } from "@shared/documentFolders";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { errMsg, fileToBase64, fmtDateTime, fmtNum } from "@/lib/format";
import { DOCUMENT_CATEGORIES } from "@shared/domain";
import { useJob, useSearchParam } from "./JobContext";
import {
  Panel,
  Field,
  Loading,
  ErrorState,
  EmptyState,
} from "@/components/ks/Layout";
import {
  RecordDrawer,
  SimpleSelect,
  ConfirmButton,
} from "@/components/ks/Controls";
import { Pill } from "@/components/ks/Status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

const MAX_BYTES = 25 * 1024 * 1024;
const categoryLabel = (key: string) =>
  DOCUMENT_CATEGORIES[key as keyof typeof DOCUMENT_CATEGORIES] ?? key;
const sizeLabel = (bytes: number) =>
  bytes >= 1024 * 1024
    ? `${fmtNum(bytes / (1024 * 1024), 1)} MB`
    : `${fmtNum(bytes / 1024, 1)} KB`;
export default function Documents() {
  const { projectId, can } = useJob();
  const utils = trpc.useUtils();
  const documentParam = useSearchParam("document");
  const docParam = useSearchParam("doc");
  const deepLink = docParam ?? documentParam;
  const [selected, setSelected] = useState<number | null>(null);
  const [mode, setMode] = useState<"detail" | "new" | "revision" | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const folderParam = useSearchParam("folder");
  const [folderId, setFolderId] = useState<number | null>(
    folderParam && /^\d+$/.test(folderParam) ? Number(folderParam) : null
  );
  const [checked, setChecked] = useState<Set<number>>(new Set());
  const [naming, setNaming] = useState<
    | { mode: "new"; parentId: number | null }
    | { mode: "rename"; folder: FolderRow }
    | null
  >(null);
  const [moving, setMoving] = useState<{
    moving: Moving;
    label: string;
    from: number | null | undefined;
  } | null>(null);
  const [name, setName] = useState("");
  const [category, setCategory] = useState<string>("other");
  const [sheet, setSheet] = useState("");
  const [revision, setRevision] = useState("0");
  const [notes, setNotes] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [reading, setReading] = useState(false);
  const [editingMeta, setEditingMeta] = useState(false);
  useEffect(() => {
    const id = deepLink ? Number(deepLink) : null;
    const validId =
      id != null && Number.isSafeInteger(id) && id > 0 ? id : null;
    setSelected(validId);
    setMode(validId ? "detail" : null);
    setEditingMeta(false);
    setFile(null);
  }, [deepLink, projectId]);
  const q = trpc.collab.documents.useQuery({ projectId });
  const fs = useDocumentFolders(projectId);
  const known = new Set(fs.folders.map(f => f.id));
  // A folder that has gone (removed in another tab) drops back to the top level.
  const current = folderId != null && known.has(folderId) ? folderId : null;
  /** New uploads land in the folder that is open. */
  const uploadFolder = current;
  const doc = q.data?.find(d => d.id === selected);
  const allowed = can("document.upload");
  const invalidate = async () => {
    await Promise.all([
      utils.docFolders.list.invalidate({ projectId }),
      utils.collab.documents.invalidate({ projectId }),
      utils.collab.activity.invalidate({ projectId }),
      utils.projects.get.invalidate({ id: projectId }),
    ]);
  };
  const upload = trpc.collab.upload.useMutation({
    onSuccess: async r => {
      await invalidate();
      setSelected(r.id);
      setMode("detail");
      setFile(null);
      setEditingMeta(false);
      toast.success("Document uploaded");
    },
    onError: e => toast.error(errMsg(e)),
  });
  const update = trpc.collab.updateDocument.useMutation({
    onSuccess: async () => {
      await invalidate();
      setEditingMeta(false);
      toast.success("Document updated");
    },
    onError: e => toast.error(errMsg(e)),
  });
  const remove = trpc.collab.removeDocument.useMutation({
    onSuccess: async () => {
      await invalidate();
      setMode(null);
      setSelected(null);
      toast.success("Document removed");
    },
    onError: e => toast.error(errMsg(e)),
  });
  const openNew = () => {
    setSelected(null);
    setName("");
    setCategory(categoryFilter ?? "other");
    setSheet("");
    setRevision("0");
    setNotes("");
    setFile(null);
    setMode("new");
    setEditingMeta(false);
  };
  const openDocument = (id: number) => {
    setSelected(id);
    setMode("detail");
    setEditingMeta(false);
  };
  const startRevision = () => {
    if (!doc) return;
    setName(doc.name);
    setCategory(doc.category);
    setSheet(doc.sheetNumber ?? "");
    setRevision("");
    setNotes("");
    setFile(null);
    setMode("revision");
  };
  const submitUpload = async () => {
    if (!file || !revision.trim() || (mode === "new" && !name.trim())) return;
    if (file.size > MAX_BYTES) {
      toast.error("File is larger than 25 MB");
      return;
    }
    if (
      mode === "revision" &&
      doc?.versions.some(v => v.revision === revision.trim())
    ) {
      toast.error("This revision already exists. Use the next revision.");
      return;
    }
    let base64: string;
    setReading(true);
    try {
      base64 = await fileToBase64(file);
    } catch (e) {
      toast.error(errMsg(e));
      setReading(false);
      return;
    }
    try {
      await upload.mutateAsync({
        projectId,
        documentId: mode === "revision" ? (selected ?? undefined) : undefined,
        name: name.trim(),
        category,
        sheetNumber: sheet.trim() || null,
        revision: revision.trim(),
        notes: notes.trim() || null,
        folderId: mode === "new" ? uploadFolder : undefined,
        file: {
          fileName: file.name,
          mimeType: file.type || "application/octet-stream",
          base64,
        },
      });
    } catch {
      // The mutation onError already reports server failures.
    } finally {
      setReading(false);
    }
  };
  const placeOf = (d: { folderId: number | null }) =>
    d.folderId != null && known.has(d.folderId) ? d.folderId : null;
  const searching = search.trim().length > 0;
  const needle = search.trim().toLowerCase();
  // Searching looks through every folder; otherwise the list is the open folder.
  const rows = (q.data ?? []).filter(
    d =>
      (!categoryFilter || d.category === categoryFilter) &&
      (searching
        ? `${d.name} ${d.sheetNumber ?? ""} ${d.latest?.fileName ?? ""}`
            .toLowerCase()
            .includes(needle)
        : placeOf(d) === current)
  );
  const byName = new Intl.Collator("en-US", {
    numeric: true,
    sensitivity: "base",
  });
  const subfolders = fs.folders
    .filter(f =>
      searching
        ? f.name.toLowerCase().includes(needle)
        : (f.parentId ?? null) === current
    )
    .sort((a, b) => byName.compare(a.name, b.name));
  const picked = rows.filter(d => checked.has(d.id)).map(d => d.id);
  const openFolder = (id: number | null) => {
    setFolderId(id);
    setChecked(new Set());
    setSearch("");
  };
  const busy = reading || upload.isPending;
  const folderMenu = (folder: FolderRow) => (
    <FolderMenu
      folder={folder}
      onNew={() => setNaming({ mode: "new", parentId: folder.id })}
      onRename={() => setNaming({ mode: "rename", folder })}
      onMove={() =>
        setMoving({
          moving: { kind: "folder", id: folder.id },
          label: folder.name,
          from: folder.parentId ?? null,
        })
      }
      onRemove={async () => {
        if ((await fs.removeFolder(folder)) && current === folder.id)
          openFolder(folder.parentId ?? null);
      }}
    />
  );
  const empty = !rows.length && !subfolders.length;
  return (
    <div className="space-y-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold">Job documents</h2>
          <p className="text-xs text-muted-foreground">
            File documents in folders. Each document keeps every revision.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <label className="relative block w-full sm:w-56">
            <span className="sr-only">Search documents</span>
            <Search
              aria-hidden
              className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search all folders"
              className="w-full bg-[var(--ks-paper)] pl-8"
            />
          </label>
          <div className="w-48">
            <SimpleSelect
              value={categoryFilter}
              onChange={setCategoryFilter}
              allowNone
              noneLabel="All categories"
              options={DOCUMENT_CATEGORIES}
            />
          </div>
          {allowed && (
            <>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setNaming({ mode: "new", parentId: current })}
              >
                <FolderPlus className="size-3.5" />
                New folder
              </Button>
              <AddFromMicrosoft
                projectId={projectId}
                folderId={current}
                where={folderLabel(fs.folders, current)}
                onFiled={() => void invalidate()}
              />
              <Button size="sm" onClick={openNew}>
                <Upload className="size-3.5" />
                Upload document
              </Button>
            </>
          )}
        </div>
      </div>
      <div className="flex items-start gap-4">
        <FolderTreePane
          folders={fs.folders}
          topLevelDocuments={fs.topLevelDocuments}
          current={searching ? null : current}
          editable={allowed}
          onOpen={openFolder}
          onDrop={(moving, to) => void fs.move(moving, to)}
          menu={folderMenu}
          onNewTop={() => setNaming({ mode: "new", parentId: null })}
        />
        <div className="min-w-0 flex-1 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {searching ? (
              <p className="text-sm">
                {rows.length} {rows.length === 1 ? "document" : "documents"} and{" "}
                {subfolders.length}{" "}
                {subfolders.length === 1 ? "folder" : "folders"} match "
                {search.trim()}" in all folders.
              </p>
            ) : (
              <FolderBreadcrumbs
                folders={fs.folders}
                current={current}
                onOpen={openFolder}
                onDrop={
                  allowed ? (moving, to) => void fs.move(moving, to) : undefined
                }
              />
            )}
            {allowed && picked.length > 0 && (
              <div className="flex items-center gap-2">
                <span className="num text-xs text-muted-foreground">
                  {picked.length} selected
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    setMoving({
                      moving: { kind: "documents", ids: picked },
                      label:
                        picked.length === 1
                          ? "1 document"
                          : `${picked.length} documents`,
                      from: searching ? undefined : current,
                    })
                  }
                >
                  <FolderInput className="size-3.5" />
                  Move to
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setChecked(new Set())}
                >
                  Clear selection
                </Button>
              </div>
            )}
          </div>
          {q.isLoading || fs.query.isLoading ? (
            <Loading />
          ) : q.error || fs.query.error ? (
            <ErrorState error={(q.error ?? fs.query.error)!} />
          ) : empty ? (
            <Panel>
              <EmptyState
                icon={<FileText className="size-6" />}
                title={
                  searching || categoryFilter
                    ? "No documents match"
                    : current === null
                      ? "No documents on this job yet"
                      : "This folder is empty"
                }
                body={
                  searching || categoryFilter
                    ? "Nothing in any folder matches the search and category."
                    : allowed
                      ? "Upload drawings, delivery tickets, photos or correspondence here, or make folders to file them in. Maximum 25 MB per file."
                      : "The job team has not filed anything here."
                }
                action={
                  searching || categoryFilter ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setSearch("");
                        setCategoryFilter(null);
                      }}
                    >
                      Clear all filters
                    </Button>
                  ) : (
                    allowed && (
                      <div className="flex flex-wrap justify-center gap-2">
                        <Button size="sm" onClick={openNew}>
                          Upload document
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            setNaming({ mode: "new", parentId: current })
                          }
                        >
                          New folder
                        </Button>
                      </div>
                    )
                  )
                }
              />
            </Panel>
          ) : (
            <Panel>
              <div className="overflow-auto">
                <CardTable data-documents>
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Category</th>
                      <th>Revision</th>
                      <th>Uploaded by</th>
                      <th>Uploaded at</th>
                      <th className="text-right">Size</th>
                      <th className="text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {subfolders.map(f => (
                      <tr
                        key={`f${f.id}`}
                        data-folder={f.name}
                        className="cursor-pointer"
                        draggable={allowed}
                        onDragStart={e =>
                          startDrag(e, { kind: "folder", id: f.id })
                        }
                        onClick={() => openFolder(f.id)}
                      >
                        <td colSpan={7} className="p-0">
                          <DropZone
                            onDrop={
                              allowed
                                ? moving => void fs.move(moving, f.id)
                                : undefined
                            }
                            className="flex items-center gap-2 px-3 py-2"
                          >
                            <FolderIcon
                              className="size-4 shrink-0 text-[var(--ks-accent)]"
                              aria-hidden
                            />
                            <button
                              type="button"
                              onClick={e => {
                                e.stopPropagation();
                                openFolder(f.id);
                              }}
                              className="min-w-0 truncate text-left font-medium hover:underline"
                            >
                              {f.name}
                            </button>
                            <span className="num text-xs text-muted-foreground">
                              {searching
                                ? `in ${folderLabel(fs.folders, f.parentId)}`
                                : `${f.documentsInside} ${f.documentsInside === 1 ? "document" : "documents"}`}
                            </span>
                            <span className="ml-auto">
                              {allowed && folderMenu(f)}
                            </span>
                          </DropZone>
                        </td>
                      </tr>
                    ))}
                    {rows.map(d => (
                      <tr
                        key={d.id}
                        data-document={d.name}
                        className={`cursor-pointer ${checked.has(d.id) ? "is-checked" : ""}`}
                        draggable={allowed}
                        onDragStart={e =>
                          startDrag(e, {
                            kind: "documents",
                            ids: checked.has(d.id) ? picked : [d.id],
                          })
                        }
                        onClick={() => openDocument(d.id)}
                      >
                        <td>
                          <div className="flex items-start gap-2">
                            {allowed && (
                              <input
                                type="checkbox"
                                aria-label={`Select ${d.name}`}
                                checked={checked.has(d.id)}
                                onClick={e => e.stopPropagation()}
                                onChange={() =>
                                  setChecked(previous => {
                                    const next = new Set(previous);
                                    if (next.has(d.id)) next.delete(d.id);
                                    else next.add(d.id);
                                    return next;
                                  })
                                }
                                className="mt-1 size-4 shrink-0 accent-[var(--ks-accent-ink)]"
                              />
                            )}
                            <FileText
                              className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                              aria-hidden
                            />
                            <div className="min-w-0">
                              <button
                                onClick={e => {
                                  e.stopPropagation();
                                  openDocument(d.id);
                                }}
                                className="text-left font-medium hover:underline"
                              >
                                {d.name}
                              </button>
                              <div className="num text-xs text-muted-foreground">
                                {searching
                                  ? `in ${folderLabel(fs.folders, placeOf(d))}`
                                  : d.sheetNumber
                                    ? `Sheet ${d.sheetNumber}`
                                    : (d.latest?.fileName ?? "")}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td>{categoryLabel(d.category)}</td>
                        <td className="whitespace-nowrap">
                          <span className="num">
                            Rev {d.currentRevision || "—"}
                          </span>
                          <span className="num ml-2 text-xs text-muted-foreground">
                            {d.versions.length}{" "}
                            {d.versions.length === 1 ? "version" : "versions"}
                          </span>
                        </td>
                        <td>{d.latest?.uploaderName ?? "—"}</td>
                        <td className="num whitespace-nowrap text-xs">
                          {fmtDateTime(d.latest?.uploadedAt)}
                        </td>
                        <td className="right num whitespace-nowrap">
                          {d.latest ? sizeLabel(d.latest.size) : "—"}
                        </td>
                        <td className="right whitespace-nowrap">
                          {allowed && (
                            <Button
                              variant="ghost"
                              size="icon"
                              className="size-7"
                              aria-label={`Move ${d.name}`}
                              onClick={e => {
                                e.stopPropagation();
                                setMoving({
                                  moving: { kind: "documents", ids: [d.id] },
                                  label: d.name,
                                  from: placeOf(d),
                                });
                              }}
                            >
                              <FolderInput className="size-4" />
                            </Button>
                          )}
                          {d.latest && (
                            <a
                              href={d.latest.url}
                              target={FILE_TAB}
                              onClick={e => e.stopPropagation()}
                              aria-label={`Open ${d.name}`}
                              className="inline-flex p-1 align-middle hover:text-[var(--ks-accent-ink)]"
                            >
                              <ExternalLink className="size-4" />
                            </a>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </CardTable>
              </div>
            </Panel>
          )}
        </div>
      </div>
      {naming && (
        <FolderNameDialog
          mode={naming.mode}
          folders={fs.folders}
          parentId={naming.mode === "new" ? naming.parentId : null}
          folder={naming.mode === "rename" ? naming.folder : undefined}
          busy={fs.busy}
          onClose={() => setNaming(null)}
          onSubmit={async name => {
            if (naming.mode === "new") {
              await fs.create.mutateAsync({
                projectId,
                parentId: naming.parentId,
                name,
              });
              toast.success(`Created folder ${name}`);
            } else {
              await fs.rename.mutateAsync({ id: naming.folder.id, name });
              toast.success(`Renamed folder to ${name}`);
            }
          }}
        />
      )}
      {moving && (
        <MoveDialog
          moving={moving.moving}
          label={moving.label}
          folders={fs.folders}
          from={moving.from}
          busy={fs.busy}
          onClose={() => setMoving(null)}
          onMove={async to => {
            await fs.move(moving.moving, to);
            setChecked(new Set());
          }}
        />
      )}
      <RecordDrawer
        width={760}
        open={!!mode}
        onOpenChange={open => {
          if (!open && !busy) {
            setMode(null);
            setFile(null);
          }
        }}
        eyebrow={
          mode === "detail"
            ? `${categoryLabel(doc?.category ?? "other")} / document`
            : "Document / upload"
        }
        title={
          mode === "new"
            ? "Upload document"
            : mode === "revision"
              ? `New revision / ${doc?.name ?? "document"}`
              : (doc?.name ?? "Document")
        }
        actions={
          mode === "detail" &&
          doc && (
            <>
              {doc.latest && (
                <a href={doc.latest.url} target={FILE_TAB}>
                  <Button size="sm" variant="outline">
                    <ExternalLink className="size-3.5" />
                    Open current
                  </Button>
                </a>
              )}
              {allowed && (
                <>
                  <Button size="sm" variant="outline" onClick={startRevision}>
                    <History className="size-3.5" />
                    New revision
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setName(doc.name);
                      setCategory(doc.category);
                      setSheet(doc.sheetNumber ?? "");
                      setEditingMeta(true);
                    }}
                  >
                    <Pencil className="size-3.5" />
                    Edit metadata
                  </Button>
                  <ConfirmButton
                    title={`Remove ${doc.name}?`}
                    body="The document and its revision history will be removed from the job document list."
                    destructive
                    confirmLabel="Remove"
                    disabled={remove.isPending}
                    onConfirm={() => remove.mutate({ id: doc.id })}
                  >
                    <Trash2 className="size-3.5" />
                  </ConfirmButton>
                </>
              )}
            </>
          )
        }
        footer={
          mode === "new" || mode === "revision" ? (
            <div className="flex justify-between items-center">
              <span className="text-xs text-muted-foreground">
                Maximum 25 MB · revisions are retained
              </span>
              <Button
                size="sm"
                disabled={
                  !file || !revision.trim() || !name.trim() || busy || !allowed
                }
                onClick={() => void submitUpload()}
              >
                <Upload className="size-3.5" />
                {busy ? "Uploading…" : "Upload"}
              </Button>
            </div>
          ) : undefined
        }
      >
        {mode === "detail" ? (
          doc ? (
            <div className="space-y-5">
              {editingMeta && allowed && (
                <Panel title="Metadata" bodyClassName="space-y-3 p-3">
                  <Field label="Name">
                    <Input
                      value={name}
                      onChange={e => setName(e.target.value)}
                      maxLength={255}
                      className="bg-[var(--ks-paper)]"
                    />
                  </Field>
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="Category">
                      <SimpleSelect
                        value={category}
                        onChange={v => setCategory(v ?? "other")}
                        options={DOCUMENT_CATEGORIES}
                      />
                    </Field>
                    <Field label="Sheet #">
                      <Input
                        value={sheet}
                        onChange={e => setSheet(e.target.value)}
                        maxLength={64}
                        className="bg-[var(--ks-paper)]"
                      />
                    </Field>
                  </div>
                  <div className="flex justify-end gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setEditingMeta(false)}
                    >
                      Cancel
                    </Button>
                    <Button
                      size="sm"
                      disabled={!name.trim() || update.isPending}
                      onClick={() =>
                        update.mutate({
                          id: doc.id,
                          name: name.trim(),
                          category,
                          sheetNumber: sheet.trim() || null,
                        })
                      }
                    >
                      Save metadata
                    </Button>
                  </div>
                </Panel>
              )}
              <Field label="Folder">
                <div className="flex flex-wrap items-center gap-2">
                  <span>{folderLabel(fs.folders, placeOf(doc))}</span>
                  {allowed && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        setMoving({
                          moving: { kind: "documents", ids: [doc.id] },
                          label: doc.name,
                          from: placeOf(doc),
                        })
                      }
                    >
                      <FolderInput className="size-3.5" />
                      Move to
                    </Button>
                  )}
                </div>
              </Field>
              <div className="grid grid-cols-3 gap-4">
                <Field label="Sheet #">
                  <span className="num">{doc.sheetNumber || "—"}</span>
                </Field>
                <Field label="Current revision">
                  <span className="num">{doc.currentRevision ?? "—"}</span>
                </Field>
                <Field label="Versions">
                  <span className="num">{doc.versions.length}</span>
                </Field>
              </div>
              <Panel title="Revision history">
                <div className="overflow-auto">
                  <CardTable>
                    <thead>
                      <tr>
                        <th>Revision / file</th>
                        <th>Uploaded</th>
                        <th className="text-right">Size</th>
                        <th>Open</th>
                      </tr>
                    </thead>
                    <tbody>
                      {doc.versions.map((v, i) => (
                        <tr key={v.id}>
                          <td>
                            <div className="flex items-center gap-2">
                              <strong className="num">{v.revision}</strong>
                              {i === 0 && <Pill>Current</Pill>}
                            </div>
                            <div className="text-xs">{v.fileName}</div>
                            {v.notes && (
                              <div className="mt-1 whitespace-pre-wrap text-xs text-muted-foreground">
                                {v.notes}
                              </div>
                            )}
                          </td>
                          <td>
                            {v.uploaderName ?? "—"}
                            <div className="num text-xs text-muted-foreground">
                              {fmtDateTime(v.uploadedAt)}
                            </div>
                          </td>
                          <td className="right num whitespace-nowrap">
                            {sizeLabel(v.size)}
                          </td>
                          <td>
                            <a
                              href={v.url}
                              download={v.fileName}
                              target={FILE_TAB}
                              aria-label={`Download revision ${v.revision}`}
                              className="inline-flex p-1 hover:text-[var(--ks-accent-ink)]"
                            >
                              <Download className="size-4" />
                            </a>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </CardTable>
                </div>
              </Panel>
            </div>
          ) : (
            <EmptyState
              title="Document not available"
              body="It may have been removed from this job."
            />
          )
        ) : (
          <div className="space-y-4">
            {mode === "new" && (
              <p className="text-xs text-muted-foreground">
                Goes in {folderLabel(fs.folders, uploadFolder)}.
              </p>
            )}
            <Field label="Document name">
              <Input
                value={name}
                onChange={e => setName(e.target.value)}
                disabled={mode === "revision"}
                maxLength={255}
                autoFocus
                className="bg-[var(--ks-paper)]"
              />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Category">
                <SimpleSelect
                  value={category}
                  onChange={v => setCategory(v ?? "other")}
                  options={DOCUMENT_CATEGORIES}
                />
              </Field>
              <Field label="Sheet #">
                <Input
                  value={sheet}
                  onChange={e => setSheet(e.target.value)}
                  maxLength={64}
                  className="bg-[var(--ks-paper)]"
                />
              </Field>
              <Field label="Revision">
                <Input
                  value={revision}
                  onChange={e => setRevision(e.target.value)}
                  maxLength={16}
                  placeholder="e.g. 0, A, B"
                  className="num bg-[var(--ks-paper)]"
                />
              </Field>
            </div>
            <Field label="File / max 25 MB">
              <Input
                type="file"
                disabled={busy}
                onChange={e => {
                  const f = e.target.files?.[0] ?? null;
                  if (f && f.size > MAX_BYTES) {
                    toast.error("File is larger than 25 MB");
                    e.target.value = "";
                    setFile(null);
                    return;
                  }
                  setFile(f);
                  if (f && mode === "new" && !name)
                    setName(f.name.replace(/\.[^.]+$/, ""));
                }}
                className="bg-[var(--ks-paper)]"
              />
              {file && (
                <div className="num mt-1 text-xs text-muted-foreground">
                  {sizeLabel(file.size)}
                </div>
              )}
            </Field>
            <Field label="Revision notes">
              <Textarea
                value={notes}
                onChange={e => setNotes(e.target.value)}
                maxLength={500}
                rows={3}
                className="bg-[var(--ks-paper)]"
              />
            </Field>
            {mode === "revision" && (
              <p className="text-xs text-muted-foreground">
                Existing revisions:{" "}
                {doc?.versions.map(v => v.revision).join(", ") || "none"}. Use a
                new revision label; previous files stay available.
              </p>
            )}
          </div>
        )}
      </RecordDrawer>
    </div>
  );
}
