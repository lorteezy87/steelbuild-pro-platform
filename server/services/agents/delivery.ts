import { THRESHOLDS } from "../../../shared/agentRules";
import { and, eq, inArray, isNull, or } from "drizzle-orm";
import { companies, deliveries, tasks, wfItems } from "../../../drizzle/schema";
import {
  addDays,
  fmtDay,
  type AgentAction,
  type AgentFinding,
} from "../../../shared/agents";
import { jobLabel, type AgentContext } from "./types";

/** Loads needed within this many days must have a promise date. */
export const PROMISE_WINDOW_DAYS = THRESHOLDS.PROMISE_WINDOW_DAYS.def;
/** Shipped this many days ago and still not received. */
export const IN_TRANSIT_DAYS = THRESHOLDS.IN_TRANSIT_DAYS.def;

const daysBetween = (a: string, b: string) =>
  Math.round(
    (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000
  );

/**
 * Deliveries agent. Loads are the fabricator's; the erector's job is to know early and hold the fabricator to dates.
 * - no_promise: needed within a week, no promise date from the fabricator.
 * - promised_late: promised after the day the sequence needs it.
 * - late: need date passed, not received.
 * - in_transit: shipped days ago, not received.
 * - short: received short or damaged, and no delivery issue or backcharge points at the load.
 */
export async function deliveryAgent(c: AgentContext): Promise<AgentFinding[]> {
  const { d, today, jobs } = c;
  if (!jobs.length) return [];
  const byId = new Map(jobs.map(j => [j.id, j]));
  const loads = await d
    .select({
      id: deliveries.id,
      projectId: deliveries.projectId,
      sequenceTaskId: deliveries.sequenceTaskId,
      loadNumber: deliveries.loadNumber,
      description: deliveries.description,
      needDate: deliveries.needDate,
      promisedDate: deliveries.promisedDate,
      shippedDate: deliveries.shippedDate,
      receivedDate: deliveries.receivedDate,
      status: deliveries.status,
      tons: deliveries.tons,
      pieces: deliveries.pieces,
      shortageNotes: deliveries.shortageNotes,
      fabricator: companies.name,
      sequence: tasks.name,
    })
    .from(deliveries)
    .leftJoin(companies, eq(companies.id, deliveries.fabricatorCompanyId))
    .leftJoin(tasks, eq(tasks.id, deliveries.sequenceTaskId))
    .where(
      and(
        inArray(
          deliveries.projectId,
          jobs.map(j => j.id)
        ),
        or(
          // Still to come, or received short or damaged.
          isNull(deliveries.receivedDate),
          inArray(deliveries.status, ["received_short", "damaged"])
        )
      )
    );
  const flagged = loads
    .filter(l => ["received_short", "damaged"].includes(l.status))
    .map(l => l.id);
  const followed = new Set(
    flagged.length
      ? (
          await d
            .select({ id: wfItems.linkedDeliveryId })
            .from(wfItems)
            .where(inArray(wfItems.linkedDeliveryId, flagged))
        ).map(r => r.id)
      : []
  );
  const out: AgentFinding[] = [];
  for (const l of loads) {
    const job = byId.get(l.projectId)!;
    const pm = job.managerId;
    const load = `Load ${l.loadNumber}${l.sequence ? ` (${l.sequence})` : ""}`;
    const fab = l.fabricator ?? "the fabricator";
    // The fabricator owns the ship date; the sequence the load feeds is what it holds up.
    const fabOwner = { name: l.fabricator ?? "Fabricator" };
    const taskIds = l.sequenceTaskId ? [l.sequenceTaskId] : [];
    const link = `/jobs/${l.projectId}/deliveries`;
    const received = ["received", "received_short", "damaged"].includes(
      l.status
    );
    const notifyPm = (
      title: string,
      body: string,
      label: string
    ): AgentAction | null =>
      pm
        ? {
            type: "notify",
            userIds: [pm],
            title,
            body,
            link,
            label,
          }
        : null;

    if (["received_short", "damaged"].includes(l.status)) {
      if (followed.has(l.id)) continue;
      const what = l.status === "damaged" ? "damaged" : "short";
      out.push({
        rule: "short",
        subject: `d${l.id}`,
        projectId: l.projectId,
        severity: "high",
        title: `${load} received ${what}, no delivery issue`,
        detail: l.shortageNotes ?? fab,
        why:
          `${load} from ${fab} was received ${what}${l.receivedDate ? ` on ${fmtDay(l.receivedDate)}` : ""}` +
          `${l.shortageNotes ? `: ${l.shortageNotes}` : ""}. No delivery issue or backcharge is linked to it, ` +
          `so the fabricator has no written notice and the cost of the shortage or repair is not tracked.`,
        link,
        needBy: today,
        taskIds,
        action: {
          type: "create_log",
          appKey: "delivery_issue",
          projectId: l.projectId,
          title: `${load} received ${what}`,
          description:
            `${load} from ${fab}, received ${what}${l.receivedDate ? ` ${l.receivedDate}` : ""}.` +
            (l.shortageNotes ? `\n\n${l.shortageNotes}` : ""),
          linkedDeliveryId: l.id,
          customFields: {
            load_number: l.loadNumber,
            issue_type: l.status === "damaged" ? "damaged" : "short",
          },
          label: "Open a delivery issue",
        },
        decidePriv: "log.create",
      });
      continue;
    }
    if (received || !l.needDate) continue;

    if (l.needDate < today) {
      const late = daysBetween(l.needDate, today);
      out.push({
        rule: "late",
        subject: `d${l.id}`,
        projectId: l.projectId,
        severity: "high",
        title: `${load} ${late} ${late === 1 ? "day" : "days"} late`,
        detail: `Needed ${fmtDay(l.needDate)}${l.shippedDate ? `, shipped ${fmtDay(l.shippedDate)}` : ", not shipped"}`,
        why:
          `${load} from ${fab} was needed on site ${fmtDay(l.needDate)} and has not been received. ` +
          (l.shippedDate
            ? `It shipped ${fmtDay(l.shippedDate)}. `
            : `It has not shipped${l.promisedDate ? `; the promise date was ${fmtDay(l.promisedDate)}` : ""}. `) +
          `If the crew is waiting on it, this is standby time and may need a delay notice.`,
        link,
        needBy: today,
        taskIds,
        owner: fabOwner,
        delayDays: late,
        action: notifyPm(
          `${job.code ?? job.name}: ${load} is late`,
          `${load} from ${fab} was needed ${fmtDay(l.needDate)} and is not on site. Get a firm ship date and decide whether a delay notice is needed.`,
          "Remind the PM"
        ),
        decidePriv: "delivery.edit",
      });
      continue;
    }
    if (
      l.shippedDate &&
      l.shippedDate <= addDays(today, -c.t.IN_TRANSIT_DAYS) &&
      !l.receivedDate
    ) {
      out.push({
        rule: "in_transit",
        subject: `d${l.id}`,
        projectId: l.projectId,
        severity: "medium",
        title: `${load} shipped ${fmtDay(l.shippedDate)}, not received`,
        detail: `Needed ${fmtDay(l.needDate)}`,
        why:
          `${load} shipped ${fmtDay(l.shippedDate)}, ${daysBetween(l.shippedDate, today)} days ago, and is not marked received. ` +
          `Either it arrived and the receipt was not entered, or it is held up in transit.`,
        link,
        taskIds,
        owner: fabOwner,
      });
    }
    if (l.promisedDate && l.promisedDate > l.needDate) {
      const days = daysBetween(l.needDate, l.promisedDate);
      out.push({
        rule: "promised_late",
        subject: `d${l.id}`,
        projectId: l.projectId,
        severity:
          l.needDate <= addDays(today, c.t.PROMISE_WINDOW_DAYS)
            ? "high"
            : "medium",
        title: `${load} promised ${days} ${days === 1 ? "day" : "days"} after need`,
        detail: `Need ${fmtDay(l.needDate)}, promised ${fmtDay(l.promisedDate)}`,
        why:
          `${fab} promised ${load} for ${fmtDay(l.promisedDate)}, but ${jobLabel(job)} needs it ${fmtDay(l.needDate)}. ` +
          `Unless the date improves, the sequence it feeds will slip or the crew will stand by.`,
        link,
        needBy:
          addDays(l.needDate, -c.t.PROMISE_WINDOW_DAYS) < today
            ? today
            : addDays(l.needDate, -c.t.PROMISE_WINDOW_DAYS),
        taskIds,
        owner: fabOwner,
        delayDays: days,
      });
    } else if (
      !l.promisedDate &&
      l.status === "scheduled" &&
      l.needDate <= addDays(today, c.t.PROMISE_WINDOW_DAYS)
    ) {
      const days = daysBetween(today, l.needDate);
      out.push({
        rule: "no_promise",
        subject: `d${l.id}`,
        projectId: l.projectId,
        severity: days <= 2 ? "high" : "medium",
        title: `${load} needed in ${days} ${days === 1 ? "day" : "days"}, no promise date`,
        detail: fab,
        why:
          `${load} is needed on site ${fmtDay(l.needDate)} and ${fab} has not given a promise date. ` +
          `Without one there is no way to tell whether it will make it.`,
        link,
        needBy:
          addDays(l.needDate, -3) < today ? today : addDays(l.needDate, -3),
        taskIds,
        owner: fabOwner,
        action: notifyPm(
          `${job.code ?? job.name}: no promise date for ${load}`,
          `${load} is needed ${fmtDay(l.needDate)}. Get a promise date from ${fab}.`,
          "Remind the PM"
        ),
        decidePriv: "delivery.edit",
      });
    }
  }
  return out;
}
