import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  like,
  lt,
  lte,
  or,
  sql,
} from "drizzle-orm";
import {
  assistantMemories as mem,
  assistantMemoryLinks as links,
  notifications,
  projects,
} from "../../../drizzle/schema";
import { db } from "../../db";
import type { TrpcContext } from "../../_core/context";
import { hasPriv, requireJobModule } from "../../security/guard";

export const MEMORY_KINDS = [
  "preference",
  "decision",
  "watch",
  "fact",
  "session",
] as const;
export const MEMORY_SCOPES = ["user", "job", "company"] as const;
export const LINK_RELATIONS = [
  "about_job",
  "about_person",
  "about_company",
  "about_sheet",
  "about_piece",
  "supersedes",
] as const;
export type MemoryKind = (typeof MEMORY_KINDS)[number];
export type MemoryScope = (typeof MEMORY_SCOPES)[number];
export type MemoryRow = typeof mem.$inferSelect;
type Ctx = TrpcContext & { user: NonNullable<TrpcContext["user"]> };

/** Mentions money: loaded only for people with the financials privilege on that job. */
export function looksFinancial(body: string): boolean {
  return /\$\s?\d|\b(cost|costs|rate|rates|margin|budget|contract value|invoice|billing|billed|retainage|wage|wages|salary|pay ?rate|markup|profit)\b/i.test(
    body
  );
}

/** Things memory never holds, even when asked. Returns the reason, or null when the note is allowed. */
export function forbiddenReason(body: string): string | null {
  if (
    /\b(password|passcode|api[ _-]?key|secret key|access token|bearer token|private key|encryption key|setup code)\b/i.test(
      body
    ) ||
    /\b(sk|pk|rk)[-_][A-Za-z0-9_-]{16,}\b/.test(body)
  )
    return "passwords, keys and tokens are never stored";
  if (
    /\b\d{3}-\d{2}-\d{4}\b/.test(body) ||
    /\b(ssn|social security|driver'?s licen[cs]e number|bank account|routing number|card number)\b/i.test(
      body
    )
  )
    return "ID and account numbers are never stored";
  if (
    /\b(wage|wages|salary|pay ?rate|hourly pay|paid|makes|earns)\b/i.test(
      body
    ) &&
    /\$\s?\d|\b\d+(\.\d+)?\s?(\/|per)\s?(hr|hour)\b/i.test(body)
  )
    return "worker pay is never stored; it lives in Resources";
  if (
    /\b(diagnos|medical|medication|injur(y|ed) history|disabilit|immigration|visa status|citizenship|arrest|criminal|write-?up|disciplin|drug test)\w*/i.test(
      body
    )
  )
    return "health, discipline and immigration details about people are never stored";
  return null;
}

async function canSeeJob(ctx: Ctx, projectId: number) {
  try {
    await requireJobModule(ctx, projectId, "project.view");
    return true;
  } catch {
    return false;
  }
}
const canSeeMoney = (ctx: Ctx, projectId: number) =>
  hasPriv(ctx, "project.financials", projectId).catch(() => false);

/** May this user read this row? Same rules as the screens. */
export async function canRead(ctx: Ctx, m: MemoryRow): Promise<boolean> {
  if (m.scope === "user") return m.ownerUserId === ctx.user.id;
  if (m.scope === "job") {
    if (!m.projectId || !(await canSeeJob(ctx, m.projectId))) return false;
    return !m.financial || (await canSeeMoney(ctx, m.projectId));
  }
  return !m.financial || ctx.user.role === "admin";
}

const touch = async (ids: number[]) => {
  if (ids.length)
    await (await db())
      .update(mem)
      .set({ lastUsedAt: new Date() })
      .where(inArray(mem.id, ids));
};

/**
 * Up to ~25 notes for a conversation: the user's preferences, the open job's watch items, decisions and facts,
 * company-wide notes, the last session note, and keyword hits for the question. Fails soft: on any error the
 * assistant answers from live data and is told memory was unavailable.
 */
export async function loadMemory(
  ctx: Ctx,
  at: { projectId?: number | null; question?: string }
) {
  try {
    const d = await db();
    const job =
      at.projectId && (await canSeeJob(ctx, at.projectId))
        ? at.projectId
        : null;
    const money = job ? await canSeeMoney(ctx, job) : false;
    const active = eq(mem.status, "active");
    const noMoney = money ? undefined : eq(mem.financial, false);
    const mine = eq(mem.ownerUserId, ctx.user.id);
    const words = [
      ...new Set(
        (at.question ?? "").match(/[A-Za-z0-9][A-Za-z0-9.#/-]{2,}/g) ?? []
      ),
    ]
      .filter(w => /\d/.test(w) || w.length >= 5)
      .slice(0, 6);
    const [prefs, watch, jobNotes, company, session, hits] = await Promise.all([
      d
        .select()
        .from(mem)
        .where(
          and(active, mine, eq(mem.scope, "user"), eq(mem.kind, "preference"))
        )
        .orderBy(desc(mem.lastUsedAt))
        .limit(8),
      job
        ? d
            .select()
            .from(mem)
            .where(
              and(
                active,
                noMoney,
                eq(mem.projectId, job),
                eq(mem.kind, "watch")
              )
            )
            .orderBy(asc(mem.createdAt))
            .limit(6)
        : [],
      job
        ? d
            .select()
            .from(mem)
            .where(
              and(
                active,
                noMoney,
                eq(mem.projectId, job),
                inArray(mem.kind, ["decision", "fact"])
              )
            )
            .orderBy(desc(mem.lastUsedAt), desc(mem.id))
            .limit(8)
        : [],
      d
        .select()
        .from(mem)
        .where(
          and(
            active,
            eq(mem.scope, "company"),
            ctx.user.role === "admin" ? undefined : eq(mem.financial, false)
          )
        )
        .orderBy(desc(mem.lastUsedAt), desc(mem.id))
        .limit(5),
      d
        .select()
        .from(mem)
        .where(and(active, mine, eq(mem.kind, "session")))
        .orderBy(desc(mem.id))
        .limit(1),
      words.length
        ? d
            .select()
            .from(mem)
            .where(
              and(
                active,
                or(
                  ...words.map(w =>
                    like(mem.body, `%${w.replace(/[%_\\]/g, "\\$&")}%`)
                  )
                )
              )
            )
            .orderBy(desc(mem.id))
            .limit(12)
        : [],
    ]);
    const seen = new Set<number>();
    const rows: MemoryRow[] = [];
    for (const r of [...prefs, ...watch, ...jobNotes, ...company, ...session])
      if (!seen.has(r.id)) {
        seen.add(r.id);
        rows.push(r);
      }
    // Keyword hits can come from other jobs: each is permission-checked individually.
    for (const r of hits)
      if (!seen.has(r.id) && rows.length < 28 && (await canRead(ctx, r))) {
        seen.add(r.id);
        rows.push(r);
      }
    void touch(rows.map(r => r.id)).catch(() => {});
    return { ok: true as const, rows };
  } catch {
    return { ok: false as const, rows: [] as MemoryRow[] };
  }
}

export type RememberInput = {
  kind: MemoryKind;
  scope: MemoryScope;
  body: string;
  projectId?: number | null;
  source?: "stated" | "confirmed" | "learned";
  dueDate?: string | null;
  supersedesId?: number | null;
  links?: { relation: (typeof LINK_RELATIONS)[number]; targetId: string }[];
};
export type RememberResult =
  | { ok: true; id: number; superseded: number | null }
  | { ok: false; reason: string };

/** Save a note. Refuses forbidden content and anything the user could not see; supersedes instead of editing. */
export async function remember(
  ctx: Ctx,
  input: RememberInput
): Promise<RememberResult> {
  const body = input.body.replace(/\s+/g, " ").trim().slice(0, 600);
  if (body.length < 4) return { ok: false, reason: "nothing to remember" };
  const forbidden = forbiddenReason(body);
  if (forbidden) return { ok: false, reason: forbidden };
  let scope = input.scope;
  let projectId: number | null = null;
  if (input.kind === "preference" || input.kind === "session") scope = "user";
  if (scope === "job") {
    if (!input.projectId)
      return {
        ok: false,
        reason: "a job note needs a job; open the job first",
      };
    if (!(await canSeeJob(ctx, input.projectId)))
      return { ok: false, reason: "you cannot open that job" };
    projectId = input.projectId;
  }
  if (scope === "company" && ctx.user.role !== "admin")
    return {
      ok: false,
      reason: "only an administrator can save company-wide notes",
    };
  if (input.kind === "watch" && scope !== "job")
    return { ok: false, reason: "a watch item must belong to a job" };
  const financial = looksFinancial(body);
  if (financial && projectId && !(await canSeeMoney(ctx, projectId)))
    return {
      ok: false,
      reason: "you do not have financial access on that job",
    };
  const d = await db();
  return d.transaction(async tx => {
    let superseded: number | null = null;
    if (input.supersedesId) {
      const [old] = await tx
        .select()
        .from(mem)
        .where(eq(mem.id, input.supersedesId))
        .limit(1)
        .for("update");
      if (old && old.status === "active" && (await canRead(ctx, old))) {
        // A job decision is the maker's or a manager's to change.
        if (
          old.kind === "decision" &&
          old.createdBy !== ctx.user.id &&
          ctx.user.role !== "admin"
        )
          return {
            ok: false as const,
            reason:
              "that decision was recorded by someone else; ask them or an administrator to change it",
          };
        await tx
          .update(mem)
          .set({ status: "superseded" })
          .where(eq(mem.id, old.id));
        superseded = old.id;
      }
    }
    // Same note already active in the same place: keep one.
    const [same] = await tx
      .select({ id: mem.id })
      .from(mem)
      .where(
        and(
          eq(mem.status, "active"),
          eq(mem.kind, input.kind),
          eq(mem.scope, scope),
          eq(mem.body, body),
          projectId ? eq(mem.projectId, projectId) : isNull(mem.projectId),
          scope === "user" ? eq(mem.ownerUserId, ctx.user.id) : undefined
        )
      )
      .limit(1);
    if (same) return { ok: true as const, id: same.id, superseded };
    const [res] = await tx.insert(mem).values({
      kind: input.kind,
      scope,
      body,
      projectId,
      ownerUserId: scope === "user" ? ctx.user.id : null,
      source: input.source ?? "stated",
      status: input.source === "learned" ? "pending" : "active",
      financial,
      createdBy: ctx.user.id,
      dueDate:
        input.kind === "watch" &&
        input.dueDate &&
        /^\d{4}-\d{2}-\d{2}$/.test(input.dueDate)
          ? input.dueDate
          : null,
    });
    const id = Number(res.insertId);
    const rows = [
      ...(projectId
        ? [{ relation: "about_job", targetId: String(projectId) }]
        : []),
      ...(superseded
        ? [{ relation: "supersedes", targetId: String(superseded) }]
        : []),
      ...(input.links ?? [])
        .filter(
          l => LINK_RELATIONS.includes(l.relation) && l.targetId.length <= 64
        )
        .slice(0, 6),
    ];
    const unique = [
      ...new Map(rows.map(r => [`${r.relation}:${r.targetId}`, r])).values(),
    ];
    if (unique.length)
      await tx.insert(links).values(unique.map(r => ({ memoryId: id, ...r })));
    return { ok: true as const, id, superseded };
  });
}

/** May this user change or remove this row? Their own notes, notes they created, or anything for an admin. */
const canChange = (ctx: Ctx, m: MemoryRow) =>
  ctx.user.role === "admin" ||
  m.createdBy === ctx.user.id ||
  (m.scope === "user" && m.ownerUserId === ctx.user.id);

export async function resolveWatch(ctx: Ctx, id: number) {
  const d = await db();
  const [m] = await d.select().from(mem).where(eq(mem.id, id)).limit(1);
  if (!m || m.kind !== "watch" || !(await canRead(ctx, m)))
    return { ok: false as const, reason: "watch item not found" };
  await d
    .update(mem)
    .set({ status: "resolved", lastUsedAt: new Date() })
    .where(eq(mem.id, id));
  return { ok: true as const };
}

/** Real delete, with its links. */
export async function forget(ctx: Ctx, id: number) {
  const d = await db();
  const [m] = await d.select().from(mem).where(eq(mem.id, id)).limit(1);
  if (!m || !(await canRead(ctx, m)) || !canChange(ctx, m))
    return {
      ok: false as const,
      reason: "note not found, or not yours to delete",
    };
  await d.transaction(async tx => {
    await tx.delete(links).where(eq(links.memoryId, id));
    await tx.delete(mem).where(eq(mem.id, id));
  });
  return { ok: true as const };
}

export async function forgetAllMine(ctx: Ctx) {
  const d = await db();
  const rows = await d
    .select({ id: mem.id })
    .from(mem)
    .where(and(eq(mem.scope, "user"), eq(mem.ownerUserId, ctx.user.id)));
  if (!rows.length) return { deleted: 0 };
  await d.transaction(async tx => {
    await tx.delete(links).where(
      inArray(
        links.memoryId,
        rows.map(r => r.id)
      )
    );
    await tx.delete(mem).where(
      inArray(
        mem.id,
        rows.map(r => r.id)
      )
    );
  });
  return { deleted: rows.length };
}

/** Everything this user may see, for the review screen: newest first, with job names and whether they can change it. */
export async function listVisible(
  ctx: Ctx,
  opts: { includeHistory?: boolean } = {}
) {
  const d = await db();
  const rows = await d
    .select()
    .from(mem)
    .where(
      opts.includeHistory
        ? undefined
        : inArray(mem.status, ["active", "pending"])
    )
    .orderBy(desc(mem.id))
    .limit(1000);
  const jobs = new Map(
    (
      await d
        .select({ id: projects.id, code: projects.code, name: projects.name })
        .from(projects)
    ).map(p => [p.id, p])
  );
  const out = [];
  for (const m of rows) {
    if (!(await canRead(ctx, m))) continue;
    const p = m.projectId ? jobs.get(m.projectId) : null;
    out.push({
      ...m,
      jobLabel: p ? [p.code, p.name].filter(Boolean).join(" · ") : null,
      canChange: canChange(ctx, m),
    });
  }
  return out;
}

/**
 * Nightly: expire session notes (30 d) and unanswered suggestions (14 d), drop resolved watch items (90 d) and
 * superseded rows (2 y), flag unused facts for review (12 mo), and notify the creator of watch items now due.
 */
export async function memoryMaintenance(today: string) {
  const d = await db();
  const ago = (days: number) =>
    new Date(Date.parse(`${today}T00:00:00Z`) - days * 86_400_000);
  const drop = async (where: ReturnType<typeof and>) => {
    const ids = (await d.select({ id: mem.id }).from(mem).where(where)).map(
      r => r.id
    );
    if (!ids.length) return 0;
    await d.delete(links).where(inArray(links.memoryId, ids));
    await d.delete(mem).where(inArray(mem.id, ids));
    return ids.length;
  };
  const removed =
    (await drop(and(eq(mem.kind, "session"), lt(mem.createdAt, ago(30))))) +
    (await drop(and(eq(mem.status, "pending"), lt(mem.createdAt, ago(14))))) +
    (await drop(
      and(
        eq(mem.status, "resolved"),
        lt(sql`COALESCE(${mem.lastUsedAt}, ${mem.createdAt})`, ago(90))
      )
    )) +
    (await drop(
      and(eq(mem.status, "superseded"), lt(mem.createdAt, ago(730)))
    ));
  await d
    .update(mem)
    .set({ reviewAfter: today })
    .where(
      and(
        eq(mem.kind, "fact"),
        eq(mem.status, "active"),
        isNull(mem.reviewAfter),
        lt(sql`COALESCE(${mem.lastUsedAt}, ${mem.createdAt})`, ago(365))
      )
    );
  const due = await d
    .select()
    .from(mem)
    .where(
      and(
        eq(mem.kind, "watch"),
        eq(mem.status, "active"),
        isNotNull(mem.dueDate),
        lte(mem.dueDate, today),
        isNull(mem.notifiedAt)
      )
    );
  for (const w of due) {
    await d.transaction(async tx => {
      const [fresh] = await tx
        .select()
        .from(mem)
        .where(and(eq(mem.id, w.id), isNull(mem.notifiedAt)))
        .limit(1)
        .for("update");
      if (!fresh) return;
      await tx.insert(notifications).values({
        userId: w.createdBy,
        title: "Watch item due",
        body: w.body.slice(0, 500),
        link: w.projectId ? `/jobs/${w.projectId}` : null,
      });
      await tx
        .update(mem)
        .set({ notifiedAt: new Date() })
        .where(eq(mem.id, w.id));
    });
  }
  return { removed, notified: due.length };
}
