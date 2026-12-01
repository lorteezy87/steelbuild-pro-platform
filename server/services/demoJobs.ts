import { and, asc, eq } from "drizzle-orm";
import {
  projectCompanies,
  projects,
  tasks,
  type User,
} from "../../drizzle/schema";
import { createCallerFactory } from "../_core/trpc";
import { recomputeProject } from "./recompute";
import { applyErectionTemplate } from "./templates";
import { type DemoDb, type DemoCtx } from "./demoTypes";

export async function seedJobs({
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
}: {
  admin: User;
  arch: number;
  ctx: DemoCtx;
  d: DemoDb;
  det: number;
  eor: number;
  fab1: number;
  fab2: number;
  gc1: number;
  gc2: number;
  today: string;
  wd: (n: number) => string;
  workDaysBack: (n: number) => string;
}) {
  /* ---------------- Jobs ---------------- */
  const createJob = async (v: {
    code: string;
    name: string;
    projectType: string;
    start: string;
    deadline: string;
    contractValue: number;
    budget: number;
    totalTons: number;
    totalPieces: number;
    siteAddress: string;
    gc: number;
    fab: number;
    seqs: {
      name: string;
      location: string;
      days: number;
      tons: number;
      pieces: number;
    }[];
    description: string;
  }) => {
    const [{ id }] = await d
      .insert(projects)
      .values({
        code: v.code,
        name: v.name,
        description: v.description,
        projectType: v.projectType,
        state: "active",
        priority: "normal",
        managerId: admin.id,
        startDate: v.start,
        deadline: v.deadline,
        contractType: "lump_sum",
        contractValue: v.contractValue,
        budget: v.budget,
        totalTons: v.totalTons,
        totalPieces: v.totalPieces,
        retainagePct: 10,
        noticeHours: 72,
        siteAddress: v.siteAddress,
        progressMethod: "tonnage",
        workspaceId: null,
        createdBy: admin.id,
      })
      .$returningId();
    await d.insert(projectCompanies).values([
      { projectId: id, companyId: v.gc, role: "gc" },
      { projectId: id, companyId: v.fab, role: "fabricator" },
      { projectId: id, companyId: det, role: "detailer" },
      { projectId: id, companyId: eor, role: "eor" },
      { projectId: id, companyId: arch, role: "architect" },
    ]);
    await applyErectionTemplate(id, {
      sequenceCount: v.seqs.length,
      totalTons: v.totalTons,
      totalPieces: v.totalPieces,
      userId: admin.id,
    });
    const seqRows = await d
      .select()
      .from(tasks)
      .where(and(eq(tasks.projectId, id), eq(tasks.kind, "sequence")))
      .orderBy(asc(tasks.sortOrder));
    for (let i = 0; i < seqRows.length; i++) {
      const s = v.seqs[i];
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
    return { id, seqIds: seqRows.map(s => s.id) };
  };

  const j1 = await createJob({
    code: "26-101",
    name: "Mesquite Ridge Elementary — Classroom Wing",
    projectType: "K-12",
    description:
      "Two-story classroom wing, steel frame with moment frames at Grid 1 and 9. Fab by Valley Steel. Erector scope: structural steel, joists & deck by others.",
    start: workDaysBack(24),
    deadline: wd(40),
    contractValue: 418000,
    budget: 336000,
    totalTons: 310,
    totalPieces: 1450,
    siteAddress: "W. Mesquite Ridge Rd, Glendale, AZ",
    gc: gc1,
    fab: fab1,
    seqs: [
      {
        name: "Seq 1 — Grids 1–3 / L1–Roof",
        location: "Grids 1–3",
        days: 7,
        tons: 82,
        pieces: 380,
      },
      {
        name: "Seq 2 — Grids 3–6 / L1–Roof",
        location: "Grids 3–6",
        days: 7,
        tons: 88,
        pieces: 410,
      },
      {
        name: "Seq 3 — Grids 6–9 / L1–Roof",
        location: "Grids 6–9",
        days: 7,
        tons: 84,
        pieces: 390,
      },
      {
        name: "Seq 4 — Canopies & stair 1",
        location: "Canopy / Stair 1",
        days: 5,
        tons: 56,
        pieces: 270,
      },
    ],
  });
  const j2 = await createJob({
    code: "26-102",
    name: "ASU Polytechnic — Stair Towers & Misc. Steel",
    projectType: "University",
    description:
      "Two exterior egress stair towers plus misc. steel (lintels, ladders, rails). Fab by Canyon Iron Works.",
    start: workDaysBack(12),
    deadline: wd(30),
    contractValue: 196000,
    budget: 152000,
    totalTons: 96,
    totalPieces: 820,
    siteAddress: "Innovation Way, Mesa, AZ",
    gc: gc2,
    fab: fab2,
    seqs: [
      {
        name: "Stair Tower 1 (North)",
        location: "North tower",
        days: 8,
        tons: 38,
        pieces: 300,
      },
      {
        name: "Stair Tower 2 (South)",
        location: "South tower",
        days: 8,
        tons: 38,
        pieces: 300,
      },
      {
        name: "Misc. — lintels, ladders, rails",
        location: "Bldg perimeter",
        days: 6,
        tons: 20,
        pieces: 220,
      },
    ],
  });
  const j3 = await createJob({
    code: "26-103",
    name: "Goodyear Logistics Park — Shade Structures",
    projectType: "Shade Structure",
    description:
      "Cantilevered employee-parking shade structures, 3 rows. Columns on drilled piers (AB survey required).",
    start: wd(6),
    deadline: wd(32),
    contractValue: 98000,
    budget: 76000,
    totalTons: 64,
    totalPieces: 210,
    siteAddress: "S. Cotton Ln, Goodyear, AZ",
    gc: gc1,
    fab: fab1,
    seqs: [
      {
        name: "Row A — columns & cantilevers",
        location: "Row A",
        days: 4,
        tons: 22,
        pieces: 72,
      },
      {
        name: "Row B — columns & cantilevers",
        location: "Row B",
        days: 4,
        tons: 22,
        pieces: 72,
      },
      {
        name: "Row C — columns & cantilevers",
        location: "Row C",
        days: 4,
        tons: 20,
        pieces: 66,
      },
    ],
  });

  /* ---------------- Baselines (before progress) ---------------- */
  const { baselinesRouter } = await import("../routers/baselines");
  const bl = createCallerFactory(baselinesRouter)(ctx);
  for (const j of [j1, j2, j3])
    await bl.create({
      projectId: j.id,
      name: "Original Baseline",
      setActive: true,
    });

  /* ---------------- Past work: pre-con done, sequences in progress ---------------- */
  const markPastDone = async (projectId: number) => {
    const rows = await d
      .select()
      .from(tasks)
      .where(eq(tasks.projectId, projectId));
    for (const t of rows) {
      if (
        t.isSummary ||
        t.kind === "sequence" ||
        !t.finishDate ||
        t.finishDate >= today
      )
        continue;
      await d
        .update(tasks)
        .set({
          status: "done",
          percentComplete: 100,
          actualStart: t.startDate,
          actualFinish: t.finishDate,
        })
        .where(eq(tasks.id, t.id));
    }
  };
  await markPastDone(j1.id);
  await markPastDone(j2.id);
  await recomputeProject(j1.id);
  await recomputeProject(j2.id);
  return { j1, j2, j3 };
}
