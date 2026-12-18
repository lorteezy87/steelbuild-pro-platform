import { z } from "zod";

/**
 * Field safety: job hazard analyses (JHA / pre-task plans), toolbox talks with crew sign-in, and the crew's
 * certifications with expiry dates. References are to OSHA 29 CFR 1926 Subpart R (steel erection) and
 * Subpart CC (cranes); the company's own safety program governs where it is stricter.
 */

export const CERT_KINDS = [
  { key: "osha10", label: "OSHA 10" },
  { key: "osha30", label: "OSHA 30" },
  { key: "fall_competent", label: "Fall protection competent person" },
  { key: "fall_authorized", label: "Fall protection authorized user" },
  { key: "connector", label: "Connector (Subpart R training)" },
  { key: "decking", label: "Controlled decking zone (Subpart R training)" },
  { key: "rigger", label: "Qualified rigger" },
  { key: "signal_person", label: "Qualified signal person" },
  { key: "crane_operator", label: "Crane operator (NCCCO or equal)" },
  { key: "welder", label: "Certified welder (AWS D1.1)" },
  { key: "mewp", label: "Aerial lift / MEWP operator" },
  { key: "forklift", label: "Forklift / telehandler operator" },
  { key: "first_aid", label: "First aid / CPR" },
  { key: "other", label: "Other" },
] as const;
export type CertKind = (typeof CERT_KINDS)[number]["key"];
export const CERT_KIND_KEYS = CERT_KINDS.map(k => k.key) as [
  CertKind,
  ...CertKind[],
];
export const certKindLabel = (key: string) =>
  CERT_KINDS.find(k => k.key === key)?.label ?? key;

/** A card expiring within this many days is flagged on the crew list, the Today screen and sign-in. */
export const CERT_EXPIRING_DAYS = 30;
export type CertStatus = "expired" | "expiring" | "current" | "no_expiry";

const dayNumber = (day: string) => Date.parse(`${day}T00:00:00Z`) / 86_400_000;
export function certStatus(
  expiresOn: string | null,
  today: string
): CertStatus {
  if (!expiresOn) return "no_expiry";
  const left = dayNumber(expiresOn) - dayNumber(today);
  if (left < 0) return "expired";
  if (left <= CERT_EXPIRING_DAYS) return "expiring";
  return "current";
}
export function daysLeft(expiresOn: string, today: string) {
  return Math.round(dayNumber(expiresOn) - dayNumber(today));
}

export const zDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");

export const certInput = z.object({
  id: z.number().int().positive().optional(),
  userId: z.number().int().positive(),
  kind: z.enum(CERT_KIND_KEYS),
  /** Required for "other"; otherwise an optional detail such as the crane type or weld process. */
  name: z.string().trim().max(128).default(""),
  number: z.string().trim().max(64).default(""),
  issuer: z.string().trim().max(128).default(""),
  issuedOn: zDay.nullable().default(null),
  expiresOn: zDay.nullable().default(null),
});
export type CertInput = z.infer<typeof certInput>;

/* ------------------------------------------------------------------ */
/* JHA and toolbox talks                                               */
/* ------------------------------------------------------------------ */

export const SAFETY_FORM_KINDS = {
  jha: "Job hazard analysis",
  toolbox: "Toolbox talk",
} as const;
export type SafetyFormKind = keyof typeof SAFETY_FORM_KINDS;

export const PPE_ITEMS = [
  "Hard hat",
  "Safety glasses",
  "Hi-vis vest",
  "Gloves",
  "Safety-toe boots",
  "Full-body harness and SRL",
  "Hearing protection",
  "Welding hood and leathers",
  "Face shield",
  "Respirator",
] as const;

export const PERMITS = [
  "Hot work permit",
  "Critical lift plan",
  "Fall rescue plan",
  "Work near power lines",
  "Confined space permit",
] as const;

export const jhaStep = z.object({
  step: z.string().trim().max(300).default(""),
  hazards: z.string().trim().max(600).default(""),
  controls: z.string().trim().max(600).default(""),
});
export type JhaStep = z.infer<typeof jhaStep>;

export const safetyFormInput = z.object({
  id: z.number().int().positive().optional(),
  projectId: z.number().int().positive(),
  kind: z.enum(["jha", "toolbox"]),
  formDate: zDay,
  title: z.string().trim().min(1, "Give it a title").max(200),
  taskId: z.number().int().positive().nullable().default(null),
  location: z.string().trim().max(160).default(""),
  /** Toolbox talk: talking points. JHA: anything else the crew must know. */
  notes: z.string().trim().max(8000).default(""),
  steps: z.array(jhaStep).max(30).default([]),
  ppe: z.array(z.string().trim().max(60)).max(20).default([]),
  permits: z.array(z.string().trim().max(60)).max(10).default([]),
  /** A fall rescue plan, crane lift or other stop-work item the foreman confirmed. */
  stopWork: z.string().trim().max(1000).default(""),
});
export type SafetyFormInput = z.infer<typeof safetyFormInput>;

/** A JHA is ready to sign when every step names its hazards and controls. */
export function jhaProblems(
  f: Pick<SafetyFormInput, "kind" | "steps" | "ppe" | "notes">
) {
  const out: string[] = [];
  if (f.kind === "jha") {
    const steps = f.steps.filter(s => s.step || s.hazards || s.controls);
    if (!steps.length) out.push("Add at least one task step.");
    steps.forEach((s, i) => {
      if (!s.step) out.push(`Step ${i + 1} has no task step.`);
      if (!s.hazards) out.push(`Step ${i + 1} has no hazards.`);
      if (!s.controls) out.push(`Step ${i + 1} has no controls.`);
    });
    if (!f.ppe.length) out.push("Pick the PPE for the work.");
  } else if (!f.notes.trim()) out.push("Write the talking points.");
  return out;
}

/** Starting points for the most common steel erection JHAs. The foreman edits them for the day's work. */
export const JHA_TEMPLATES: {
  key: string;
  title: string;
  steps: JhaStep[];
  ppe: string[];
  permits: string[];
}[] = [
  {
    key: "erect",
    title: "Erect columns and beams",
    steps: [
      {
        step: "Check anchor rods and footings before setting columns",
        hazards:
          "Column tips over; anchor rods repaired or missing without the EOR's approval",
        controls:
          "At least 4 anchor rods per column (1926.755); written notice from the GC that concrete has reached strength; repairs approved before erection",
      },
      {
        step: "Rig and hoist members",
        hazards: "Rigging failure; load swings; crew under the load",
        controls:
          "Qualified rigger inspects rigging before each shift; tag lines; no one under a suspended load; multiple-lift rigging no more than 5 members (1926.753(e))",
      },
      {
        step: "Connect members at height",
        hazards: "Falls from the connection point",
        controls:
          "Connectors tied off above 2 stories or 30 ft (1926.760(b)); 100% tie-off for everyone else above 15 ft; SRL anchored overhead",
      },
      {
        step: "Make the initial connection before releasing the load",
        hazards: "Member falls when the hoist line is released",
        controls:
          "At least 2 bolts per connection, wrench-tight, before release (1926.756(a))",
      },
    ],
    ppe: [
      "Hard hat",
      "Safety glasses",
      "Hi-vis vest",
      "Gloves",
      "Safety-toe boots",
      "Full-body harness and SRL",
    ],
    permits: ["Critical lift plan", "Fall rescue plan"],
  },
  {
    key: "boltup",
    title: "Bolt-up, plumb and torque",
    steps: [
      {
        step: "Access the connection from a lift or beam",
        hazards: "Falls; lift tips on uneven ground",
        controls:
          "MEWP-trained operator; tie off inside the basket; check ground and outriggers",
      },
      {
        step: "Run impact wrenches and tension bolts",
        hazards: "Hand and finger pinch; dropped tools and bolts; noise",
        controls:
          "Tool lanyards; bolt bags; barricade the drop zone below; hearing protection",
      },
      {
        step: "Plumb with cables and come-alongs",
        hazards: "Cable or anchor fails under tension",
        controls:
          "Rated hardware only; stay out of the line of the cable; remove guys only with the EOR's sequence",
      },
    ],
    ppe: [
      "Hard hat",
      "Safety glasses",
      "Hi-vis vest",
      "Gloves",
      "Safety-toe boots",
      "Full-body harness and SRL",
      "Hearing protection",
    ],
    permits: ["Fall rescue plan"],
  },
  {
    key: "deck",
    title: "Land and install metal deck",
    steps: [
      {
        step: "Land deck bundles",
        hazards:
          "Overloaded or unsecured bundles; bundles landed on unbolted framing",
        controls:
          "Land only on framing with all bolts in; bundles over a support; secure against wind at the end of the shift",
      },
      {
        step: "Spread and attach deck in the controlled decking zone",
        hazards: "Falls through openings or off the leading edge",
        controls:
          "CDZ only between 15 and 30 ft, no more than 90 ft by 90 ft, trained deckers only (1926.760(c)); cover and mark openings right away",
      },
      {
        step: "Weld or screw off the deck",
        hazards: "Burns; arc flash; fire below",
        controls:
          "Hot work permit; fire watch below for 30 minutes after; extinguisher within reach",
      },
    ],
    ppe: [
      "Hard hat",
      "Safety glasses",
      "Hi-vis vest",
      "Gloves",
      "Safety-toe boots",
      "Full-body harness and SRL",
      "Welding hood and leathers",
    ],
    permits: ["Hot work permit", "Fall rescue plan"],
  },
  {
    key: "weld",
    title: "Field welding and cutting",
    steps: [
      {
        step: "Set up the welding machine and leads",
        hazards: "Electric shock; trip hazards from leads",
        controls:
          "Inspect leads for damage; ground clamp at the work; route leads clear of walkways",
      },
      {
        step: "Weld or cut at the connection",
        hazards: "Fire; burns; fumes; arc flash to others",
        controls:
          "Hot work permit; clear combustibles 35 ft or cover them; fire watch; screens for passers-by; ventilation or respirator",
      },
    ],
    ppe: [
      "Hard hat",
      "Welding hood and leathers",
      "Gloves",
      "Safety-toe boots",
      "Respirator",
    ],
    permits: ["Hot work permit"],
  },
];

/** Toolbox talk topics for an erection crew, each with talking points the foreman can read out or edit. */
export const TOOLBOX_TOPICS: { key: string; title: string; points: string }[] =
  [
    {
      key: "fall_subpart_r",
      title: "Fall protection in steel erection",
      points:
        "• Above 15 ft, everyone not connecting or decking in a CDZ is tied off.\n• Connectors: tied off above 2 stories or 30 ft, and trained in connector work.\n• Inspect your harness, SRL and anchor every shift. Pull anything damaged.\n• Know the rescue plan: who goes, with what, and how fast. Suspension trauma starts in minutes.",
    },
    {
      key: "suspended_loads",
      title: "Working under suspended loads",
      points:
        "• Nobody under a load unless they are connecting or hooking it.\n• Plan the route so loads do not pass over people (1926.753(d)).\n• Use tag lines and stay out of the swing radius.\n• If you see someone under the load, stop the pick.",
    },
    {
      key: "rigging",
      title: "Rigging inspection",
      points:
        "• The qualified rigger inspects slings, shackles and hooks before each shift.\n• Pull slings with cuts, kinks, crushing, heat damage or missing tags.\n• Know the sling angle: a lower angle means a higher load on each leg.\n• Christmas-treeing: 5 members at most, and only with trained crew (1926.753(e)).",
    },
    {
      key: "hand_signals",
      title: "Crane hand signals and the signal person",
      points:
        "• One qualified signal person per lift; everyone knows who it is.\n• Anyone can signal an emergency stop.\n• Review the standard signals with the operator before the first pick.\n• Lose sight or radio contact: stop.",
    },
    {
      key: "anchor_rods",
      title: "Column anchorage and stability",
      points:
        "• 4 anchor rods minimum per column (1926.755).\n• No erection until the GC confirms in writing that footings are at strength.\n• Any anchor rod repair or field change needs the EOR's approval before setting.\n• Guy or brace as the erection plan calls for, and never remove bracing early.",
    },
    {
      key: "bolting",
      title: "Initial connections and bolting",
      points:
        "• At least 2 bolts per connection, wrench-tight, before the hoist line is released.\n• Double connections at columns need a seat or a temporary bolt so one side stays connected.\n• Bolt bags and tool lanyards: nothing falls.\n• Barricade the drop zone below bolting.",
    },
    {
      key: "decking",
      title: "Controlled decking zone",
      points:
        "• CDZ only between 15 and 30 ft, and no bigger than 90 by 90 ft.\n• Only trained deckers inside the zone; everyone else stays out.\n• Leading edge no more than 3,000 sq ft of unsecured deck.\n• Cover and mark openings as soon as they are cut.",
    },
    {
      key: "hot_work",
      title: "Hot work and fire watch",
      points:
        "• No welding or cutting without a hot work permit.\n• Clear or cover combustibles within 35 ft, including below the work.\n• Fire watch stays 30 minutes after the work stops.\n• Extinguisher within reach of every welder.",
    },
    {
      key: "heat",
      title: "Heat illness",
      points:
        "• Water, rest, shade: drink about a cup every 15 to 20 minutes.\n• New and returning workers need time to get used to the heat.\n• Signs: cramps, dizziness, confusion, no sweating. Confusion means call 911.\n• Watch your partner, especially working at height.",
    },
    {
      key: "ladders",
      title: "Ladders and access",
      points:
        "• Extension ladders 3 ft above the landing and tied off.\n• Three points of contact; nothing in your hands while climbing.\n• Inspect for damage before use; tag out a bad ladder.\n• Use the lift or stairs where you can.",
    },
    {
      key: "housekeeping",
      title: "Housekeeping on deck and at the laydown yard",
      points:
        "• Keep walking paths clear of bolts, scrap and leads.\n• Stack steel on dunnage so it cannot roll.\n• Secure loose material against wind at the end of the day.\n• Trash in the bin, not off the edge.",
    },
    {
      key: "power_lines",
      title: "Cranes near power lines",
      points:
        "• Find the lines and their voltage before the crane sets up.\n• Keep 20 ft from lines up to 350 kV unless the utility de-energizes them (1926.1408).\n• A dedicated spotter watches the clearance during every pick near lines.\n• If the crane contacts a line, stay put unless there is fire; jump clear, never step.",
    },
  ];
