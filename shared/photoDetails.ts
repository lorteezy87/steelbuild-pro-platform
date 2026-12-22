import { z } from "zod";

/**
 * What identifies a site photo: where it was taken, what it is of, and when. Typed by the person who took it;
 * the time and GPS position are read from the photo itself when the phone leaves them in.
 */
export const PHOTO_TEXT_LIMITS = {
  location: 160,
  ref: 160,
  note: 500,
} as const;

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform(v => v || null)
    .nullable()
    .optional();

/** The parts a person types and can change later. */
export const photoText = z.object({
  /** "Level 2, grid C/4" */
  location: text(PHOTO_TEXT_LIMITS.location),
  /** Piece mark, sheet or detail: "B214", "E-201 / 5" */
  ref: text(PHOTO_TEXT_LIMITS.ref),
  /** What it shows */
  note: text(PHOTO_TEXT_LIMITS.note),
});

export const photoDetails = photoText.extend({
  /** ISO time from the camera. */
  takenAt: z.string().max(40).nullable().optional(),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
});
export type PhotoDetails = z.input<typeof photoDetails>;

export const PHOTO_SOURCES = {
  daily: "Daily reports",
  log: "Log items",
  delivery: "Deliveries",
  job: "Added to the job",
} as const;
export type PhotoSource = keyof typeof PHOTO_SOURCES;
