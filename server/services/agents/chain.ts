import { THRESHOLDS } from "../../../shared/agentRules";
import { and, eq, gte, inArray, lte, sql } from "drizzle-orm";
import {
  companies,
  crewRoster,
  deliveries,
  drawingSheets,
  manpowerNeeds,
  tasks,
} from "../../../drizzle/schema";
import {
  addDays,
  fmtDay,
  type AgentFinding,
  type ChainLink,
} from "../../../shared/agents";
import { mondayOf } from "../../../shared/manpower";
import { SHEET_STATUSES, type SheetStatus } from "../../../shared/drawings";
import { ballOwner } from "./drawings";
import { listNames, type AgentContext } from "./types";

/** Sequences starting within this many days are traced end to end. */
export const CHAIN_WINDOW_DAYS = THRESHOLDS.CHAIN_WINDOW_DAYS.def;
/** A load needed within this many days with no promise date is a broken link. */
export const CHAIN_PROMISE_DAYS = THRESHOLDS.CHAIN_PROMISE_DAYS.def;

const daysBetween = (a: string, b: string) =>
  Math.round(
    (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000
  );

export type ChainSheet = {
  sheetNumber: string;
  status: string;
  ballInCourt: string | null;
  sentDate: string | null;
};
export type ChainLoad = {
  loadNumber: string;
  needDate: string | null;
  promisedDate: string | null;
  shippedDate: string | null;
  receivedDate: string | null;
  fabricator: string | null;
};
export type ChainInput = {
  today: string;
  seq: { id: number; projectId: number; name: string; startDate: string };
  managerId: number | null;
  jobCode: string;
  /** The sequence's sheets, as they stood on `today`. */
  sheets: ChainSheet[];
  /** Its loads, as they stood on `today`. */
  loads: ChainLoad[];
  /** Headcount the look-ahead needs on the start day, and people rostered to the job that week. */
  crew: { needed: number | null; rostered: number };
  /** A load needed within this many days with no promise date is a broken link. Defaults to `CHAIN_PROMISE_DAYS`. */
  promiseDays?: number;
};

/**
 * One sequence traced from drawings through fabrication and loads to the crew booked for its start. Raises a linked
 * risk when an upstream link is broken and something downstream is waiting on it: sheets not released while loads are
 * still to ship or a crew is booked, or loads at risk while a crew is booked. Pure: the replay runs the same function.
 */
export function evaluateChain(i: ChainInput): AgentFinding | null {
  const promiseDays = i.promiseDays ?? CHAIN_PROMISE_DAYS;
  const { today, seq } = i;
  const start = seq.startDate;
  const days = daysBetween(today, start);

  const open = i.sheets.filter(s => s.status !== "REL");
  const drawingsOk = open.length === 0;
  const drawingsText = !i.sheets.length
    ? "No sheets tied to this sequence."
    : drawingsOk
      ? `All ${i.sheets.length} sheets released.`
      : `${open.length} of ${i.sheets.length} sheets not released: ` +
        listNames(
          open.map(
            s =>
              `${s.sheetNumber} ${(SHEET_STATUSES[s.status as SheetStatus] ?? s.status).toLowerCase()}${s.ballInCourt ? ` (${s.ballInCourt})` : ""}`
          ),
          4
        ) +
        ".";

  const pending = i.loads.filter(l => !l.receivedDate);
  const unshipped = pending.filter(l => !l.shippedDate);
  const atRisk: { load: ChainLoad; why: string; slip: number }[] = [];
  for (const l of pending) {
    const need = l.needDate ?? start;
    if (need < today)
      atRisk.push({
        load: l,
        why: `needed ${fmtDay(need)}, not on site`,
        slip: daysBetween(need, today),
      });
    else if (l.promisedDate && l.promisedDate > need)
      atRisk.push({
        load: l,
        why: `promised ${fmtDay(l.promisedDate)}, needed ${fmtDay(need)}`,
        slip: daysBetween(need, l.promisedDate),
      });
    else if (
      !l.promisedDate &&
      !l.shippedDate &&
      need <= addDays(today, promiseDays)
    )
      atRisk.push({
        load: l,
        why: `needed ${fmtDay(need)}, no promise date`,
        slip: 0,
      });
    else if (!drawingsOk && !l.shippedDate)
      atRisk.push({
        load: l,
        why: "can't be finished until its sheets are released",
        slip: 0,
      });
  }
  const fabOk = atRisk.length === 0;
  const fabText = !i.loads.length
    ? "No loads tied to this sequence."
    : fabOk
      ? `${i.loads.length - pending.length} of ${i.loads.length} loads received, the rest on time.`
      : `${atRisk.length} of ${i.loads.length} loads at risk: ` +
        listNames(
          atRisk.map(a => `load ${a.load.loadNumber} ${a.why}`),
          3
        ) +
        ".";

  const booked = (i.crew.needed ?? 0) > 0 || i.crew.rostered > 0;
  const size = Math.max(i.crew.needed ?? 0, i.crew.rostered);
  const crewText = booked
    ? `Crew of ${size} booked for the ${fmtDay(start)} start.`
    : `No crew booked for the ${fmtDay(start)} start yet.`;

  const broken =
    (!drawingsOk && (unshipped.length > 0 || booked)) || (!fabOk && booked);
  if (!broken) return null;

  const links: ChainLink[] = [
    { stage: "drawings", ok: drawingsOk, text: drawingsText },
    { stage: "fab", ok: fabOk, text: fabText },
    { stage: "crew", ok: booked && drawingsOk && fabOk, text: crewText },
  ];
  const slip = Math.max(0, ...atRisk.map(a => a.slip));
  const owner = !drawingsOk
    ? (ballOwner(open) ?? { name: "Detailer" })
    : { name: atRisk[0].load.fabricator ?? "Fabricator" };
  const firstBroken = !drawingsOk ? "drawings" : "loads";
  return {
    rule: "sequence",
    subject: `t${seq.id}`,
    projectId: seq.projectId,
    severity: booked && days <= 7 ? "high" : booked ? "medium" : "low",
    title:
      `${seq.name}: ` +
      [
        !drawingsOk
          ? `${open.length} ${open.length === 1 ? "sheet" : "sheets"} not released`
          : null,
        !fabOk
          ? `${atRisk.length} ${atRisk.length === 1 ? "load" : "loads"} at risk`
          : null,
        booked ? `crew of ${size} booked ${fmtDay(start)}` : null,
      ]
        .filter(Boolean)
        .join(", "),
    detail: `Starts ${fmtDay(start)}, in ${days} ${days === 1 ? "day" : "days"}`,
    why:
      `${seq.name} starts ${fmtDay(start)}. Each link below feeds the next, so a break upstream lands on the crew:\n` +
      `Drawings: ${drawingsText}\nFabrication and loads: ${fabText}\nCrew: ${crewText}\n` +
      (booked
        ? `If the ${firstBroken} are not cleared in time, the crew booked for the start stands by or moves.`
        : `No crew is booked yet, so there is still room to move the start instead of paying for standby.`) +
      (slip > 0
        ? ` The latest load points to about ${slip} ${slip === 1 ? "day" : "days"} of slip.`
        : ""),
    link: `/jobs/${seq.projectId}/deliveries`,
    needBy:
      addDays(start, -promiseDays) < today
        ? today
        : addDays(start, -promiseDays),
    taskIds: [seq.id],
    owner,
    delayDays: slip > 0 ? slip : booked ? 1 : null,
    links,
    action: i.managerId
      ? {
          type: "notify",
          userIds: [i.managerId],
          title: `${i.jobCode}: ${seq.name} at risk from ${firstBroken}`,
          body: `${seq.name} starts ${fmtDay(start)}. ${drawingsText} ${fabText} ${crewText}`,
          link: `/jobs/${seq.projectId}/deliveries`,
          label: "Alert the PM",
        }
      : null,
    decidePriv: "delivery.edit",
  };
}

/** Linked risks: every sequence starting within three weeks, traced through its sheets, loads and crew. */
export async function chainAgent(c: AgentContext): Promise<AgentFinding[]> {
  const { d, today, jobs } = c;
  if (!jobs.length) return [];
  const byId = new Map(jobs.map(j => [j.id, j]));
  const seqs = await d
    .select({
      id: tasks.id,
      projectId: tasks.projectId,
      name: tasks.name,
      startDate: tasks.startDate,
    })
    .from(tasks)
    .where(
      and(
        inArray(
          tasks.projectId,
          jobs.map(j => j.id)
        ),
        eq(tasks.kind, "sequence"),
        eq(tasks.status, "not_started"),
        eq(tasks.datesTbd, false),
        gte(tasks.startDate, today),
        lte(tasks.startDate, addDays(today, c.t.CHAIN_WINDOW_DAYS))
      )
    );
  if (!seqs.length) return [];
  const seqIds = seqs.map(s => s.id);
  const [sheets, loads, needs, roster] = await Promise.all([
    d
      .select({
        seq: drawingSheets.sequenceTaskId,
        sheetNumber: drawingSheets.sheetNumber,
        status: drawingSheets.status,
        ballInCourt: drawingSheets.ballInCourt,
        sentDate: drawingSheets.sentDate,
      })
      .from(drawingSheets)
      .where(inArray(drawingSheets.sequenceTaskId, seqIds)),
    d
      .select({
        seq: deliveries.sequenceTaskId,
        loadNumber: deliveries.loadNumber,
        needDate: deliveries.needDate,
        promisedDate: deliveries.promisedDate,
        shippedDate: deliveries.shippedDate,
        receivedDate: deliveries.receivedDate,
        fabricator: companies.name,
      })
      .from(deliveries)
      .leftJoin(companies, eq(companies.id, deliveries.fabricatorCompanyId))
      .where(inArray(deliveries.sequenceTaskId, seqIds)),
    d
      .select({
        projectId: manpowerNeeds.projectId,
        day: manpowerNeeds.day,
        headcount: manpowerNeeds.headcount,
      })
      .from(manpowerNeeds)
      .where(
        and(
          inArray(
            manpowerNeeds.projectId,
            seqs.map(s => s.projectId)
          ),
          inArray(
            manpowerNeeds.day,
            seqs.map(s => s.startDate!)
          )
        )
      ),
    d
      .select({
        projectId: crewRoster.projectId,
        weekStart: crewRoster.weekStart,
        n: sql<number>`count(*)`,
      })
      .from(crewRoster)
      .where(
        and(
          inArray(
            crewRoster.projectId,
            seqs.map(s => s.projectId)
          ),
          inArray(
            crewRoster.weekStart,
            seqs.map(s => mondayOf(s.startDate!))
          )
        )
      )
      .groupBy(crewRoster.projectId, crewRoster.weekStart),
  ]);
  const out: AgentFinding[] = [];
  for (const s of seqs) {
    const job = byId.get(s.projectId)!;
    const f = evaluateChain({
      today,
      promiseDays: c.t.CHAIN_PROMISE_DAYS,
      seq: { ...s, startDate: s.startDate! },
      managerId: job.managerId,
      jobCode: job.code ?? job.name,
      sheets: sheets.filter(x => x.seq === s.id),
      loads: loads.filter(x => x.seq === s.id),
      crew: {
        needed:
          needs.find(n => n.projectId === s.projectId && n.day === s.startDate)
            ?.headcount ?? null,
        rostered: Number(
          roster.find(
            r =>
              r.projectId === s.projectId &&
              r.weekStart === mondayOf(s.startDate!)
          )?.n ?? 0
        ),
      },
    });
    if (f) out.push(f);
  }
  return out;
}
