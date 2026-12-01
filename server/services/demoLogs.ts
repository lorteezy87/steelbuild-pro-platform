import { eq, inArray } from "drizzle-orm";
import { wfApps, wfItems, wfStates, type User } from "../../drizzle/schema";
import { createItem, refreshItem, transitionItem } from "./wf";
import { type DemoDb, type DemoCtx } from "./demoTypes";

export async function seedLogs({
  admin,
  ctx,
  d,
  j1,
  j2,
  j3,
  shortLoad,
  wd,
  workDaysBack,
}: {
  admin: User;
  ctx: DemoCtx;
  d: DemoDb;
  j1: { id: number; seqIds: number[] };
  j2: { id: number; seqIds: number[] };
  j3: { id: number; seqIds: number[] };
  shortLoad: number;
  wd: (n: number) => string;
  workDaysBack: (n: number) => string;
}) {
  /* ---------------- Logs ---------------- */
  const apps = await d.select().from(wfApps);
  const appId = (key: string) => apps.find(a => a.key === key)!.id;
  const states = await d
    .select()
    .from(wfStates)
    .where(
      inArray(
        wfStates.appId,
        apps.map(a => a.id)
      )
    );
  const stateId = (key: string, name: string) =>
    states.find(s => s.appId === appId(key) && s.name === name)!.id;
  const backdate = async (id: number, daysAgo: number) => {
    const t = new Date(Date.now() - daysAgo * 86_400_000);
    await d
      .update(wfItems)
      .set({ createdAt: t, stateEnteredAt: t })
      .where(eq(wfItems.id, id));
  };
  const log = async (
    key: string,
    projectId: number | null,
    title: string,
    o: {
      fields?: Record<string, unknown>;
      daysAgo?: number;
      moveTo?: string[];
      due?: string | null;
      party?: string;
      priority?: string;
      desc?: string;
      taskId?: number;
      deliveryId?: number;
    }
  ) => {
    const { id } = await createItem(ctx, {
      appId: appId(key),
      projectId,
      title,
      description: o.desc ?? null,
      priority: o.priority ?? "normal",
      assigneeId: admin.id,
      responsibleParty: o.party ?? null,
      dueDate: o.due ?? null,
      linkedTaskId: o.taskId ?? null,
      linkedDeliveryId: o.deliveryId ?? null,
      customFields: o.fields,
      canFinancial: true,
    });
    if (o.daysAgo) await backdate(id, o.daysAgo);
    for (const s of o.moveTo ?? [])
      await transitionItem(ctx, id, {
        toStateId: stateId(key, s),
        auto: false,
        comment: null,
      });
    if (o.daysAgo && o.moveTo?.length) await backdate(id, o.daysAgo);
    await refreshItem(id);
    return id;
  };

  await log(
    "rfi",
    j1.id,
    "Beam elevation conflict at Grid C/4 — S-301 vs A-501",
    {
      daysAgo: 6,
      moveTo: ["Submitted"],
      due: wd(2),
      party: "eor",
      priority: "high",
      taskId: j1.seqIds[1],
      fields: {
        to_party: "Karen Whitley (GC) / Copper State SE",
        reference: "S-301 Det. 4/S-501; A-501 Sect. B",
        question:
          "TOS at Grid C/4 shown as 114'-6\" on S-301 but A-501 section shows 115'-0\" to suit window head. Confirm governing elevation before Seq 2 L2 beams are set.",
        proposed_solution:
          "Hold S-301 elevation 114'-6\"; architect to adjust head detail.",
        affected_area: "Seq 2, Grids 3–6 L2",
        days_at_risk: 2,
        cost_impact: "tbd",
      },
    }
  );
  await log("rfi", j1.id, "Missing embed plate detail at canopy connection", {
    daysAgo: 14,
    moveTo: ["Submitted", "Answered"],
    due: workDaysBack(5),
    party: "architect",
    fields: {
      to_party: "Sonoran Studio Architects",
      reference: "S-401 Det. 7",
      question:
        "Embed plate EP-3 referenced at canopy beam connection, no detail provided.",
      answer: 'Use EP-2 per S-402 Det. 3 with (4) 3/4" headed studs.',
      answered_by: "Sonoran Studio",
      days_at_risk: 0,
      cost_impact: "no",
    },
  });
  await log(
    "rfi",
    j1.id,
    "Stair 1 stringer-to-landing connection — bolted vs welded",
    {
      daysAgo: 1,
      party: "eor",
      fields: {
        reference: "S-601 Det. 2",
        question:
          "Detail shows welded, shop drawings show bolted clip. Confirm acceptable.",
        days_at_risk: 0,
      },
    }
  );
  await log("rfi", j2.id, "North tower guardrail post spacing exceeds 4'-0\"", {
    daysAgo: 4,
    moveTo: ["Submitted"],
    due: wd(1),
    party: "architect",
    fields: {
      reference: "A-701 / S-702",
      question:
        "Post spacing at landing L3 dimensions to 4'-6\" o.c.; confirm acceptable or add post.",
      days_at_risk: 1,
      cost_impact: "yes",
    },
  });

  await log(
    "submittal",
    j1.id,
    "Erection drawings E1–E12 & erection sequence",
    {
      daysAgo: 30,
      moveTo: ["Submitted", "Approved"],
      fields: {
        spec_section: "05 12 00",
        submittal_type: "erection_drawings",
        revision: "1",
      },
    }
  );
  await log(
    "submittal",
    j1.id,
    "Crane lift plan — 65T RT, critical picks at moment frames",
    {
      daysAgo: 5,
      moveTo: ["Submitted"],
      due: wd(3),
      fields: {
        spec_section: "01 35 00",
        submittal_type: "crane_lift_plan",
        revision: "0",
        submitted_to: "Desert Ridge Builders",
      },
    }
  );
  await log(
    "submittal",
    j3.id,
    "Site-specific erection plan & AB survey procedure",
    {
      daysAgo: 2,
      fields: {
        spec_section: "05 12 00",
        submittal_type: "erection_plan",
        revision: "0",
      },
    }
  );

  await log("co", j1.id, "Added lintel angles at Wing B openings (ASI-04)", {
    daysAgo: 8,
    moveTo: ["Pricing", "Submitted"],
    party: "architect",
    fields: {
      co_type: "lump_sum",
      gc_co_number: "PCO-011",
      reason: "ASI-04 added L6x4 lintels at 14 openings, not in bid documents.",
      amount_requested: 18450,
      schedule_days: 1,
    },
  });
  await log("co", j1.id, "T&M — field drilling at misaligned embeds, Grid 1", {
    daysAgo: 12,
    moveTo: ["Submitted", "Approved"],
    party: "gc",
    fields: {
      co_type: "tm",
      gc_co_number: "PCO-008",
      reason:
        "Embeds by concrete sub out of tolerance; field-drilled 22 holes.",
      amount_requested: 6820,
      amount_approved: 6200,
      schedule_days: 0,
    },
  });
  await log("co", j2.id, "Additional ladder at roof hatch", {
    daysAgo: 1,
    party: "owner",
    fields: {
      co_type: "lump_sum",
      reason: "Owner-requested ladder and safety post at roof hatch.",
      amount_requested: 3950,
    },
  });

  await log(
    "delay",
    j1.id,
    "Seq 2 loads late from fabricator — crew & crane standby",
    {
      daysAgo: 2,
      party: "fabricator",
      priority: "high",
      deliveryId: shortLoad,
      fields: {
        event_date: workDaysBack(2),
        event_time: "06:30",
        location: "Seq 2, Grids 3–6",
        cause: "late_delivery",
        crew_size: 6,
        crew_hours_lost: 30,
        crane_standby_hours: 5,
        labor_rate: 68,
        crane_rate: 95,
        schedule_days: 1,
        affected_sequences: "Seq 2, Seq 3",
        direction_requested:
          "Request GC direction: hold crew on standby (T&M) or demobilize until load 2-3 arrives.",
      },
    }
  );
  await log("backcharge", j1.id, "Mis-punched beam connections B-14, B-22", {
    daysAgo: 7,
    moveTo: ["Submitted"],
    party: "fabricator",
    fields: {
      cause: "fab_error",
      piece_marks: "B-14, B-22 (Seq 1)",
      labor_hours: 14,
      labor_cost: 952,
      equipment_cost: 380,
      material_cost: 120,
    },
  });
  await log("delivery_issue", j1.id, "Load 2-2 short 6 pcs", {
    daysAgo: 3,
    moveTo: ["Fabricator Notified"],
    party: "fabricator",
    deliveryId: shortLoad,
    fields: {
      load_number: "2-2",
      issue_type: "short",
      piece_marks: "B-214, B-215, B-216, 3 clips",
      pieces_affected: 6,
    },
  });
  await log("safety", j1.id, "Unprotected leading edge at L2 deck opening", {
    daysAgo: 1,
    priority: "critical",
    fields: {
      observation_type: "hazard",
      location: "L2, Grid 2/B",
      corrective_action: "Install cable rail; re-brief crew at tailgate.",
    },
  });
  await log("risk", j1.id, "Fabricator capacity — Seq 3/4 shipping slip", {
    daysAgo: 4,
    moveTo: ["Mitigating"],
    fields: {
      probability: 4,
      impact: 4,
      mitigation:
        "Weekly shipping call with Valley Steel; pre-stage Seq 4 canopy steel early.",
    },
  });

  await log("bid", null, "Chandler USD — Gymnasium Addition", {
    daysAgo: 6,
    moveTo: ["Estimating"],
    due: wd(8),
    fields: {
      gc_name: "Desert Ridge Builders",
      project_type: "K-12",
      location: "Chandler, AZ",
      est_tons: 145,
      est_value: 318000,
      est_margin_pct: 18,
      win_probability: 45,
      strategic_fit: 4,
      risk_rating: 2,
    },
  });
  await log("bid", null, "Sky Harbor — Terminal 3 Canopy Retrofit", {
    daysAgo: 20,
    moveTo: ["Estimating", "Bid Submitted"],
    due: workDaysBack(3),
    fields: {
      gc_name: "Camelback Construction Group",
      project_type: "Commercial",
      location: "Phoenix, AZ",
      est_tons: 88,
      est_value: 264000,
      est_margin_pct: 22,
      win_probability: 35,
      strategic_fit: 3,
      risk_rating: 4,
    },
  });
  await log("bid", null, "Tempe Industrial — Pipe Rack Phase 2", {
    daysAgo: 25,
    moveTo: ["Estimating", "Bid Submitted", "Awarded"],
    fields: {
      gc_name: "Camelback Construction Group",
      project_type: "Industrial",
      location: "Tempe, AZ",
      est_tons: 120,
      est_value: 296000,
      est_margin_pct: 20,
      win_probability: 100,
      strategic_fit: 5,
      risk_rating: 2,
    },
  });
}
