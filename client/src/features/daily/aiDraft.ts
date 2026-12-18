import type { RouterOutputs } from "@/lib/ref";
import type { CrewLine, EquipmentLine, ProgressLine } from "./ReportLines";

export type DailyDraft = Extract<
  RouterOutputs["assistant"]["dailyDraft"]["get"],
  { status: "done" }
>["result"];

export type DraftHead = {
  weather: string;
  temperature: string;
  workPerformed: string;
  safetyNotes: string;
  delayNotes: string;
};
export type DraftForm = {
  head: DraftHead;
  crew: CrewLine[];
  equipment: EquipmentLine[];
  progress: ProgressLine[];
};

/** Add text to a field without losing what the foreman already typed. */
const addText = (have: string, add: string) => {
  const next = add.trim();
  if (!next || have.includes(next)) return have;
  return have.trim() ? `${have.trimEnd()}\n\n${next}` : next;
};

/**
 * Put a draft into the form. What the foreman already entered stays: text is added below it, weather only
 * fills an empty box, and a person, machine or sequence that already has a line keeps that line.
 */
export function mergeDraft(form: DraftForm, draft: DailyDraft) {
  const head: DraftHead = {
    weather: form.head.weather || draft.weather || "",
    temperature: form.head.temperature || draft.temperature || "",
    workPerformed: addText(form.head.workPerformed, draft.workPerformed),
    safetyNotes: addText(form.head.safetyNotes, draft.safetyNotes),
    delayNotes: addText(form.head.delayNotes, draft.delayNotes),
  };
  const crew = draft.crew.filter(
    c => !form.crew.some(x => x.userId === c.userId)
  );
  const equipment = draft.equipment.filter(
    e => !form.equipment.some(x => x.equipmentId === e.equipmentId)
  );
  const progress = draft.progress.filter(
    p => !form.progress.some(x => x.taskId === p.taskId)
  );
  return {
    form: {
      head,
      crew: [
        ...form.crew,
        ...crew.map(c => ({
          userId: c.userId,
          jobRoleId: c.jobRoleId,
          taskId: c.taskId,
          stHours: c.stHours,
          otHours: c.otHours,
        })),
      ],
      equipment: [
        ...form.equipment,
        ...equipment.map(e => ({
          equipmentId: e.equipmentId,
          operatingHours: e.operatingHours,
          standbyHours: e.standbyHours,
        })),
      ],
      progress: [
        ...form.progress,
        ...progress.map(p => ({
          taskId: p.taskId,
          tons: p.tons,
          pieces: p.pieces,
          note: p.note,
        })),
      ],
    } satisfies DraftForm,
    added: {
      crew: crew.length,
      equipment: equipment.length,
      progress: progress.length,
      skipped:
        draft.crew.length -
        crew.length +
        (draft.equipment.length - equipment.length) +
        (draft.progress.length - progress.length),
    },
  };
}

/** A photo picked in Draft from notes: the original to attach to the report, and the small copy sent to the AI. */
export type DraftPhoto = {
  name: string;
  file: File;
  /** Fixed when the photo is picked, so a retried save attaches it once. */
  operationId: string;
  mimeType: "image/jpeg";
  base64: string;
};

const ATTACH_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_ATTACH_BYTES = 8 * 1024 * 1024;

async function sha256Hex(bytes: Uint8Array) {
  const hash = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return Array.from(new Uint8Array(hash), b =>
    b.toString(16).padStart(2, "0")
  ).join("");
}
const toBase64 = (bytes: Uint8Array) => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

/**
 * What to attach to the report for one photo: the original when the report can store it (JPEG, PNG or WebP up
 * to 8 MB), otherwise the small JPEG (an iPhone HEIC, a very large file).
 */
export async function photoForReport(photo: DraftPhoto) {
  const original =
    ATTACH_TYPES.includes(photo.file.type) &&
    photo.file.size <= MAX_ATTACH_BYTES;
  const bytes = original
    ? new Uint8Array(await photo.file.arrayBuffer())
    : Uint8Array.from(atob(photo.base64), c => c.charCodeAt(0));
  const name = original
    ? photo.file.name
    : photo.file.name.replace(/\.[^.]*$/, "") + ".jpg";
  return {
    fileName: name.slice(0, 255) || "photo.jpg",
    mimeType: (original ? photo.file.type : "image/jpeg") as
      | "image/jpeg"
      | "image/png"
      | "image/webp",
    base64: toBase64(bytes),
    sha256: await sha256Hex(bytes),
  };
}

/** Longest edge sent for a photo: enough to read a deck or a crane, small enough to send from a phone. */
const PHOTO_EDGE = 1568;
export const MAX_PHOTO_BASE64 = Math.ceil(1_500_000 / 3) * 4;

/** Shrink a site photo to a JPEG the assistant can read. */
export async function shrinkPhoto(file: File) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, PHOTO_EDGE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  for (const quality of [0.82, 0.65, 0.5]) {
    const blob = await new Promise<Blob | null>(r =>
      canvas.toBlob(r, "image/jpeg", quality)
    );
    if (!blob) break;
    const base64 = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const s = String(reader.result);
        resolve(s.slice(s.indexOf(",") + 1));
      };
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
    if (base64.length <= MAX_PHOTO_BASE64)
      return { mimeType: "image/jpeg" as const, base64 };
  }
  throw new Error(`${file.name} could not be made small enough to send.`);
}
