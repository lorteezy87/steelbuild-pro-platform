/**
 * Import drawings (ported from SteelBuild app/import.jsx): a drawing set — combined PDFs, single sheets or images —
 * becomes one row per page. Mark the title block once (sheet no., title, revision boxes, saved per job); every page is
 * then read from the PDF's own text inside each box, or by AI (scans, photos, or when chosen). Check every row, then
 * add: new sheets, or new revisions of sheets already in the register, each stored as its own one-page PDF plus a
 * page image, as a draft revision that needs sign-off.
 */
import { type Match, type RowFields } from "./importModel";

export type Status = "queued" | "reading" | "done" | "error" | "added";

export type Item = {
  key: string;
  name: string;
  page: number;
  of: number;
  srcIdx: number | null;
  preview: Blob | null;
  thumb: string;
  crop: string;
  text: string;
  status: Status;
  err: string;
  include: boolean;
  f: RowFields;
  edited: boolean;
  via: "pdf" | "ai" | "ocr" | "hand" | null;
  conf: number | null;
  note: string;
  noteWarn: boolean;
  letter: string;
};

export type Queued = { file: File; from: number; pages: number };

export let seq = 0;

export const uid = () => `im${Date.now().toString(36)}${(seq++).toString(36)}`;

export const blankF = (): RowFields => ({
  sheet: "",
  title: "",
  rev: "",
  seqId: null,
  revDate: "",
  revDesc: "",
});

export const MATCH_TONE: Record<Match["kind"], string> = {
  new: "text-[var(--ks-blue)]",
  rev: "text-[var(--ks-accent-ink)]",
  skip: "text-muted-foreground",
  none: "text-[var(--ks-red-strong)]",
  norev: "text-[var(--ks-red-strong)]",
  older: "text-[var(--ks-amber)]",
  clash: "text-[var(--ks-amber)]",
};
