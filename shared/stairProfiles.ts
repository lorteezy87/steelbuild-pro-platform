import { z } from "zod";

/**
 * Layout profile for a set of multi-flight (switchback) stairs on one job.
 *
 * A profile is job data, entered or imported per job and stored with that job's model settings.
 * Nothing about any particular job lives in source. A profile gives the builder bounded
 * reconstruction priors (levels, riser counts, lane spacing); it is NOT verified coordinates
 * and not a general drawing recognizer. The builder labels every placement and uncorroborated
 * value as an estimate.
 */
const sheet = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .transform(value => value.toUpperCase());
const feet = z.number().finite().min(0.5).max(200);

export const stairProfileSchema = z
  .object({
    /** Stair number within the set; also part of every generated component identity. */
    number: z.number().int().min(1).max(12),
    name: z.string().trim().min(1).max(100),
    /** Sheets of this stair are `${prefix}01` … `${prefix}NN`. */
    prefix: sheet,
    sheetCount: z.number().int().min(1).max(60),
    /** Sheets that belong to this stair but do not follow the prefix (an isometric, say). */
    extraSheets: z.array(sheet).max(20).default([]),
    /** The plan and the elevation/section sheet that must be present to build this stair. */
    plan: sheet,
    elevation: sheet,
    /** Walking-surface elevations in feet, bottom to top; one flight between each pair. */
    levels: z.array(z.number().finite().min(-2000).max(20000)).min(2).max(61),
    /** Riser count of each flight, bottom to top. */
    risers: z.array(z.number().int().min(2).max(40)).min(1).max(60),
    width: feet,
    /** Centre-to-centre spacing of the up and down lanes. */
    separation: feet,
    landingDepth: feet,
    /** Horizontal length the flights run within. */
    envelope: feet,
    /** Per-flight envelope where it differs from `envelope`; null keeps the default. */
    envelopes: z.array(feet.nullable()).max(60).optional(),
    /** Cautions shown on this stair's assembly every time it is built. */
    notes: z.array(z.string().trim().min(1).max(600)).max(10).optional(),
  })
  .refine(
    p => p.risers.length === p.levels.length - 1,
    "Give one riser count per flight: one fewer than the number of levels."
  )
  .refine(
    p => p.levels.every((level, i) => i === 0 || level > p.levels[i - 1]),
    "Levels must rise from bottom to top."
  )
  .refine(
    p => !p.envelopes || p.envelopes.length === p.risers.length,
    "Per-flight envelopes need one entry per flight."
  );
export type StairProfile = z.infer<typeof stairProfileSchema>;

export const stairProfileSetSchema = z
  .object({
    v: z.literal(1),
    /** Short lower-case key that prefixes every component identity built from this set. */
    ns: z
      .string()
      .regex(/^[a-z][a-z0-9]{1,15}$/, "Use 2–16 lower-case letters or digits."),
    /** How the set is named on screen, e.g. the job's short name. */
    title: z.string().trim().min(1).max(40),
    /** Optional word that must appear in a sheet's text for it to count as this job's sheet. */
    marker: z.string().trim().min(2).max(60).optional(),
    profiles: z.array(stairProfileSchema).min(1).max(12),
  })
  .refine(
    set =>
      new Set(set.profiles.map(p => p.number)).size === set.profiles.length,
    "Each stair needs its own number."
  );
export type StairProfileSet = z.infer<typeof stairProfileSetSchema>;

export function sheetNumber(sheet: string) {
  return sheet.trim().toUpperCase();
}

/** Every sheet number one stair's profile covers. */
export function stairSheets(profile: StairProfile) {
  return [
    ...profile.extraSheets,
    ...Array.from(
      { length: profile.sheetCount },
      (_, i) => `${profile.prefix}${String(i + 1).padStart(2, "0")}`
    ),
  ];
}
/** Every sheet number the set covers. */
export function profileSheets(set: StairProfileSet | undefined) {
  return set ? set.profiles.flatMap(stairSheets) : [];
}

/** A blank two-stair example people can download, fill in and import. */
export const STAIR_PROFILE_TEMPLATE: StairProfileSet = {
  v: 1,
  ns: "stairs",
  title: "Stairs",
  profiles: [
    {
      number: 1,
      name: "Stair 1",
      prefix: "S1",
      sheetCount: 4,
      extraSheets: [],
      plan: "S101",
      elevation: "S102",
      levels: [0, 7.5, 15],
      risers: [13, 13],
      width: 4,
      separation: 5,
      landingDepth: 4.5,
      envelope: 12,
    },
  ],
};
