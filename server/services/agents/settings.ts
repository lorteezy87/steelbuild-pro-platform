import { and, desc, eq, gte, isNull, or } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import {
  agentJobMutes,
  agentRuleChanges,
  agentRuleSettings,
  projects,
  users,
} from "../../../drizzle/schema";
import { AGENT_KEYS, AGENTS } from "../../../shared/agents";
import {
  isRule,
  resolveThresholds,
  ruleKey,
  ruleLabel,
  RULES,
  THRESHOLD_KEYS,
  thresholdError,
  THRESHOLDS,
  type JobMute,
  type ThresholdDef,
  type ThresholdKey,
  type Thresholds,
} from "../../../shared/agentRules";
import { getSetting, setSetting } from "../../bootstrap";
import type { Db } from "../../db";
import { REMIND_ADMIN_DAYS, REMIND_OPEN } from "./remind";

/** Company setting: the thresholds the company changed, as `{ KEY: number }`. Missing keys use the default. */
export const THRESHOLDS_SETTING = "agent_thresholds";
/** The most days between repeat reminders to administrators. */
export const REMIND_ADMIN_MAX_DAYS = 14;

type Change = {
  kind: "rule" | "threshold" | "reminder" | "mute";
  subject: string;
  before: unknown;
  after: unknown;
};
async function logChange(d: Db, userId: number, c: Change) {
  await d.insert(agentRuleChanges).values({ ...c, userId });
}

export async function loadThresholds(): Promise<Thresholds> {
  return resolveThresholds(await getSetting<unknown>(THRESHOLDS_SETTING, null));
}

/** Rules switched off for the company, as `agent:rule`. */
export async function loadOffRules(d: Db): Promise<Set<string>> {
  const rows = await d
    .select({ agent: agentRuleSettings.agent, rule: agentRuleSettings.rule })
    .from(agentRuleSettings)
    .where(eq(agentRuleSettings.enabled, false));
  return new Set(rows.map(r => ruleKey(r.agent, r.rule)));
}

/** Mutes still standing on `today`, for every job or one. */
export async function loadMutes(
  d: Db,
  today: string,
  projectId?: number
): Promise<(JobMute & { id: number })[]> {
  return d
    .select({
      id: agentJobMutes.id,
      projectId: agentJobMutes.projectId,
      agent: agentJobMutes.agent,
      rule: agentJobMutes.rule,
      until: agentJobMutes.until,
    })
    .from(agentJobMutes)
    .where(
      and(
        projectId != null ? eq(agentJobMutes.projectId, projectId) : undefined,
        or(isNull(agentJobMutes.until), gte(agentJobMutes.until, today))
      )
    );
}

/** Everything the Rules screen shows. */
export async function ruleSettings(d: Db) {
  const [off, saved, open, adminDays, changes] = await Promise.all([
    loadOffRules(d),
    getSetting<unknown>(THRESHOLDS_SETTING, null),
    getSetting<boolean>(REMIND_OPEN, true),
    getSetting<number>(REMIND_ADMIN_DAYS, 0),
    d
      .select({
        id: agentRuleChanges.id,
        kind: agentRuleChanges.kind,
        subject: agentRuleChanges.subject,
        before: agentRuleChanges.before,
        after: agentRuleChanges.after,
        at: agentRuleChanges.at,
        userName: users.name,
      })
      .from(agentRuleChanges)
      .leftJoin(users, eq(users.id, agentRuleChanges.userId))
      .orderBy(desc(agentRuleChanges.id))
      .limit(30),
  ]);
  const t = resolveThresholds(saved);
  return {
    agents: AGENT_KEYS.map(agent => ({
      key: agent,
      name: AGENTS[agent].name,
      rules: Object.entries(RULES[agent]).map(([rule, label]) => ({
        rule,
        label,
        enabled: !off.has(ruleKey(agent, rule)),
      })),
    })),
    thresholds: THRESHOLD_KEYS.map(key => {
      const def: ThresholdDef = THRESHOLDS[key];
      return {
        key,
        agent: def.agent,
        label: def.label,
        unit: def.unit,
        value: t[key],
        def: def.def,
        min: def.min,
        max: def.max,
      };
    }),
    reminders: {
      open: open !== false,
      adminDays: Math.max(0, Number(adminDays) || 0),
      adminMaxDays: REMIND_ADMIN_MAX_DAYS,
    },
    changes: changes.map(c => ({
      id: c.id,
      kind: c.kind,
      what: describeChange(c.kind, c.subject),
      before: c.before,
      after: c.after,
      at: c.at.toISOString(),
      userName: c.userName,
    })),
  };
}

/** A change's subject in words, for the change list. */
export function describeChange(kind: string, subject: string): string {
  if (kind === "rule") {
    const [agent, rule] = subject.split(":");
    return `${agent in AGENTS ? AGENTS[agent as keyof typeof AGENTS].name : agent}: ${ruleLabel(agent, rule)}`;
  }
  if (kind === "threshold")
    return subject in THRESHOLDS
      ? THRESHOLDS[subject as ThresholdKey].label
      : subject;
  if (kind === "reminder")
    return subject === REMIND_OPEN
      ? "Reminders about proposals waiting on a decision"
      : "Repeat reminders to administrators";
  return subject;
}

/** Switches one rule on or off for the company. */
export async function setRule(
  d: Db,
  userId: number,
  agent: string,
  rule: string,
  enabled: boolean
) {
  if (!isRule(agent, rule))
    throw new TRPCError({ code: "BAD_REQUEST", message: "Unknown rule." });
  const [row] = await d
    .select()
    .from(agentRuleSettings)
    .where(
      and(eq(agentRuleSettings.agent, agent), eq(agentRuleSettings.rule, rule))
    )
    .limit(1);
  const before = row ? row.enabled : true;
  if (before === enabled) return { enabled };
  if (row)
    await d
      .update(agentRuleSettings)
      .set({ enabled, updatedBy: userId, updatedAt: new Date() })
      .where(eq(agentRuleSettings.id, row.id));
  else
    await d
      .insert(agentRuleSettings)
      .values({ agent, rule, enabled, updatedBy: userId });
  await logChange(d, userId, {
    kind: "rule",
    subject: ruleKey(agent, rule),
    before,
    after: enabled,
  });
  return { enabled };
}

/**
 * Saves a group of thresholds together; a null value puts that one back to its default. All are checked before any
 * is stored, so a change to both pay-application days is judged as the pair it will be.
 */
export async function setThresholds(
  d: Db,
  userId: number,
  values: Partial<Record<ThresholdKey, number | null>>
) {
  const saved = await getSetting<Record<string, unknown> | null>(
    THRESHOLDS_SETTING,
    null
  );
  const current = resolveThresholds(saved);
  const next = { ...current };
  for (const key of THRESHOLD_KEYS) {
    if (!(key in values)) continue;
    const v = values[key] ?? THRESHOLDS[key].def;
    const bad = thresholdError(key, v);
    if (bad)
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: `${THRESHOLDS[key].label}: ${bad}`,
      });
    next[key] = v;
  }
  if (next.PAY_APP_DUE_DAY < next.PAY_APP_FROM_DAY)
    throw new TRPCError({
      code: "BAD_REQUEST",
      message:
        "The pay application cannot be due before the day it is first asked for.",
    });
  const changed = THRESHOLD_KEYS.filter(k => next[k] !== current[k]);
  if (!changed.length) return { changed: 0 };
  // Only what differs from the defaults is stored, so a default changed later reaches every company that kept it.
  const out: Record<string, number> = {};
  for (const k of THRESHOLD_KEYS)
    if (next[k] !== THRESHOLDS[k].def) out[k] = next[k];
  await setSetting(THRESHOLDS_SETTING, out);
  for (const k of changed)
    await logChange(d, userId, {
      kind: "threshold",
      subject: k,
      before: current[k],
      after: next[k],
    });
  return { changed: changed.length };
}

export async function setReminders(
  d: Db,
  userId: number,
  input: { open?: boolean; adminDays?: number }
) {
  if (input.open != null) {
    const before = (await getSetting<boolean>(REMIND_OPEN, true)) !== false;
    if (before !== input.open) {
      await setSetting(REMIND_OPEN, input.open);
      await logChange(d, userId, {
        kind: "reminder",
        subject: REMIND_OPEN,
        before,
        after: input.open,
      });
    }
  }
  if (input.adminDays != null) {
    const before = Math.max(
      0,
      Number(await getSetting<number>(REMIND_ADMIN_DAYS, 0)) || 0
    );
    if (before !== input.adminDays) {
      await setSetting(REMIND_ADMIN_DAYS, input.adminDays);
      await logChange(d, userId, {
        kind: "reminder",
        subject: REMIND_ADMIN_DAYS,
        before,
        after: input.adminDays,
      });
    }
  }
}

/** A mute in words for the change list: "25-101: Deliveries, Load late". */
async function muteSubject(
  d: Db,
  m: { projectId: number; agent: string; rule: string | null }
) {
  const [job] = await d
    .select({ code: projects.code, name: projects.name })
    .from(projects)
    .where(eq(projects.id, m.projectId))
    .limit(1);
  const agent =
    m.agent in AGENTS ? AGENTS[m.agent as keyof typeof AGENTS].name : m.agent;
  return `${job?.code ?? job?.name ?? `Job ${m.projectId}`}: ${agent}, ${
    m.rule ? ruleLabel(m.agent, m.rule) : "every check"
  }`.slice(0, 80);
}

/**
 * Mutes an agent, or one of its rules, on one job. A second mute of the same thing replaces the first. A rule that
 * is switched off for the company is already silent everywhere: muting it on a job is refused, so nobody expects it
 * to come back when the mute ends.
 */
export async function muteJob(
  d: Db,
  userId: number,
  today: string,
  m: {
    projectId: number;
    agent: string;
    rule: string | null;
    until: string | null;
  }
) {
  if (!(m.agent in RULES) || (m.rule != null && !isRule(m.agent, m.rule)))
    throw new TRPCError({ code: "BAD_REQUEST", message: "Unknown rule." });
  if (m.until != null && m.until < today)
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Pick today or a later day.",
    });
  if (m.rule != null && (await loadOffRules(d)).has(ruleKey(m.agent, m.rule)))
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "That rule is switched off for the whole company.",
    });
  const [job] = await d
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.id, m.projectId))
    .limit(1);
  if (!job)
    throw new TRPCError({ code: "NOT_FOUND", message: "Job not found" });
  await d
    .delete(agentJobMutes)
    .where(
      and(
        eq(agentJobMutes.projectId, m.projectId),
        eq(agentJobMutes.agent, m.agent),
        m.rule == null
          ? isNull(agentJobMutes.rule)
          : eq(agentJobMutes.rule, m.rule)
      )
    );
  const [ins] = await d
    .insert(agentJobMutes)
    .values({ ...m, mutedBy: userId })
    .$returningId();
  await logChange(d, userId, {
    kind: "mute",
    subject: await muteSubject(d, m),
    before: null,
    after: m.until ?? "until lifted",
  });
  return { id: ins.id };
}

/** Lifts a mute. Returns the job it was on, so the caller can check the person may change that job. */
export async function muteRow(d: Db, id: number) {
  const [row] = await d
    .select()
    .from(agentJobMutes)
    .where(eq(agentJobMutes.id, id))
    .limit(1);
  return row ?? null;
}

export async function unmuteJob(d: Db, userId: number, id: number) {
  const row = await muteRow(d, id);
  if (!row) return;
  await d.delete(agentJobMutes).where(eq(agentJobMutes.id, id));
  await logChange(d, userId, {
    kind: "mute",
    subject: await muteSubject(d, row),
    before: row.until ?? "until lifted",
    after: null,
  });
}
