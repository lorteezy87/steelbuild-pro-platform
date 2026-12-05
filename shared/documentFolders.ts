/**
 * Rules for the folders that hold a job's documents. Shared by the server (which enforces them) and
 * the screen (which uses them to draw the tree and to say why a move is not allowed).
 */
export type Folder = { id: number; parentId: number | null; name: string };

export const FOLDER_NAME_MAX = 120;
/** Deep enough for any filing scheme, shallow enough that a path still fits on a phone. */
export const FOLDER_DEPTH_MAX = 8;
export const FOLDERS_PER_JOB_MAX = 2000;

/** The name as it will be stored, or the reason it cannot be used. */
export function folderName(raw: string): { name: string } | { error: string } {
  const name = raw.replace(/\s+/g, " ").trim();
  if (!name) return { error: "Enter a folder name." };
  if (name.length > FOLDER_NAME_MAX)
    return { error: `Use ${FOLDER_NAME_MAX} characters or fewer.` };
  if (/[\\/<>:"|?*\u0000-\u001f]/.test(name))
    return { error: 'A folder name cannot contain \\ / : * ? " < > or |.' };
  if (name === "." || name === "..")
    return { error: "Choose a different folder name." };
  return { name };
}

const key = (name: string) => name.toLocaleLowerCase("en-US");

/** True when another folder in the same place already has this name (case does not matter). */
export function nameTaken(
  folders: Folder[],
  parentId: number | null,
  name: string,
  exceptId?: number
) {
  return folders.some(
    f =>
      f.id !== exceptId &&
      (f.parentId ?? null) === parentId &&
      key(f.name) === key(name)
  );
}

/** From the top level down to this folder, this folder last. Empty for the top level. */
export function folderPath(folders: Folder[], id: number | null): Folder[] {
  const byId = new Map(folders.map(f => [f.id, f]));
  const path: Folder[] = [];
  const seen = new Set<number>();
  for (let at = id; at != null; ) {
    const folder = byId.get(at);
    if (!folder || seen.has(at)) break;
    seen.add(at);
    path.unshift(folder);
    at = folder.parentId;
  }
  return path;
}

/** How many folders deep this folder is: 1 at the top level. */
export const folderDepth = (folders: Folder[], id: number | null) =>
  folderPath(folders, id).length;

/** This folder and every folder inside it, at any depth. */
export function folderAndDescendants(folders: Folder[], id: number): number[] {
  const children = new Map<number | null, number[]>();
  for (const f of folders)
    children.set(f.parentId ?? null, [
      ...(children.get(f.parentId ?? null) ?? []),
      f.id,
    ]);
  const out: number[] = [];
  const queue = [id];
  const seen = new Set<number>();
  while (queue.length) {
    const at = queue.shift()!;
    if (seen.has(at)) continue;
    seen.add(at);
    out.push(at);
    queue.push(...(children.get(at) ?? []));
  }
  return out;
}

/** Levels below this folder: 0 when it has no folders inside it. */
export function folderHeight(folders: Folder[], id: number): number {
  const inside = folders.filter(f => f.parentId === id);
  return inside.length
    ? 1 + Math.max(...inside.map(f => folderHeight(folders, f.id)))
    : 0;
}

/** Why a new folder cannot be made here, or null when it can. */
export function createRefusal(
  folders: Folder[],
  parentId: number | null,
  name: string
): string | null {
  if (folders.length >= FOLDERS_PER_JOB_MAX)
    return `A job can hold ${FOLDERS_PER_JOB_MAX} folders.`;
  if (parentId != null && !folders.some(f => f.id === parentId))
    return "The folder this was to go in no longer exists.";
  if (folderDepth(folders, parentId) + 1 > FOLDER_DEPTH_MAX)
    return `Folders can be nested ${FOLDER_DEPTH_MAX} levels deep.`;
  if (nameTaken(folders, parentId, name))
    return `A folder named "${name}" is already here.`;
  return null;
}

/** Why this folder cannot be moved there, or null when it can. */
export function moveRefusal(
  folders: Folder[],
  id: number,
  toParentId: number | null
): string | null {
  const folder = folders.find(f => f.id === id);
  if (!folder) return "This folder no longer exists.";
  if (toParentId != null && !folders.some(f => f.id === toParentId))
    return "The destination folder no longer exists.";
  if ((folder.parentId ?? null) === toParentId) return null;
  if (
    toParentId != null &&
    folderAndDescendants(folders, id).includes(toParentId)
  )
    return "A folder cannot be moved into itself or a folder inside it.";
  if (
    folderDepth(folders, toParentId) + 1 + folderHeight(folders, id) >
    FOLDER_DEPTH_MAX
  )
    return `Folders can be nested ${FOLDER_DEPTH_MAX} levels deep.`;
  if (nameTaken(folders, toParentId, folder.name, id))
    return `A folder named "${folder.name}" is already there.`;
  return null;
}

export type FolderNode = Folder & { children: FolderNode[]; depth: number };

/** The folders as a tree, each level in name order (numbers in names sort as numbers). */
export function folderTree(folders: Folder[]): FolderNode[] {
  const order = new Intl.Collator("en-US", {
    numeric: true,
    sensitivity: "base",
  });
  const build = (parentId: number | null, depth: number): FolderNode[] =>
    folders
      .filter(f => (f.parentId ?? null) === parentId)
      .sort((a, b) => order.compare(a.name, b.name))
      .map(f => ({ ...f, depth, children: build(f.id, depth + 1) }));
  return build(null, 1);
}

/** "Drawings / Erection / Rev 2", for search results and the move list. */
export const folderLabel = (folders: Folder[], id: number | null) =>
  folderPath(folders, id)
    .map(f => f.name)
    .join(" / ") || "Top level";
