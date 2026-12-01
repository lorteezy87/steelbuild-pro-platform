import { and, asc, eq, inArray, notInArray } from "drizzle-orm";
import {
  companies,
  deliveries,
  projectCompanies,
  projects,
  settings,
  tasks,
  type User,
} from "../../drizzle/schema";
import { createCallerFactory } from "../_core/trpc";
import type { TrpcContext } from "../_core/context";
import { db } from "../db";
import { getSetting, setSetting } from "../bootstrap";
import { addCalendarDays } from "../engine/calendar";
import { getCalendar, orgToday } from "./calendars";
import { withDatabaseLock } from "./databaseLock";
import { recomputeProject } from "./recompute";
import { applyErectionTemplate } from "./templates";
import { EXAMPLE_JOB_CODE } from "../../shared/exampleJob";

export { EXAMPLE_JOB_CODE };

/**
 * One example job a new company can open on its first day and remove with one click.
 *
 * It is deliberately lighter than the three-job demo set (services/demo.ts): no people, no approved
 * daily reports and no posted hours. Approved reports are money records and a job that holds them
 * can never be deleted (services/projectRetention.ts), so a demo that included them could not be
 * taken back out of a real company's workspace. This one can, through the same delete an
 * administrator uses on any job.
 */
const SETTING = "example_job";
type Stored = { projectId: number; companyIds: number[] };

const SEQUENCES = [
  {
    name: "Seq 1: Grids A–C / columns and roof beams",
    location: "Grids A–C",
    days: 6,
    tons: 64,
    pieces: 210,
  },
  {
    name: "Seq 2: Grids C–F / columns and roof beams",
    location: "Grids C–F",
    days: 6,
    tons: 70,
    pieces: 230,
  },
  {
    name: "Seq 3: Joists, deck and dock canopy",
    location: "Roof / dock",
    days: 5,
    tons: 46,
    pieces: 180,
  },
];

/** The stored example job, or null when there is none or it has since been deleted by hand. */
export async function exampleJob(): Promise<Stored | null> {
  const stored = await getSetting<Stored | null>(SETTING, null);
  if (!stored) return null;
  const [row] = await (await db())
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.id, stored.projectId))
    .limit(1);
  return row ? stored : null;
}

export async function loadExampleJob(admin: User) {
  // One at a time per company: two administrators pressing the button together must not make two.
  const result = await withDatabaseLock("example-job", () => build(admin), 20);
  if (!result)
    throw new Error(
      "The example job is being added in another window. Try again in a moment."
    );
  return result;
}

async function build(admin: User) {
  const d = await db();
  const existing = await exampleJob();
  if (existing) return { projectId: existing.projectId, created: false };
  const [taken] = await d
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.code, EXAMPLE_JOB_CODE))
    .limit(1);
  if (taken)
    throw new Error(
      `A job numbered ${EXAMPLE_JOB_CODE} already exists. Rename or delete it first.`
    );
  const today = await orgToday();
  const cal = await getCalendar(null);
  const ahead = (n: number) => cal.addWorkDays(cal.nextWorkDay(today), n);
  const totalTons = SEQUENCES.reduce((n, s) => n + s.tons, 0);
  const totalPieces = SEQUENCES.reduce((n, s) => n + s.pieces, 0);

  const company = async (name: string, type: string) =>
    (await d.insert(companies).values({ name, type }).$returningId())[0].id;
  const gc = await company("Example General Contractor", "gc");
  const fab = await company("Example Steel Fabricator", "fabricator");
  const stored: Stored = { projectId: 0, companyIds: [gc, fab] };

  const [{ id }] = await d
    .insert(projects)
    .values({
      code: EXAMPLE_JOB_CODE,
      name: "Example job: Warehouse B",
      description:
        "An example to look around in. Nothing here is real. Remove it from Getting started when you are done.",
      projectType: "Industrial",
      state: "active",
      priority: "normal",
      managerId: admin.id,
      startDate: ahead(3),
      deadline: ahead(30),
      contractType: "lump_sum",
      contractValue: 248000,
      budget: 196000,
      totalTons,
      totalPieces,
      retainagePct: 10,
      noticeHours: 72,
      siteAddress: "Example site, Phoenix, AZ",
      progressMethod: "tonnage",
      workspaceId: null,
      createdBy: admin.id,
    })
    .$returningId();
  stored.projectId = id;
  // Recorded before the rest is built, so a failure part-way still leaves something Remove can find.
  await setSetting(SETTING, stored);

  await d.insert(projectCompanies).values([
    { projectId: id, companyId: gc, role: "gc" },
    { projectId: id, companyId: fab, role: "fabricator" },
  ]);
  await applyErectionTemplate(id, {
    sequenceCount: SEQUENCES.length,
    totalTons,
    totalPieces,
    userId: admin.id,
  });
  const seqRows = await d
    .select()
    .from(tasks)
    .where(and(eq(tasks.projectId, id), eq(tasks.kind, "sequence")))
    .orderBy(asc(tasks.sortOrder));
  for (let i = 0; i < seqRows.length && i < SEQUENCES.length; i++) {
    const s = SEQUENCES[i];
    await d
      .update(tasks)
      .set({
        name: s.name,
        location: s.location,
        durationDays: s.days,
        plannedTons: s.tons,
        plannedPieces: s.pieces,
        effortHours: s.days * 6 * 8,
      })
      .where(eq(tasks.id, seqRows[i].id));
  }
  await recomputeProject(id);

  // One load per sequence, needed two days before the sequence starts. The second is promised late,
  // so the look-ahead has something to flag.
  const scheduled = await d
    .select()
    .from(tasks)
    .where(and(eq(tasks.projectId, id), eq(tasks.kind, "sequence")))
    .orderBy(asc(tasks.sortOrder));
  for (let i = 0; i < scheduled.length && i < SEQUENCES.length; i++) {
    const start = scheduled[i].startDate ?? ahead(5 + i * 6);
    const need = addCalendarDays(start, -2);
    await d.insert(deliveries).values({
      projectId: id,
      sequenceTaskId: scheduled[i].id,
      loadNumber: `${i + 1}-1`,
      description: `${SEQUENCES[i].name}, load 1`,
      fabricatorCompanyId: fab,
      needDate: need,
      promisedDate:
        i === 1 ? addCalendarDays(need, 3) : addCalendarDays(need, -1),
      tons: SEQUENCES[i].tons,
      pieces: SEQUENCES[i].pieces,
      status: "scheduled",
      createdBy: admin.id,
    });
  }
  await recomputeProject(id);
  return { projectId: id, created: true };
}

/**
 * Deletes the example job through the ordinary job delete, then its two example companies when
 * nothing else uses them. If someone has since approved a daily report on it, the ordinary delete
 * refuses (the job now holds money records) and that refusal is passed on unchanged.
 */
export async function removeExampleJob(ctx: TrpcContext & { user: User }) {
  const stored = await getSetting<Stored | null>(SETTING, null);
  if (!stored) return { removed: false };
  const d = await db();
  const [job] = await d
    .select({ id: projects.id, code: projects.code, name: projects.name })
    .from(projects)
    .where(eq(projects.id, stored.projectId))
    .limit(1);
  if (job) {
    const { projectsRouter } = await import("../routers/projects");
    await createCallerFactory(projectsRouter)(ctx).delete({
      id: job.id,
      confirm: job.code ?? job.name,
    });
  }
  if (stored.companyIds.length) {
    const used = await d
      .select({ companyId: projectCompanies.companyId })
      .from(projectCompanies)
      .where(inArray(projectCompanies.companyId, stored.companyIds));
    const keep = used.map(row => row.companyId);
    // A company someone has since put on a real job, load or record stays. The database refuses to
    // delete a company that anything still points at; that is left in place rather than forced.
    await d
      .delete(companies)
      .where(
        and(
          inArray(companies.id, stored.companyIds),
          keep.length ? notInArray(companies.id, keep) : undefined
        )
      )
      .catch(() => undefined);
  }
  await d.delete(settings).where(eq(settings.key, SETTING));
  return { removed: true };
}
