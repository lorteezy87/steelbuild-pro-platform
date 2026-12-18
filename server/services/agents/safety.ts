import { and, eq, gte, inArray, isNotNull, lte } from "drizzle-orm";
import { certifications, crewRoster, users } from "../../../drizzle/schema";
import { addDays, fmtDay, type AgentFinding } from "../../../shared/agents";
import { mondayOf } from "../../../shared/manpower";
import { certKindLabel } from "../../../shared/safety";
import { jobLabel, listNames, type AgentContext } from "./types";

/**
 * Safety agent.
 * - cert_expiring: someone rostered to an active job this week or later holds a certification that has expired or
 *   expires soon. One finding per person per job, listing every such card.
 */
export async function safetyAgent(c: AgentContext): Promise<AgentFinding[]> {
  const { d, today, jobs } = c;
  if (!jobs.length) return [];
  const byId = new Map(jobs.map(j => [j.id, j]));
  const rostered = await d
    .select({ userId: crewRoster.userId, projectId: crewRoster.projectId })
    .from(crewRoster)
    .where(
      and(
        inArray(
          crewRoster.projectId,
          jobs.map(j => j.id)
        ),
        gte(crewRoster.weekStart, mondayOf(today))
      )
    );
  if (!rostered.length) return [];
  const userIds = Array.from(new Set(rostered.map(r => r.userId)));
  const certs = await d
    .select({
      userId: certifications.userId,
      kind: certifications.kind,
      name: certifications.name,
      expiresOn: certifications.expiresOn,
    })
    .from(certifications)
    .where(
      and(
        inArray(certifications.userId, userIds),
        isNotNull(certifications.expiresOn),
        lte(certifications.expiresOn, addDays(today, c.t.CERT_WINDOW_DAYS))
      )
    );
  if (!certs.length) return [];
  const names = new Map(
    (
      await d
        .select({ id: users.id, name: users.name, isActive: users.isActive })
        .from(users)
        .where(and(inArray(users.id, userIds), eq(users.isActive, true)))
    ).map(u => [u.id, u.name ?? `User ${u.id}`])
  );
  const byUser = new Map<number, typeof certs>();
  for (const cert of certs)
    byUser.set(cert.userId, [...(byUser.get(cert.userId) ?? []), cert]);

  const out: AgentFinding[] = [];
  const seen = new Set<string>();
  for (const r of rostered) {
    const key = `${r.userId}:${r.projectId}`;
    const list = byUser.get(r.userId);
    const who = names.get(r.userId);
    if (seen.has(key) || !list || !who) continue;
    seen.add(key);
    const job = byId.get(r.projectId)!;
    const sorted = [...list].sort((a, b) =>
      a.expiresOn!.localeCompare(b.expiresOn!)
    );
    const expired = sorted.filter(x => x.expiresOn! < today);
    const label = (x: (typeof certs)[number]) =>
      x.name.trim() || certKindLabel(x.kind);
    const lines = sorted.map(
      x =>
        `${label(x)}: ${x.expiresOn! < today ? "expired" : "expires"} ${fmtDay(x.expiresOn)}`
    );
    const to = Array.from(
      new Set([r.userId, ...(job.managerId ? [job.managerId] : [])])
    );
    out.push({
      rule: "cert_expiring",
      subject: `u${r.userId}:p${r.projectId}`,
      projectId: r.projectId,
      severity: expired.length ? "high" : "medium",
      title: expired.length
        ? `${who}: ${expired.length} ${expired.length === 1 ? "certification has" : "certifications have"} expired`
        : `${who}: ${sorted.length} ${sorted.length === 1 ? "certification expires" : "certifications expire"} soon`,
      detail: listNames(sorted.map(label)),
      why:
        `${who} is on the roster for ${jobLabel(job)}.\n` +
        lines.join("\n") +
        `\nWork that needs the card cannot be given to them once it lapses; renewals take lead time.`,
      link: `/crew/certs`,
      needBy: expired.length ? today : sorted[0].expiresOn,
      // No owner set: the job's PM answers for it. The person named usually cannot see the card (below), and a
      // card whose owner cannot see it reaches nobody when it is raised.
      // The same people who keep certifications see this: whoever approves time on the job. The person named
      // is told by the reminder, and sees their own cards under Crew.
      viewPriv: "time.approve",
      decidePriv: "time.approve",
      action: {
        type: "notify",
        userIds: to,
        title: expired.length
          ? `${who}: certification expired`
          : `${who}: certification expires ${fmtDay(sorted[0].expiresOn)}`,
        body: lines.join("; ").slice(0, 500),
        link: `/crew/certs`,
        label: `Remind ${to.length} ${to.length === 1 ? "person" : "people"}`,
      },
    });
  }
  return out;
}
