/**
 * Crane lift plan document (stored in lift_plans.data).
 *
 * Units: feet, pounds (US), degrees, kV, mph, psf. Plan coordinates are feet in the same
 * x/y plan axes as the job's 3D model (x = east, y = north, z = up / elevation above grade).
 *
 * This is a planning aid. The crane manufacturer's load chart and notes, the operator and the
 * qualified lift director govern every lift.
 */
import { z } from "zod";

export const LIFT_PLAN_STATUSES = ["draft", "issued", "void"] as const;
export type LiftPlanStatus = (typeof LIFT_PLAN_STATUSES)[number];

/** Default % of chart capacity at or above which a lift is treated as critical. */
export const DEFAULT_CRITICAL_PCT = 75;
export const MAX_LIFTS = 60;
export const MAX_OBSTACLES = 60;
export const MAX_PLANS_PER_JOB = 300;

const coord = z.number().finite().min(-20000).max(20000);
const dist = z.number().finite().min(0).max(5000);
const lb = z.number().finite().min(0).max(10_000_000);
const text = (max: number) => z.string().max(max);
const itemId = z.string().min(1).max(40);
export const xySchema = z.object({ x: coord, y: coord });
export type XY = z.infer<typeof xySchema>;

const ascending = (values: number[]) =>
  values.every((v, i) => i === 0 || v > values[i - 1]);

/**
 * Load chart copied from the actual manufacturer chart for the configuration in use.
 * capacities[r][b] = gross rated capacity (lb) at radii[r] with boomLengths[b]; null = blank / not rated.
 */
export const loadChartSchema = z
  .object({
    name: text(160),
    /** Manufacturer, model, chart number / page, serial — where the numbers came from. */
    source: text(300),
    /** e.g. "360°, outriggers fully extended, 22,000 lb counterweight, main boom". */
    configuration: text(300),
    /** Fictional training chart. Plans that use it cannot be issued. */
    demo: z.boolean(),
    boomLengths: z
      .array(z.number().finite().positive().max(2000))
      .min(1)
      .max(40),
    radii: z.array(z.number().finite().positive().max(2000)).min(1).max(120),
    capacities: z.array(z.array(lb.nullable()).max(40)).max(120),
    notes: text(2000),
  })
  .superRefine((chart, ctx) => {
    if (!ascending(chart.boomLengths))
      ctx.addIssue({
        code: "custom",
        path: ["boomLengths"],
        message:
          "Boom lengths must be listed in increasing order without repeats.",
      });
    if (!ascending(chart.radii))
      ctx.addIssue({
        code: "custom",
        path: ["radii"],
        message: "Radii must be listed in increasing order without repeats.",
      });
    if (chart.capacities.length !== chart.radii.length)
      ctx.addIssue({
        code: "custom",
        path: ["capacities"],
        message: "The chart needs one capacity row per radius.",
      });
    chart.capacities.forEach((row, r) => {
      if (row.length !== chart.boomLengths.length)
        ctx.addIssue({
          code: "custom",
          path: ["capacities", r],
          message:
            "Each capacity row needs one value (or blank) per boom length.",
        });
    });
  });
export type LoadChart = z.infer<typeof loadChartSchema>;

export const craneSchema = z.object({
  label: text(120),
  /** Optional link to an equipment record (crane) on the equipment calendar. */
  equipmentId: z.number().int().positive().nullable(),
  /** Center of rotation, plan feet. */
  position: xySchema,
  /** Carrier heading in degrees (0 = +x / east, counter-clockwise positive); used for the outrigger footprint. */
  heading: z.number().finite().min(-720).max(720),
  /** Boom length in use (ft) when a lift does not override it. */
  boomLength: z.number().finite().positive().max(2000),
  /** Boom foot pin height above grade (ft). */
  boomFootHeight: dist,
  /** Horizontal offset of the boom foot pin from the center of rotation (ft, positive toward the boom tip). */
  boomFootOffset: z.number().finite().min(-60).max(60),
  /** Boom tip sheave to hook minimum distance (anti two-block allowance), ft. */
  tipToHookMin: dist,
  /** Boom angle limits from the chart (degrees from horizontal). */
  minBoomAngle: z.number().finite().min(0).max(90),
  maxBoomAngle: z.number().finite().min(0).max(90),
  /** Counterweight tail-swing radius (ft). */
  tailSwing: dist,
  /** Top of house/counterweight/cab above grade (ft); required for power-line checks. */
  upperWorksHeight: dist.optional(),
  /** Outrigger float center-to-center spread (ft): length along the carrier heading, width across it. */
  outriggerSpread: z.object({ length: dist, width: dist }),
  /** Weight to add to the load per the chart notes: hook block, headache ball, stowed jib, etc. (lb). */
  deductionsLb: lb,
  deductionNote: text(300),
  chart: loadChartSchema,
});
export type Crane = z.infer<typeof craneSchema>;

export const riggingItemSchema = z.object({ id: itemId, label: text(120), lb });
export type RiggingItem = z.infer<typeof riggingItemSchema>;

/** A model piece included in a lift (key = 3D model piece key). lb null = weight unknown in the model. */
/** `lb` = weight the planner verified (null until entered; missing weights block issue).
 * `estimateLb` = the model's size × length estimate, a hint only: it never counts toward the load. */
export const liftPieceSchema = z.object({
  key: text(120),
  label: text(160),
  lb: lb.nullable(),
  estimateLb: lb.nullable().optional(),
});
export type LiftPiece = z.infer<typeof liftPieceSchema>;

export const LIFT_LOAD_SOURCES = ["manual", "weight_calc", "model"] as const;
export const LIFT_SWINGS = ["short", "cw", "ccw"] as const;

export const liftSchema = z.object({
  id: itemId,
  name: text(160),
  /** Net load weight (lb): piece / assembly only, excluding rigging and deductions. */
  loadLb: lb,
  loadSource: z.enum(LIFT_LOAD_SOURCES),
  pieces: z.array(liftPieceSchema).max(200),
  rigging: z.array(riggingItemSchema).max(30),
  /** Plan position (ft) of the load's center of gravity at pick and at set. */
  pick: xySchema,
  set: xySchema,
  /** Elevation (ft above grade) of the bottom of the load at pick and at set. */
  pickElevation: coord,
  setElevation: coord,
  /** Load height (bottom of load to rigging attachment point), ft. */
  loadHeight: dist,
  /** Rigging height (hook to attachment point), ft. */
  riggingHeight: dist,
  /** Minimum clearance (ft) kept between the bottom of the load and anything it swings over. */
  travelClearance: dist,
  /** Swing direction from pick to set: shortest, clockwise or counter-clockwise (plan view). */
  swing: z.enum(LIFT_SWINGS),
  /** Per-lift boom length (ft); null = crane boom length. */
  boomLength: z.number().finite().positive().max(2000).nullable(),
  notes: text(1000),
});
export type Lift = z.infer<typeof liftSchema>;

const obstacleBase = { id: itemId, label: text(120) };
/** Obstacles are axis-aligned rectangles (a and b = opposite plan corners); power lines are segments a→b. */
export const obstacleSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("structure"),
    ...obstacleBase,
    a: xySchema,
    b: xySchema,
    height: dist,
  }),
  z.object({
    kind: z.literal("powerline"),
    ...obstacleBase,
    a: xySchema,
    b: xySchema,
    height: dist,
    kv: z.number().finite().positive().max(2000),
  }),
  z.object({
    kind: z.literal("zone"),
    ...obstacleBase,
    a: xySchema,
    b: xySchema,
  }),
]);
export type Obstacle = z.infer<typeof obstacleSchema>;

export const liftSiteSchema = z.object({
  windMph: z.number().finite().min(0).max(200).nullable(),
  windLimitMph: z.number().finite().min(0).max(200).nullable(),
  /** Highest single outrigger load (lb) from the manufacturer's outrigger-load calculator. */
  maxOutriggerLoadLb: lb.nullable(),
  matWidthFt: dist.nullable(),
  matLengthFt: dist.nullable(),
  /** Allowable ground bearing pressure (psf) from the geotechnical report / engineer. */
  allowableBearingPsf: z.number().finite().min(0).max(1_000_000).nullable(),
  groundNotes: text(1000),
});

export const liftCrewSchema = z.object({
  liftDirector: text(120),
  operator: text(120),
  signalPerson: text(120),
  rigger: text(120),
  preparedBy: text(120),
});

export const liftPlanDataSchema = z.object({
  v: z.literal(1),
  crane: craneSchema,
  lifts: z.array(liftSchema).max(MAX_LIFTS),
  obstacles: z.array(obstacleSchema).max(MAX_OBSTACLES),
  criticalPct: z.number().finite().min(1).max(100),
  site: liftSiteSchema,
  crew: liftCrewSchema,
  notes: text(4000),
  /** Show the job's 3D model pieces in the plan view. */
  showModel: z.boolean(),
});
export type LiftPlanData = z.infer<typeof liftPlanDataSchema>;

const round50 = (n: number) => Math.floor(n / 50) * 50;

/**
 * Fictional training chart (NOT a real crane). Values are generated so the planner behaves sensibly;
 * plans that use it cannot be issued.
 */
export function demoLoadChart(): LoadChart {
  const boomLengths = [35, 50, 65, 80, 95, 110];
  const radii = [10, 12, 15, 20, 25, 30, 35, 40, 45, 50, 60, 70, 80, 90, 100];
  const capacities = radii.map(r =>
    boomLengths.map(l => {
      if (r > l * 0.92 || r < l * Math.cos((80 * Math.PI) / 180) + 3)
        return null;
      const structural = 100_000 * (1 - (l - 35) * 0.0025);
      const tipping = (1_150_000 / (r + 5)) * (1 - (l - 35) * 0.003);
      return round50(Math.min(structural, tipping));
    })
  );
  return {
    name: "Demo 50-ton RT — FICTIONAL training chart",
    source:
      "Generated sample values. Not from any manufacturer. Do not use for an actual lift.",
    configuration: "360°, outriggers fully extended (fictional)",
    demo: true,
    boomLengths,
    radii,
    capacities,
    notes:
      "Replace with the actual manufacturer chart for the crane, configuration and counterweight in use.",
  };
}

export function newLiftId(): string {
  return `l${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export function defaultLift(
  name = "Lift 1",
  at?: { pick?: XY; set?: XY }
): Lift {
  return {
    id: newLiftId(),
    name,
    loadLb: 4000,
    loadSource: "manual",
    pieces: [],
    rigging: [{ id: "r1", label: "Slings and shackles", lb: 150 }],
    pick: at?.pick ?? { x: -25, y: 20 },
    set: at?.set ?? { x: 30, y: 30 },
    pickElevation: 0,
    setElevation: 28,
    loadHeight: 2,
    riggingHeight: 10,
    travelClearance: 5,
    swing: "short",
    boomLength: null,
    notes: "",
  };
}

export function defaultLiftPlanData(): LiftPlanData {
  return {
    v: 1,
    crane: {
      label: "Crane 1",
      equipmentId: null,
      position: { x: 0, y: 0 },
      heading: 0,
      boomLength: 80,
      boomFootHeight: 8,
      boomFootOffset: 2,
      tipToHookMin: 8,
      minBoomAngle: 0,
      maxBoomAngle: 80,
      tailSwing: 13,
      outriggerSpread: { length: 24, width: 22 },
      deductionsLb: 800,
      deductionNote: "Hook block and headache ball per chart notes",
      chart: demoLoadChart(),
    },
    lifts: [defaultLift()],
    obstacles: [
      {
        kind: "structure",
        id: "o1",
        label: "Building",
        a: { x: 15, y: 15 },
        b: { x: 75, y: 55 },
        height: 26,
      },
    ],
    criticalPct: DEFAULT_CRITICAL_PCT,
    site: {
      windMph: null,
      windLimitMph: 20,
      maxOutriggerLoadLb: null,
      matWidthFt: 4,
      matLengthFt: 4,
      allowableBearingPsf: null,
      groundNotes: "",
    },
    crew: {
      liftDirector: "",
      operator: "",
      signalPerson: "",
      rigger: "",
      preparedBy: "",
    },
    notes: "",
    showModel: true,
  };
}
