import type { RouterOutputs } from "@/lib/ref";
import { photoForLog, sha256Hex, toBase64 } from "@/features/logs/photoFile";
import type { CameraDetails } from "@/features/photos/exif";
import type { PhotoWords } from "@/features/photos/PhotoFields";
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

/** Photos one Save can attach. More can be added to the saved report, which has no limit. */
export const MAX_REPORT_PHOTOS = 50;
/** The assistant reads the first few; the server refuses more (MAX_DRAFT_PHOTOS in dailyDraft.ts). */
export const PHOTOS_READ_BY_AI = 6;

/** A photo picked in Draft from notes. Only the file is held; copies are made when they are sent. */
export type DraftPhoto = PhotoWords & {
  name: string;
  file: File;
  /** Fixed when the photo is picked, so a retried save attaches it once. */
  operationId: string;
  camera: CameraDetails;
};

const ATTACH_TYPES = ["image/jpeg", "image/png", "image/webp"];
/** A file this small is attached untouched; a larger one is shrunk so a full day of photos sends from a phone. */
const KEEP_ORIGINAL_BYTES = 1.5 * 1024 * 1024;

/** What to attach to the report for one photo, with its details. */
export async function photoForReport(photo: DraftPhoto, location: string) {
  const { file } = photo;
  const details = {
    ...photo.camera,
    location: photo.location.trim() || location.trim(),
    ref: photo.ref,
    note: photo.note,
  };
  if (!ATTACH_TYPES.includes(file.type) || file.size > KEEP_ORIGINAL_BYTES)
    return { details, file: await photoForLog(file) };
  const bytes = new Uint8Array(await file.arrayBuffer());
  return {
    details,
    file: {
      fileName: file.name.slice(0, 255) || "photo.jpg",
      mimeType: file.type as "image/jpeg" | "image/png" | "image/webp",
      base64: toBase64(bytes),
      sha256: await sha256Hex(bytes),
    },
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
