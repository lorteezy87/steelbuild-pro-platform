import { eq } from "drizzle-orm";
import {
  companies,
  contacts,
  deliveries,
  equipment,
  expenseCodes,
  expenses,
  jobRoles,
  tasks,
  users,
  dashboards,
  reports,
  type ReportConfig,
  type User,
} from "../../drizzle/schema";
import { createCallerFactory } from "../_core/trpc";
import type { TrpcContext } from "../_core/context";
import { db } from "../db";
import { getSetting, setSetting } from "../bootstrap";
import { addCalendarDays } from "../engine/calendar";
import { getCalendar, orgToday } from "./calendars";
import { recomputeProject } from "./recompute";
import { type DemoDb, type DemoCtx } from "./demoTypes";
import { seedLogs } from "./demoLogs";
import { seedJobs } from "./demoJobs";

/** Roles the demo crew is priced from. Names match the steel-erector presets (server/bootstrap/presets.ts). */
export const DEMO_CREW_ROLES = [
  "Foreman",
  "Journeyman Ironworker",
  "Apprentice Ironworker",
  "Crane Operator",
  "Welder",
] as const;

/** Demo crew roles that are missing or have no cost rate; labor for them could not be posted. */
export function missingDemoRates(
  roles: { name: string; costRate: number | null }[]
): string[] {
  return DEMO_CREW_ROLES.filter(
    name => !((roles.find(role => role.name === name)?.costRate ?? 0) > 0)
  );
}

/**
 * Explicit admin action only — never runs automatically. Creates three
 * Phoenix-area erection jobs (fab by others) with sequences, deliveries,
 * approved daily reports, logs and a sample dashboard.
 */
export async function loadDemoData(userId: number) {
  if (await getSetting<boolean>("demo_loaded", false)) {
    return { ok: false as const, message: "Demo data is already loaded." };
  }
  const d = await db();
  const [admin] = await d
    .select()
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!admin) throw new Error("User not found");
  // Check before the first insert: approving the demo daily reports posts labor, and posting refuses a $0 rate.
  // Failing there left half a demo data set behind.
  const roles = await d.select().from(jobRoles);
  const unpriced = missingDemoRates(roles);
  if (unpriced.length) {
    return {
      ok: false as const,
      message: `Demo data needs a cost rate on these roles first (Resources → Roles): ${unpriced.join(", ")}.`,
    };
  }
  const ctx = {
    req: {} as TrpcContext["req"],
    res: {} as TrpcContext["res"],
    user: admin as User,
    quiet: true,
  } as DemoCtx;
  const today = await orgToday();
  const cal = await getCalendar(null);
  /** n work days after today (n >= 0) */
  const wd = (n: number) => cal.addWorkDays(cal.nextWorkDay(today), n);
  /** n work days before today */
  const workDaysBack = (n: number) => {
    let cur = today;
    let left = Math.abs(n);
    while (left > 0) {
      cur = addCalendarDays(cur, -1);
      if (cal.isWorkDay(cur)) left--;
    }
    return cur;
  };

  /* ---------------- Companies, contacts, equipment, crew ---------------- */
  const co = async (
    name: string,
    type: string,
    extra: Partial<typeof companies.$inferInsert> = {}
  ) =>
    (
      await d
        .insert(companies)
        .values({ name, type, ...extra })
        .$returningId()
    )[0].id;
  const gc1 = await co("Desert Ridge Builders", "gc", {
    phone: "(602) 555-0141",
    address: "Phoenix, AZ",
  });
  const gc2 = await co("Camelback Construction Group", "gc", {
    phone: "(480) 555-0177",
    address: "Tempe, AZ",
  });
  const fab1 = await co("Valley Steel Fabricators", "fabricator", {
    phone: "(623) 555-0110",
    address: "Glendale, AZ",
  });
  const fab2 = await co("Canyon Iron Works", "fabricator", {
    phone: "(480) 555-0192",
    address: "Mesa, AZ",
  });
  const det = await co("Mesa Detailing Group", "detailer");
  const eor = await co("Copper State Structural Engineers", "eor");
  const arch = await co("Sonoran Studio Architects", "architect");
  const crane = await co("Saguaro Crane Rental", "crane_rental", {
    phone: "(602) 555-0123",
  });
  await d.insert(contacts).values([
    {
      companyId: gc1,
      name: "Karen Whitley",
      title: "Project Manager",
      email: "kwhitley@example.com",
      phone: "(602) 555-0142",
    },
    {
      companyId: gc1,
      name: "Bo Jennings",
      title: "Superintendent",
      email: "bjennings@example.com",
    },
    {
      companyId: gc2,
      name: "Priya Raman",
      title: "Senior PM",
      email: "praman@example.com",
    },
    {
      companyId: fab1,
      name: "Hector Ruiz",
      title: "Shipping Coordinator",
      email: "hruiz@example.com",
      phone: "(623) 555-0111",
    },
    {
      companyId: fab2,
      name: "Amy Locke",
      title: "Project Manager",
      email: "alocke@example.com",
    },
    {
      companyId: det,
      name: "Sam Tran",
      title: "Lead Detailer",
      email: "stran@example.com",
    },
  ]);
  const eq1 = (
    await d
      .insert(equipment)
      .values({
        name: "65-ton RT crane (Grove RT765E)",
        type: "crane",
        capacity: "65 ton",
        ownership: "rented",
        vendorCompanyId: crane,
        hourlyRate: 185,
        standbyRate: 95,
      })
      .$returningId()
  )[0].id;
  const eq2 = (
    await d
      .insert(equipment)
      .values({
        name: "60' boom lift",
        type: "lift",
        capacity: "60 ft",
        ownership: "owned",
        hourlyRate: 35,
        standbyRate: 0,
      })
      .$returningId()
  )[0].id;
  const eq3 = (
    await d
      .insert(equipment)
      .values({
        name: "Engine-drive welder #2",
        type: "welder",
        ownership: "owned",
        hourlyRate: 18,
        standbyRate: 0,
      })
      .$returningId()
  )[0].id;
  await d.insert(equipment).values({
    name: "10K telehandler",
    type: "forklift",
    capacity: "10,000 lb",
    ownership: "rented",
    vendorCompanyId: crane,
    hourlyRate: 45,
    standbyRate: 20,
  });

  const roleId = (name: string) => roles.find(r => r.name === name)?.id ?? null;
  const person = async (name: string, role: string, title: string) =>
    (
      await d
        .insert(users)
        .values({
          openId: `local:demo-${name.toLowerCase().replace(/\W+/g, "-")}-${Date.now()}`,
          name,
          accessType: "passive",
          jobRoleId: roleId(role),
          title,
          loginMethod: null,
        })
        .$returningId()
    )[0].id;
  const foreman = await person("Ray Delgado", "Foreman", "Foreman");
  const jw1 = await person(
    "Luis Ortega",
    "Journeyman Ironworker",
    "Journeyman"
  );
  const jw2 = await person(
    "Marcus Hale",
    "Journeyman Ironworker",
    "Journeyman"
  );
  const appr = await person(
    "Tyler Briggs",
    "Apprentice Ironworker",
    "Apprentice"
  );
  const op = await person("Mike Salas", "Crane Operator", "Operator");
  const welder = await person("Dan Whitfield", "Welder", "Certified Welder");
  const foreman2 = await person("Jesse Navarro", "Foreman", "Foreman");
  const crewA = [foreman, jw1, jw2, appr, op, welder];
  const crewB = [foreman2, jw1, appr, welder];
  const { j1, j2, j3 } = await seedJobs({
    admin,
    arch,
    ctx,
    d,
    det,
    eor,
    fab1,
    fab2,
    gc1,
    gc2,
    today,
    wd,
    workDaysBack,
  });
  await seedDailyReports({
    crewA,
    crewB,
    ctx,
    eq1,
    eq2,
    eq3,
    foreman,
    foreman2,
    j1,
    j2,
    today,
    workDaysBack,
  });
  await seedExpenses({ admin, d, j1, j2, workDaysBack });
  const { shortLoad } = await seedDeliveries({
    admin,
    d,
    fab1,
    fab2,
    j1,
    j2,
    j3,
    today,
  });
  await seedLogs({ admin, ctx, d, j1, j2, j3, shortLoad, wd, workDaysBack });

  for (const j of [j1, j2, j3]) await recomputeProject(j.id);

  /* ---------------- Sample reports & dashboard ---------------- */
  const rep = async (name: string, config: ReportConfig) =>
    (
      await d
        .insert(reports)
        .values({ name, config, ownerId: admin.id, isShared: true })
        .$returningId()
    )[0].id;
  const r1 = await rep("Open RFIs by Job", {
    source: "logs",
    appKey: "rfi",
    columns: [
      "label",
      "title",
      "projectCode",
      "state",
      "dueDate",
      "ageDays",
      "slaStatus",
    ],
    filters: [{ field: "stateCategory", op: "ne", value: "end" }],
    groupBy: "projectCode",
    output: "bar",
    metric: { agg: "count" },
  });
  const r2 = await rep("Tons Erected — Cumulative", {
    source: "progress",
    columns: ["reportDate", "projectCode", "sequence", "tons"],
    filters: [],
    groupBy: "reportDate",
    output: "line",
    metric: { field: "tons", agg: "sum" },
    dateBucket: "day",
    cumulative: true,
  });
  const r3 = await rep("Late / At-Risk Loads", {
    source: "deliveries",
    columns: [
      "projectCode",
      "loadNumber",
      "sequence",
      "fabricator",
      "needDate",
      "promisedDate",
      "receivedDate",
      "tons",
      "status",
      "risk",
    ],
    filters: [{ field: "risk", op: "in", value: ["late", "at_risk"] }],
    sort: [{ field: "needDate", dir: "asc" }],
    output: "table",
  });
  const r4 = await rep("Crew Hours by Job — This Week", {
    source: "time",
    columns: ["entryDate", "userName", "projectCode", "hours"],
    filters: [{ field: "entryDate", op: "range", value: "this_week" }],
    groupBy: "projectCode",
    output: "pie",
    metric: { field: "hours", agg: "sum" },
  });
  await d.insert(dashboards).values({
    name: "PM Weekly",
    ownerId: admin.id,
    isShared: true,
    widgets: [
      { reportId: r2, size: "lg" },
      { reportId: r1, size: "md" },
      { reportId: r4, size: "md" },
      { reportId: r3, size: "lg" },
    ],
  });

  await setSetting("demo_loaded", true);
  return {
    ok: true as const,
    message:
      "Loaded 3 demo jobs with sequences, deliveries, daily reports, logs and a PM Weekly dashboard.",
    projectIds: [j1.id, j2.id, j3.id],
  };
}

async function seedDailyReports({
  crewA,
  crewB,
  ctx,
  eq1,
  eq2,
  eq3,
  foreman,
  foreman2,
  j1,
  j2,
  today,
  workDaysBack,
}: {
  crewA: number[];
  crewB: number[];
  ctx: DemoCtx;
  eq1: number;
  eq2: number;
  eq3: number;
  foreman: number;
  foreman2: number;
  j1: { id: number; seqIds: number[] };
  j2: { id: number; seqIds: number[] };
  today: string;
  workDaysBack: (n: number) => string;
}) {
  /* ---------------- Daily reports (approved → time, equipment, progress) ---------------- */
  const { dailyReportsRouter } = await import("../routers/dailyReports");
  const dr = createCallerFactory(dailyReportsRouter)(ctx);
  const weather = [
    "Clear, 88°F",
    "Sunny, 94°F",
    "Clear, 101°F — heat plan in effect",
    "Partly cloudy, 86°F",
    "Wind gusts 25 mph AM",
  ];
  const runReports = async (
    job: { id: number; seqIds: number[] },
    crew: number[],
    fm: number,
    plan: {
      seqIdx: number;
      tons: number;
      pieces: number;
      standby?: number;
      note?: string;
    }[],
    startBack: number
  ) => {
    for (let i = 0; i < plan.length; i++) {
      const date = workDaysBack(startBack - i);
      if (date >= today) break;
      const p = plan[i];
      const seqId = job.seqIds[p.seqIdx];
      const standby = p.standby ?? 0;
      const { id, revision } = await dr.save({
        projectId: job.id,
        reportDate: date,
        foremanId: fm,
        weather: weather[i % weather.length],
        temperature: null,
        workPerformed:
          p.tons > 0
            ? `Set and bolted steel on ${p.note ?? "sequence"}. ${p.pieces} pcs set.`
            : "Crew on standby — see delay notes.",
        safetyNotes:
          "Morning tailgate held. 100% tie-off above 6'. Rigging inspected.",
        delayNotes:
          standby > 0
            ? `Crane on standby ${standby} h waiting on material.`
            : null,
        crew: crew.map(u => ({
          userId: u,
          taskId: seqId,
          stHours: 8,
          otHours: u === fm && i % 3 === 0 ? 1 : 0,
        })),
        equipment: [
          {
            equipmentId: eq1,
            operatingHours: Math.max(0, 8 - standby),
            standbyHours: standby,
          },
          { equipmentId: eq2, operatingHours: 6, standbyHours: 0 },
          ...(i % 2 === 0
            ? [{ equipmentId: eq3, operatingHours: 4, standbyHours: 0 }]
            : []),
        ],
        progress:
          p.tons > 0
            ? [{ taskId: seqId, tons: p.tons, pieces: p.pieces, note: null }]
            : [],
      });
      await dr.submit({ id, expectedRevision: revision });
      await dr.approve({ id, expectedRevision: revision + 1 });
    }
  };
  // Job 1: seq 1 done, seq 2 underway and a bit behind (late loads).
  await runReports(
    j1,
    crewA,
    foreman,
    [
      { seqIdx: 0, tons: 11, pieces: 52, note: "Seq 1 columns" },
      { seqIdx: 0, tons: 12.5, pieces: 58, note: "Seq 1 L2 beams" },
      { seqIdx: 0, tons: 12, pieces: 55, note: "Seq 1 L2 beams" },
      { seqIdx: 0, tons: 11.5, pieces: 54, note: "Seq 1 roof beams" },
      { seqIdx: 0, tons: 12, pieces: 56, note: "Seq 1 roof beams" },
      { seqIdx: 0, tons: 11, pieces: 53, note: "Seq 1 moment frame" },
      { seqIdx: 0, tons: 12, pieces: 52, note: "Seq 1 bracing" },
      { seqIdx: 1, tons: 8, pieces: 36, note: "Seq 2 columns" },
      { seqIdx: 1, tons: 0, pieces: 0, standby: 5 },
      { seqIdx: 1, tons: 7.5, pieces: 34, note: "Seq 2 L2 beams", standby: 2 },
    ],
    10
  );
  // Job 2: stair tower 1 underway.
  await runReports(
    j2,
    crewB,
    foreman2,
    [
      { seqIdx: 0, tons: 4.5, pieces: 34, note: "North tower columns" },
      { seqIdx: 0, tons: 5, pieces: 40, note: "North tower stringers" },
      { seqIdx: 0, tons: 4, pieces: 36, note: "North tower landings" },
    ],
    3
  );
}

async function seedExpenses({
  admin,
  d,
  j1,
  j2,
  workDaysBack,
}: {
  admin: User;
  d: DemoDb;
  j1: { id: number; seqIds: number[] };
  j2: { id: number; seqIds: number[] };
  workDaysBack: (n: number) => string;
}) {
  /* ---------------- Expenses (approved) ---------------- */
  const codes = await d.select().from(expenseCodes);
  const codeId = (name: string) => codes.find(c => c.name === name)?.id ?? null;
  const exp = (
    projectId: number,
    back: number,
    code: string,
    vendor: string,
    description: string,
    amount: number,
    billable = true
  ) => ({
    projectId,
    userId: admin.id,
    expenseCodeId: codeId(code),
    expenseDate: workDaysBack(back),
    vendor,
    description,
    amount,
    billable,
    costable: true,
    state: "approved",
    approvedBy: admin.id,
    approvedAt: new Date(),
  });
  await d
    .insert(expenses)
    .values([
      exp(
        j1.id,
        11,
        "Crane Rental",
        "Saguaro Crane Rental",
        "65T RT mobilization / demob (one way)",
        4800
      ),
      exp(
        j1.id,
        10,
        "Bolts & Consumables",
        "Fastenal — Glendale",
        "A325 bolts, DTIs, drift pins",
        1860
      ),
      exp(
        j1.id,
        6,
        "Welding Supplies",
        "Airgas — Phoenix",
        "E71T-8 wire, gas, grinding discs",
        940
      ),
      exp(j1.id, 5, "Fuel", "Pilot", "Crane & welder fuel", 612),
      exp(
        j1.id,
        3,
        "Per Diem",
        "Crew",
        "Per diem — 6 men × 5 days",
        1500,
        false
      ),
      exp(
        j2.id,
        3,
        "Equipment Rental",
        "Sunbelt Rentals",
        "Boom lift — 1 week",
        1150
      ),
      exp(
        j2.id,
        2,
        "Bolts & Consumables",
        "Fastenal — Mesa",
        "Stair bolts & anchors",
        480
      ),
    ]);
}

async function seedDeliveries({
  admin,
  d,
  fab1,
  fab2,
  j1,
  j2,
  j3,
  today,
}: {
  admin: User;
  d: DemoDb;
  fab1: number;
  fab2: number;
  j1: { id: number; seqIds: number[] };
  j2: { id: number; seqIds: number[] };
  j3: { id: number; seqIds: number[] };
  today: string;
}) {
  /* ---------------- Deliveries ---------------- */
  const seqTask = async (id: number) =>
    (await d.select().from(tasks).where(eq(tasks.id, id)).limit(1))[0];
  const load = async (
    projectId: number,
    seqId: number,
    n: string,
    fab: number,
    opts: {
      promisedShift?: number;
      received?: "on_time" | "late" | "short";
      tons: number;
      pieces: number;
      ticket?: string;
    }
  ) => {
    const s = await seqTask(seqId);
    const pCal = await getCalendar(null);
    const need = s.startDate ? pCal.addWorkDays(s.startDate, -2) : today;
    const promised = addCalendarDays(need, opts.promisedShift ?? -1);
    let receivedDate: string | null = null;
    let status = "scheduled";
    let shippedDate: string | null = null;
    if (opts.received) {
      receivedDate =
        opts.received === "late"
          ? addCalendarDays(need, 2)
          : addCalendarDays(need, -1);
      if (receivedDate > today) receivedDate = today;
      shippedDate = addCalendarDays(receivedDate, -1);
      status = opts.received === "short" ? "received_short" : "received";
    }
    const [{ id }] = await d
      .insert(deliveries)
      .values({
        projectId,
        sequenceTaskId: seqId,
        loadNumber: n,
        description: `${s.name} — load ${n}`,
        fabricatorCompanyId: fab,
        needDate: need,
        promisedDate: promised,
        shippedDate,
        receivedDate,
        tons: opts.tons,
        pieces: opts.pieces,
        ticketNumber:
          opts.ticket ??
          (opts.received
            ? `VS-${4400 + Number(n.replace(/\D/g, "") || 1)}`
            : null),
        status,
        shortageNotes:
          opts.received === "short"
            ? "6 pcs short: B-214, B-215, B-216 (beams) and 3 clip angles. Fabricator confirmed ship next truck."
            : null,
        createdBy: admin.id,
      })
      .$returningId();
    return id;
  };
  await load(j1.id, j1.seqIds[0], "1-1", fab1, {
    received: "on_time",
    tons: 28,
    pieces: 130,
  });
  await load(j1.id, j1.seqIds[0], "1-2", fab1, {
    received: "on_time",
    tons: 27,
    pieces: 125,
  });
  await load(j1.id, j1.seqIds[0], "1-3", fab1, {
    received: "on_time",
    tons: 27,
    pieces: 125,
  });
  await load(j1.id, j1.seqIds[1], "2-1", fab1, {
    received: "late",
    tons: 30,
    pieces: 140,
  });
  const shortLoad = await load(j1.id, j1.seqIds[1], "2-2", fab1, {
    received: "short",
    tons: 29,
    pieces: 135,
  });
  await load(j1.id, j1.seqIds[1], "2-3", fab1, {
    promisedShift: 1,
    tons: 29,
    pieces: 135,
  });
  await load(j1.id, j1.seqIds[2], "3-1", fab1, {
    promisedShift: 3,
    tons: 42,
    pieces: 195,
  });
  await load(j1.id, j1.seqIds[2], "3-2", fab1, { tons: 42, pieces: 195 });
  await load(j1.id, j1.seqIds[3], "4-1", fab1, { tons: 56, pieces: 270 });
  await load(j2.id, j2.seqIds[0], "N-1", fab2, {
    received: "on_time",
    tons: 19,
    pieces: 150,
    ticket: "CIW-2201",
  });
  await load(j2.id, j2.seqIds[0], "N-2", fab2, {
    received: "on_time",
    tons: 19,
    pieces: 150,
    ticket: "CIW-2207",
  });
  await load(j2.id, j2.seqIds[1], "S-1", fab2, {
    promisedShift: 2,
    tons: 38,
    pieces: 300,
  });
  await load(j2.id, j2.seqIds[2], "M-1", fab2, { tons: 20, pieces: 220 });
  await load(j3.id, j3.seqIds[0], "A-1", fab1, { tons: 22, pieces: 72 });
  await load(j3.id, j3.seqIds[1], "B-1", fab1, { tons: 22, pieces: 72 });
  await load(j3.id, j3.seqIds[2], "C-1", fab1, {
    promisedShift: 1,
    tons: 20,
    pieces: 66,
  });
  return { shortLoad };
}
