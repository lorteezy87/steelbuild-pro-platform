import { z } from "zod";
export const STAGES = [
  "delivered",
  "erected",
  "bolted",
  "welded",
  "inspected",
] as const;
export type Stage = (typeof STAGES)[number];
const point = z.tuple([
  z.number().finite().min(0).max(1),
  z.number().finite().min(0).max(1),
]);
const number = z.number().finite().min(-20000).max(20000);
const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(
    s =>
      !Number.isNaN(Date.parse(s)) &&
      new Date(s).toISOString().slice(0, 10) === s,
    "Invalid work date"
  );
export const correctionSchema = z.object({
  p0: z.tuple([number, number]),
  p1: z.tuple([number, number]),
  z: number,
  endZ: number,
  depth: z.number().finite().min(0.1).max(720),
  width: z.number().finite().min(0.1).max(720),
});
export type Correction = z.infer<typeof correctionSchema>;
export const evidenceSchema = z.object({
  sourceIdentity: z.string().max(1000).optional(),
  sheetId: z.number().int().positive(),
  rev: z.number().int().min(0),
  page: z.number().int().min(1).max(500),
  region: z
    .tuple([point, point])
    .refine(
      ([a, b]) =>
        Math.abs(a[0] - b[0]) > 0.001 && Math.abs(a[1] - b[1]) > 0.001,
      "Select a detail rectangle"
    ),
  calibration: z
    .object({
      a: point,
      b: point,
      feet: z.number().finite().positive().max(10000),
    })
    .optional(),
  measurement: z.tuple([point, point]).optional(),
  pageSize: z
    .tuple([
      z.number().positive().max(100000),
      z.number().positive().max(100000),
    ])
    .optional(),
});
const common = {
  note: z.string().max(2000),
  documents: z.array(z.number().int().positive()).max(10),
};
export const workspaceActionSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("stage"),
    stage: z.enum(STAGES),
    done: z.boolean(),
    date,
    ...common,
  }),
  z.object({ kind: z.literal("link"), evidence: evidenceSchema, ...common }),
  z.object({
    kind: z.literal("review"),
    evidence: evidenceSchema,
    checks: z
      .array(
        z.object({
          label: z.string().trim().min(1).max(100),
          value: number,
          unit: z.enum(["ft", "in", "count", "degrees"]),
        })
      )
      .min(1)
      .max(20),
    ...common,
  }),
  z.object({
    kind: z.literal("correction"),
    correction: correctionSchema.nullable(),
    ...common,
  }),
  z.object({
    kind: z.literal("rebase"),
    note: z.string().trim().min(5).max(2000),
    documents: z.array(z.number().int().positive()).max(10),
  }),
]);
export type WorkspaceAction = z.infer<typeof workspaceActionSchema>;
const eventSchema = z.object({
  action: workspaceActionSchema,
  at: z.string().datetime(),
  by: z.number().int().positive(),
  author: z.string().max(200),
  fingerprint: z.string().max(100),
});
export const workspaceRecordSchema = z.object({
  name: z.string().max(250),
  fingerprint: z.string().max(100),
  evidence: evidenceSchema.optional(),
  stages: z.object({
    delivered: z.boolean().optional(),
    erected: z.boolean().optional(),
    bolted: z.boolean().optional(),
    welded: z.boolean().optional(),
    inspected: z.boolean().optional(),
  }),
  correction: correctionSchema.optional(),
  review: z
    .object({
      evidence: evidenceSchema,
      checks: z
        .array(
          z.object({
            label: z.string().max(100),
            value: number,
            unit: z.enum(["ft", "in", "count", "degrees"]),
          })
        )
        .max(20),
      by: z.number().int(),
      author: z.string().max(200),
      at: z.string().datetime(),
    })
    .optional(),
  events: z.array(eventSchema).max(200),
});
export const workspaceSchema = z.record(z.string().min(1).max(240), workspaceRecordSchema);
export type Workspace = z.infer<typeof workspaceSchema>;
export type WorkspaceRecord = z.infer<typeof workspaceRecordSchema>;
export function recordCurrent(
  record: WorkspaceRecord | undefined,
  fingerprint: string
) {
  return !!record && record.fingerprint === fingerprint;
}
export function drawingDistance(
  cal: { a: [number, number]; b: [number, number]; feet: number },
  line: [[number, number], [number, number]],
  size: [number, number]
): number | null {
  if (
    ![...cal.a, ...cal.b, cal.feet, ...line[0], ...line[1], ...size].every(
      Number.isFinite
    ) ||
    cal.feet <= 0 ||
    size.some(n => n <= 0)
  )
    return null;
  const length = (a: number[], b: number[]) =>
    Math.hypot((a[0] - b[0]) * size[0], (a[1] - b[1]) * size[1]);
  const base = length(cal.a, cal.b);
  return base > 0.001 ? (length(...line) * cal.feet) / base : null;
}
export function appendWorkspaceEvent(
  workspace: Workspace,
  piece: { key: string; fingerprint: string; name: string },
  raw: WorkspaceAction,
  user: { id: number; name: string },
  at: string
): Workspace {
  const action = workspaceActionSchema.parse(raw),
    old = workspace[piece.key];
  if (old && !recordCurrent(old, piece.fingerprint) && action.kind !== "rebase")
    throw new Error(
      "Piece or drawing changed. Start a new review cycle first; earlier history is retained."
    );
  if ((old?.events.length ?? 0) >= 200)
    throw new Error(
      "This piece has reached its 200-event history limit. Export its history before requesting an archive expansion."
    );
  const record: WorkspaceRecord =
    old && action.kind !== "rebase"
      ? structuredClone(old)
      : {
          name: piece.name,
          fingerprint: piece.fingerprint,
          stages: {},
          events: old?.events ?? [],
        };
  if (action.kind === "stage") record.stages[action.stage] = action.done;
  if (action.kind === "correction") {
    record.correction = action.correction ?? undefined;
    record.review = undefined;
  }
  if (action.kind === "link") {
    record.evidence = action.evidence;
    record.review = undefined;
  }
  if (action.kind === "review") {
    record.evidence = action.evidence;
    record.review = {
      evidence: action.evidence,
      checks: action.checks,
      by: user.id,
      author: user.name,
      at,
    };
  }
  record.events = [
    ...record.events,
    {
      action,
      at,
      by: user.id,
      author: user.name,
      fingerprint: piece.fingerprint,
    },
  ];
  return workspaceSchema.parse({ ...workspace, [piece.key]: record });
}
