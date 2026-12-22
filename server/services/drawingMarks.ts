/** Markup changes on one drawing sheet. The caller has checked access and locked the job and the sheet. */
import { and, eq, inArray, isNotNull, lt } from "drizzle-orm";
import {
  MARK_KEEP_DAYS,
  MARK_STATUS_NAMES,
  MAX_SHEET_MARKS,
  NUMBERED_KINDS,
  markPointsProblem,
  type MarkKind,
  type MarkStatus,
  type MarkStyle,
} from "@shared/marks";
import {
  drawingMarks,
  type DrawingMark,
  type DrawingRevision,
  type DrawingSheet,
} from "../../drizzle/schema";
import type { Db } from "../db";
import { bad } from "../routers/_util";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Points = [number, number][];

export type NewMark = {
  rev: number;
  page: number;
  kind: MarkKind;
  points: Points;
  color: string;
  note?: string | null;
  style?: MarkStyle | null;
};
export type MarkPatch = {
  id: number;
  points?: Points;
  color?: string;
  note?: string | null;
  style?: MarkStyle | null;
  status?: MarkStatus;
};
export type MarkChange = {
  add?: NewMark[];
  update?: MarkPatch[];
  remove?: number[];
  restore?: number[];
};
type Scope = {
  sheet: Pick<DrawingSheet, "id" | "projectId" | "sheetNumber">;
  revs: Pick<DrawingRevision, "number">[];
  userId: number;
  /** the caller may change markups other people made */
  mayEditOthers: boolean;
};
type Done = {
  id: number;
  label: string | null;
  kind: string;
  rev: number;
  note: string | null;
};
export type MarkResult = {
  added: Done[];
  updated: Done[];
  removed: Done[];
  restored: Done[];
  /** the status set, when that is all the update did */
  status: MarkStatus | null;
};

const round = (pts: Points): Points =>
  pts.map(([a, b]) => [Math.round(a * 1e5) / 1e5, Math.round(b * 1e5) / 1e5]);
const done = (m: DrawingMark): Done => ({
  id: m.id,
  label: m.label,
  kind: m.kind,
  rev: m.rev,
  note: m.note,
});

export async function applyMarkChanges(
  tx: Tx,
  { sheet, revs, userId, mayEditOthers }: Scope,
  { add = [], update = [], remove = [], restore = [] }: MarkChange
): Promise<MarkResult> {
  const out: MarkResult = {
    added: [],
    updated: [],
    removed: [],
    restored: [],
    status: null,
  };
  for (const a of add) {
    if (!revs.some(r => r.number === a.rev))
      bad(`${sheet.sheetNumber} has no Rev ${a.rev}`);
    const why = markPointsProblem(a.kind, a.points.length);
    if (why) bad(why);
  }

  const ids = [...new Set([...update.map(u => u.id), ...remove, ...restore])];
  const found = ids.length
    ? await tx
        .select()
        .from(drawingMarks)
        .where(
          and(eq(drawingMarks.sheetId, sheet.id), inArray(drawingMarks.id, ids))
        )
        .for("update")
    : [];
  const byId = new Map(found.map(m => [m.id, m]));
  const get = (id: number) =>
    byId.get(id) ?? bad("That markup is no longer on this sheet");
  const mine = (m: DrawingMark) => {
    if (m.createdBy !== userId && !mayEditOthers)
      bad("Only its author or an editor can change this markup");
  };

  for (const u of update) {
    const m = get(u.id);
    if (m.deletedAt) bad("That markup is no longer on this sheet");
    const { id: _id, status, ...look } = u;
    const changed = Object.values(look).some(v => v !== undefined);
    if (changed) mine(m);
    if (look.points) {
      const why = markPointsProblem(m.kind as MarkKind, look.points.length);
      if (why) bad(why);
    }
    const set: Partial<typeof drawingMarks.$inferInsert> = {};
    if (look.points) set.points = round(look.points);
    if (look.color) set.color = look.color;
    if (look.note !== undefined) set.note = look.note?.trim() || null;
    if (look.style !== undefined) set.style = look.style;
    if (status && status !== m.status) {
      set.status = status;
      set.statusBy = status === "open" ? null : userId;
      set.statusAt = status === "open" ? null : new Date();
    }
    if (Object.keys(set).length)
      await tx.update(drawingMarks).set(set).where(eq(drawingMarks.id, m.id));
    out.updated.push({ ...done(m), note: set.note ?? m.note });
    if (status && !changed) out.status = status;
  }

  const gone = remove.map(get).filter(m => !m.deletedAt);
  gone.forEach(mine);
  if (gone.length) {
    await tx
      .update(drawingMarks)
      .set({ deletedAt: new Date() })
      .where(
        inArray(
          drawingMarks.id,
          gone.map(m => m.id)
        )
      );
    out.removed = gone.map(done);
    // removed long ago: past bringing back
    await tx
      .delete(drawingMarks)
      .where(
        and(
          eq(drawingMarks.sheetId, sheet.id),
          isNotNull(drawingMarks.deletedAt),
          lt(
            drawingMarks.deletedAt,
            new Date(Date.now() - MARK_KEEP_DAYS * 86_400_000)
          )
        )
      );
  }

  const back = restore.map(get).filter(m => m.deletedAt);
  back.forEach(mine);

  if (add.length || back.length) {
    const existing = await tx
      .select({ label: drawingMarks.label, deletedAt: drawingMarks.deletedAt })
      .from(drawingMarks)
      .where(eq(drawingMarks.sheetId, sheet.id))
      .for("update");
    const live = existing.filter(e => !e.deletedAt).length;
    if (live + add.length + back.length > MAX_SHEET_MARKS)
      bad(
        `A sheet holds ${MAX_SHEET_MARKS.toLocaleString("en-US")} markups. Remove some before adding more`
      );
    if (back.length) {
      await tx
        .update(drawingMarks)
        .set({ deletedAt: null })
        .where(
          inArray(
            drawingMarks.id,
            back.map(m => m.id)
          )
        );
      out.restored = back.map(done);
    }
    // removed markups keep their number, so N4 never means two different notes
    let last = Math.max(
      0,
      ...existing.map(e => Number(/^N(\d+)$/.exec(e.label ?? "")?.[1] ?? 0))
    );
    for (const a of add) {
      const label = NUMBERED_KINDS.includes(a.kind) ? `N${++last}` : null;
      const note = a.note?.trim() || null;
      const [{ id }] = await tx
        .insert(drawingMarks)
        .values({
          projectId: sheet.projectId,
          sheetId: sheet.id,
          rev: a.rev,
          page: a.page,
          kind: a.kind,
          points: round(a.points),
          color: a.color,
          note,
          style: a.style ?? null,
          label,
          createdBy: userId,
        })
        .$returningId();
      out.added.push({ id, label, kind: a.kind, rev: a.rev, note });
    }
  }
  return out;
}

/** One line for the job's activity: "added a cloud markup N3 on S-101 Rev 0: check weld". */
export function markSummary(r: MarkResult, sheet: string): string | null {
  const say = (verb: string, prep: string, list: Done[]) => {
    if (!list.length) return null;
    const revs = [...new Set(list.map(m => m.rev))].sort((a, b) => a - b);
    const where = `${prep} ${sheet} Rev ${revs.join(", ")}`;
    if (list.length > 1) return `${verb} ${list.length} markups ${where}`;
    const [m] = list;
    const note = m.note?.replace(/\s+/g, " ").slice(0, 120);
    return `${verb} a ${m.kind} markup${m.label ? ` ${m.label}` : ""} ${where}${note ? `: ${note}` : ""}`;
  };
  return (
    [
      say("added", "on", r.added),
      say(
        r.status
          ? `marked ${MARK_STATUS_NAMES[r.status].toLowerCase()}`
          : "changed",
        "on",
        r.updated
      ),
      say("removed", "from", r.removed),
      say("restored", "on", r.restored),
    ]
      .filter(Boolean)
      .join("; ") || null
  );
}
