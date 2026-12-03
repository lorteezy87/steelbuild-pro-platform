import { z } from "zod";

export type DraftScope = {
  origin: string;
  userId: number;
  projectId: number;
  reportId: number | null;
};
const n = z.number().finite();
const payloadSchema = z.object({
  head: z.object({
    reportDate: z.string(),
    foremanId: n.nullable(),
    weather: z.string(),
    temperature: z.string(),
    workPerformed: z.string(),
    safetyNotes: z.string(),
    delayNotes: z.string(),
  }),
  crew: z.array(
    z.object({
      userId: n,
      jobRoleId: n.nullable(),
      taskId: n.nullable(),
      stHours: n,
      otHours: n,
    })
  ),
  equipment: z.array(
    z.object({ equipmentId: n, operatingHours: n, standbyHours: n })
  ),
  progress: z.array(
    z.object({ taskId: n, tons: n, pieces: n, note: z.string().nullable() })
  ),
});
const envelopeSchema = z.object({
  version: z.literal(1),
  scope: z.object({
    origin: z.string(),
    userId: n,
    projectId: n,
    reportId: n.nullable(),
  }),
  savedAt: z.string(),
  base: z.string(),
  payload: payloadSchema,
});
const MAX_CHARS = 1_000_000;
export function draftKey(scope: DraftScope) {
  return `keystone:daily-draft:v1:${JSON.stringify([scope.origin, scope.userId, scope.projectId, scope.reportId])}`;
}
export function encodeDraft(
  scope: DraftScope,
  base: string,
  payload: z.infer<typeof payloadSchema>
) {
  const raw = JSON.stringify(
    envelopeSchema.parse({
      version: 1,
      scope,
      savedAt: new Date().toISOString(),
      base,
      payload,
    })
  );
  if (raw.length > MAX_CHARS)
    throw new Error("Draft exceeds the local recovery size limit.");
  return raw;
}
export function decodeDraft(raw: string, scope: DraftScope) {
  if (raw.length > MAX_CHARS)
    throw new Error("Draft exceeds the local recovery size limit.");
  const draft = envelopeSchema.parse(JSON.parse(raw));
  if (draftKey(draft.scope) !== draftKey(scope))
    throw new Error("Draft belongs to a different user, site, job or report.");
  return draft;
}
export function assertDraftBase(draft: { base: string }, currentBase: string) {
  if (draft.base !== currentBase)
    throw new Error(
      "The report changed on the server after this copy was saved. Download the copy and re-enter what you need; it is still on this device."
    );
}

/** Include child rows: updatedAt alone has insufficient precision for conflict detection. */
export function reportDraftBase(data?: {
  report: unknown;
  crew: unknown;
  equipment: unknown;
  progress: unknown;
}) {
  return data
    ? JSON.stringify({
        report: data.report,
        crew: data.crew,
        equipment: data.equipment,
        progress: data.progress,
      })
    : "new";
}
