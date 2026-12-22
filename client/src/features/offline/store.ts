import type { PhotoDetails } from "@shared/photoDetails";
import { cameraDetails } from "@/features/photos/exif";
/** Encrypted, account/origin-scoped IndexedDB storage. Keys exist in memory only. */
export type DraftPayload = {
  projectId: number;
  reportDate: string;
  foremanId: number | null;
  weather: string;
  temperature: string;
  workPerformed: string;
  safetyNotes: string;
  delayNotes: string;
  crew: {
    userId: number;
    jobRoleId: number | null;
    taskId: number | null;
    stHours: number;
    otHours: number;
  }[];
  equipment: {
    equipmentId: number;
    operatingHours: number;
    standbyHours: number;
  }[];
  progress: {
    taskId: number;
    tons: number;
    pieces: number;
    note: string | null;
  }[];
};
export type QueueStatus =
  | "saved"
  | "pending"
  | "syncing"
  | "failed"
  | "conflict"
  | "synced";
export type Photo = {
  operationId: string;
  fileName: string;
  mimeType: "image/jpeg" | "image/png" | "image/webp";
  base64: string;
  sha256: string;
  documentId?: number;
  /** Where it was taken and what it is of. Drafts saved before this existed have none. */
  details?: PhotoDetails;
};
export type OfflineDraft = {
  id: string;
  storageVersion: number;
  status: QueueStatus;
  payload: DraftPayload;
  reportId?: number;
  expectedRevision?: number;
  operationId: string;
  photos: Photo[];
  savedReceipt?: { id: number; revision: number };
  error?: string;
  errorCode?: string;
  serverSnapshot?: unknown;
  updatedAt: string;
};
export type JobSnapshot = {
  id: number;
  name: string;
  cachedAt: string;
  timeZone?: string;
  users: { id: number; name: string | null }[];
  tasks: { id: number; name: string }[];
  equipment: { id: number; name: string }[];
  reports: { id: number; reportDate: string; revision: number }[];
};
export type CapturePayload = {
  projectId: number;
  reportId: number;
  taskId: number;
  workDate: string;
  requestId: string;
  expectedRevision: number;
  pieces: { key: string; fingerprint: string }[];
};
export type CaptureQueue = {
  id: string;
  storageVersion: number;
  status: QueueStatus;
  payload: CapturePayload;
  error?: string;
  updatedAt: string;
};
export type Vault = { userId: number; key: CryptoKey };
type Encrypted = { iv: Uint8Array; bytes: ArrayBuffer; version: number };
const DB = "keystone-field-offline-v1";
let active: Vault | null = null;
export const getOfflineVault = () => active;
export function lockOfflineVault() {
  active = null;
  window.dispatchEvent(new Event("offline-vault-locked"));
}
const req = <T>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
async function database() {
  const open = indexedDB.open(DB, 1);
  open.onupgradeneeded = () => {
    open.result.createObjectStore("records");
  };
  return req(open);
}
async function read<T>(key: string): Promise<T | undefined> {
  const db = await database();
  try {
    return await req(db.transaction("records").objectStore("records").get(key));
  } finally {
    db.close();
  }
}
async function write(key: string, value: unknown, expected?: number) {
  const db = await database();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("records", "readwrite"),
        store = tx.objectStore("records");
      let conflict = false;
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () =>
        reject(
          new Error(
            conflict
              ? "This offline record changed in another tab. Reload before editing."
              : "Local storage transaction failed."
          )
        );
      const r = store.get(key);
      r.onsuccess = () => {
        if (expected != null && (r.result?.version ?? 0) !== expected) {
          conflict = true;
          tx.abort();
          return;
        }
        store.put(value, key);
      };
    });
  } finally {
    db.close();
  }
}
const prefix = (v: Pick<Vault, "userId">) => `${location.origin}:${v.userId}:`;
async function derive(passphrase: string, salt: Uint8Array) {
  const material = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(passphrase),
    "PBKDF2",
    false,
    ["deriveKey"]
  );
  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: salt as BufferSource,
      iterations: 210000,
      hash: "SHA-256",
    },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}
async function encrypt(
  v: Vault,
  id: string,
  value: unknown,
  version: number
): Promise<Encrypted> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const bytes = await crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv,
      additionalData: new TextEncoder().encode(prefix(v) + id),
    },
    v.key,
    new TextEncoder().encode(JSON.stringify(value))
  );
  return { iv, bytes, version };
}
async function decrypt<T>(v: Vault, id: string, value: Encrypted): Promise<T> {
  const bytes = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: value.iv as BufferSource,
      additionalData: new TextEncoder().encode(prefix(v) + id),
    },
    v.key,
    value.bytes
  );
  return JSON.parse(new TextDecoder().decode(bytes));
}
export async function enrollVault(userId: number, passphrase: string) {
  if (passphrase.length < 8)
    throw new Error("Use a local passphrase of at least 8 characters.");
  const metaKey = prefix({ userId }) + "meta";
  if (await read(metaKey))
    throw new Error(
      "This account already has a local vault. Unlock it with its existing passphrase."
    );
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const v = { userId, key: await derive(passphrase, salt) };
  await write(
    metaKey,
    {
      salt,
      check: await encrypt(v, "check", "keystone-field-v1", 1),
      version: 1,
    },
    0
  );
  active = v;
  return v;
}
export async function unlockVault(userId: number, passphrase: string) {
  const meta = await read<{ salt: Uint8Array; check: Encrypted }>(
    prefix({ userId }) + "meta"
  );
  if (!meta)
    throw new Error(
      "No offline vault for this account on this site and browser."
    );
  const v = { userId, key: await derive(passphrase, meta.salt) };
  try {
    if ((await decrypt(v, "check", meta.check)) !== "keystone-field-v1")
      throw new Error();
  } catch {
    throw new Error(
      "Cannot unlock this vault. Check the account ID and local passphrase."
    );
  }
  active = v;
  return v;
}
export async function getRecord<T>(
  v: Vault,
  id: string
): Promise<T | undefined> {
  const value = await read<Encrypted>(prefix(v) + id);
  return value ? decrypt<T>(v, id, value) : undefined;
}
export async function putRecord(
  v: Vault,
  id: string,
  value: unknown,
  expected?: number
) {
  const version =
    (expected ?? (await read<Encrypted>(prefix(v) + id))?.version ?? 0) + 1;
  await write(prefix(v) + id, await encrypt(v, id, value, version), expected);
}
export async function listRecords<T>(v: Vault, kind: string): Promise<T[]> {
  const db = await database();
  let keys: IDBValidKey[];
  try {
    keys = await req(
      db.transaction("records").objectStore("records").getAllKeys()
    );
  } finally {
    db.close();
  }
  const matching = keys.filter(
    (k): k is string => typeof k === "string" && k.startsWith(prefix(v) + kind)
  );
  return Promise.all(
    matching.map(k => getRecord<T>(v, k.slice(prefix(v).length)) as Promise<T>)
  );
}
export async function saveDraft(v: Vault, draft: OfflineDraft) {
  const next = {
    ...draft,
    storageVersion: draft.storageVersion + 1,
    updatedAt: new Date().toISOString(),
  };
  await putRecord(v, "draft:" + draft.id, next, draft.storageVersion);
  return next;
}
export async function saveCapture(v: Vault, item: CaptureQueue) {
  const next = {
    ...item,
    storageVersion: item.storageVersion + 1,
    updatedAt: new Date().toISOString(),
  };
  await putRecord(v, "capture:" + item.id, next, item.storageVersion);
  return next;
}
export async function enqueueProductionCapture(payload: CapturePayload) {
  const v = active;
  if (!v)
    throw new Error(
      "Open Field offline and unlock your local vault before queueing model production."
    );
  if (!(await getRecord(v, "job:" + payload.projectId)))
    throw new Error(
      "Cache this job in Field offline before queueing model production."
    );
  const old = await getRecord<CaptureQueue>(v, "capture:" + payload.requestId);
  if (old) {
    if (JSON.stringify(old.payload) !== JSON.stringify(payload))
      throw new Error(
        "Operation ID already belongs to different production data."
      );
    return old;
  }
  return saveCapture(v, {
    id: payload.requestId,
    storageVersion: 0,
    status: "pending",
    payload,
    updatedAt: new Date().toISOString(),
  });
}
export async function saveProductionContext(
  projectId: number,
  context: unknown
) {
  if (active)
    await putRecord(active, "production-context:" + projectId, context);
}
export async function readProductionContext<T>(
  projectId: number
): Promise<T | undefined> {
  return active
    ? getRecord<T>(active, "production-context:" + projectId)
    : undefined;
}
export async function photoFromFile(file: File): Promise<Photo> {
  if (
    !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
    file.size > 8 * 1024 * 1024
  )
    throw new Error(
      "Photos must be JPEG, PNG or WebP and no larger than 8 MiB each."
    );
  const bytes = await file.arrayBuffer();
  const sha256 = [
    ...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
  ]
    .map(n => n.toString(16).padStart(2, "0"))
    .join("");
  const base64 = await new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onerror = () => reject(r.error);
    r.onload = () => resolve(String(r.result).split(",")[1]);
    r.readAsDataURL(file);
  });
  return {
    operationId: crypto.randomUUID(),
    fileName: file.name,
    mimeType: file.type as Photo["mimeType"],
    base64,
    sha256,
    details: await cameraDetails(file),
  };
}
