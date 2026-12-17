import { z } from "zod";

/**
 * Personal settings (Settings page). Shared by server and client.
 *
 * Storage model: `user_prefs.prefs` holds only the user's own overrides
 * (a sparse PrefsPatch). Company defaults (settings key `pref_defaults`,
 * Admin → User defaults) are also a sparse patch. The effective settings are
 *   DEFAULT_PREFS  ←  company defaults  ←  user overrides
 * resolved leaf by leaf, so a company default change reaches every user who
 * has not overridden that setting, and "Reset to company defaults" simply
 * deletes the user's overrides. Invalid or unknown stored values are ignored
 * leaf by leaf (never thrown), so older or hand-edited JSON cannot break login.
 */

/** In-app notification categories a user can switch on/off. Missing key = on. */
export const NOTIFY_EVENTS = [
  { key: "mention", label: "Mentions" },
  { key: "assignment", label: "Assignments" },
  { key: "approval", label: "Approvals needed" },
  { key: "rfi_due", label: "RFI response due" },
  { key: "delivery_late", label: "Late delivery" },
  { key: "delay_notice", label: "Delay-notice window" },
  { key: "drawing_review", label: "Drawing review" },
  { key: "co_status", label: "Change order status" },
  { key: "report", label: "Scheduled report ready" },
  { key: "other", label: "Other updates" },
] as const;
export type NotifyEvent = (typeof NOTIFY_EVENTS)[number]["key"];
export const NOTIFY_EVENT_KEYS = NOTIFY_EVENTS.map(e => e.key) as [
  NotifyEvent,
  ...NotifyEvent[],
];

/** Saved-view list screens (see saved_views.listKey). */
export const VIEW_LISTS = [
  "jobs",
  "tasks",
  "logs",
  "deliveries",
  "drawings",
  "timesheet",
] as const;
export type ViewList = (typeof VIEW_LISTS)[number];

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM");
/** An in-app path such as "/", "/my-work", "/dashboards/12" or "/jobs/5". */
export const appPath = z
  .string()
  .max(200)
  .refine(
    v =>
      v.startsWith("/") &&
      !v.startsWith("//") &&
      !/[\s\\]/.test(v) &&
      !v.startsWith("/api/") &&
      !v.startsWith("/print/"),
    "Must be an app page"
  );

const appearance = z.object({
  theme: z.enum(["light", "dark", "system"]),
  textSize: z.enum(["s", "m", "l", "xl"]),
  density: z.enum(["comfortable", "compact"]),
  highContrast: z.boolean(),
  reduceMotion: z.boolean(),
  /** Default 3D model quality; "auto" keeps the adaptive renderer. */
  modelQuality: z.enum(["auto", "high", "balanced", "low"]),
});

const home = z.object({
  startPage: appPath,
  pinnedJobIds: z.array(z.number().int().positive()).max(12),
  /** Menu item hrefs in the user's order; items not listed keep their default position after these. */
  navOrder: z.array(z.string().max(80)).max(40),
  /** Menu item hrefs hidden from the side menu. */
  navHidden: z.array(z.string().max(80)).max(40),
  /** Up to 4 hrefs for the phone bottom bar; empty = built-in shortcuts. */
  phoneShortcuts: z.array(z.string().max(80)).max(4),
});

const formats = z.object({
  /** auto = "Nov 5" (adds year when not this year); mdy = 11/05/2026; iso = 2026-11-05; dmy = 05 Nov 2026 */
  dateFormat: z.enum(["auto", "mdy", "iso", "dmy"]),
  /** IANA zone for timestamps; "" = this device's zone. */
  timeZone: z
    .string()
    .max(64)
    .refine(v => {
      if (!v) return true;
      try {
        new Intl.DateTimeFormat("en-US", { timeZone: v });
        return true;
      } catch {
        return false;
      }
    }, "Unknown time zone"),
  weekStart: z.enum(["sun", "mon"]),
  /** tons = US short tons (stored unit); lbs; tonnes = metric t */
  weight: z.enum(["tons", "lbs", "tonnes"]),
  /** ftin = 12'-6 1/2"; ft = 12.54'; mm */
  length: z.enum(["ftin", "ft", "mm"]),
  /** full = $1,250,000; k = $1,250K */
  money: z.enum(["full", "k"]),
  /** Screen language. Spanish covers the field screens (Today, daily report, safety, receiving, offline). */
  language: z.enum(["en", "es"]),
});

const notifications = z.object({
  events: z.partialRecord(z.enum(NOTIFY_EVENT_KEYS), z.boolean()),
  /** Client-side: no toasts or badge pulses in this window; notifications still collect. */
  quietHours: z.object({ enabled: z.boolean(), start: hhmm, end: hhmm }),
  /** Daily in-app digest notification summarising the previous day. */
  digest: z.object({
    enabled: z.boolean(),
    hour: z.number().int().min(0).max(23),
  }),
  /** Which categories also arrive by email. Missing key = on, except those off in DEFAULT_PREFS. */
  emailEvents: z.partialRecord(z.enum(NOTIFY_EVENT_KEYS), z.boolean()),
  /** Send the daily digest by email as well. */
  emailDigest: z.boolean(),
});

/** Display only; never part of a saved lift plan or its safety evaluation. */
export const liftOverlaysSchema = z.object({
  grid: z.boolean(),
  chartRadii: z.boolean(),
  capacityRings: z.boolean(),
  criticalZone: z.boolean(),
  swingPath: z.boolean(),
  craneEnvelope: z.boolean(),
  obstacleLabels: z.boolean(),
  powerLineClearance: z.boolean(),
  powerLineWorkZones: z.boolean(),
  modelPieces: z.boolean(),
  dimensions: z.boolean(),
  northArrow: z.boolean(),
});
export type LiftOverlays = z.infer<typeof liftOverlaysSchema>;
export const DEFAULT_LIFT_OVERLAYS: LiftOverlays = {
  grid: true,
  chartRadii: true,
  capacityRings: true,
  criticalZone: true,
  swingPath: true,
  craneEnvelope: true,
  obstacleLabels: true,
  powerLineClearance: true,
  powerLineWorkZones: true,
  modelPieces: true,
  dimensions: true,
  northArrow: true,
};

export const prefsSchema = z.object({
  appearance,
  home,
  formats,
  notifications,
  liftOverlays: liftOverlaysSchema,
  /** Default saved view per list screen: listKey → saved_views.id */
  defaultViews: z.partialRecord(
    z.enum(VIEW_LISTS),
    z.number().int().positive()
  ),
});
export type Prefs = z.infer<typeof prefsSchema>;
export type PrefsSection = keyof Prefs;
export const PREFS_SECTIONS = Object.keys(prefsSchema.shape) as PrefsSection[];

export const DEFAULT_PREFS: Prefs = {
  appearance: {
    theme: "light",
    textSize: "m",
    density: "comfortable",
    highContrast: false,
    reduceMotion: false,
    modelQuality: "auto",
  },
  home: {
    startPage: "/",
    pinnedJobIds: [],
    navOrder: [],
    navHidden: [],
    phoneShortcuts: [],
  },
  formats: {
    dateFormat: "auto",
    timeZone: "",
    weekStart: "mon",
    weight: "tons",
    length: "ftin",
    money: "full",
    language: "en",
  },
  notifications: {
    events: {},
    quietHours: { enabled: false, start: "20:00", end: "06:00" },
    digest: { enabled: false, hour: 6 },
    // Scheduled reports and general updates stay in the app unless a person turns them on.
    emailEvents: { report: false, other: false },
    emailDigest: false,
  },
  liftOverlays: { ...DEFAULT_LIFT_OVERLAYS },
  defaultViews: {},
};

/**
 * A sparse change. Record sections (`notifications.events`, `defaultViews`)
 * merge key by key; `null` removes a defaultViews entry.
 */
export const prefsPatchSchema = z
  .object({
    appearance: appearance.partial().strict().optional(),
    home: home.partial().strict().optional(),
    formats: formats.partial().strict().optional(),
    liftOverlays: liftOverlaysSchema.partial().strict().optional(),
    notifications: z
      .object({
        events: z
          .partialRecord(z.enum(NOTIFY_EVENT_KEYS), z.boolean())
          .optional(),
        quietHours: notifications.shape.quietHours.optional(),
        digest: notifications.shape.digest.optional(),
        emailEvents: z
          .partialRecord(z.enum(NOTIFY_EVENT_KEYS), z.boolean())
          .optional(),
        emailDigest: z.boolean().optional(),
      })
      .strict()
      .optional(),
    defaultViews: z
      .partialRecord(z.enum(VIEW_LISTS), z.number().int().positive().nullable())
      .optional(),
  })
  .strict();
export type PrefsPatch = z.infer<typeof prefsPatchSchema>;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Keep only valid leaves of an arbitrary stored value (sparse result). */
export function sanitizeOverrides(raw: unknown): PrefsPatch {
  const out: Obj = {};
  if (!isObj(raw)) return {};
  for (const section of PREFS_SECTIONS) {
    const value = raw[section];
    if (!isObj(value)) continue;
    if (section === "defaultViews") {
      const views: Obj = {};
      for (const [k, v] of Object.entries(value)) {
        if (
          (VIEW_LISTS as readonly string[]).includes(k) &&
          typeof v === "number" &&
          Number.isInteger(v) &&
          v > 0
        )
          views[k] = v;
      }
      if (Object.keys(views).length) out.defaultViews = views;
      continue;
    }
    const shape = (
      prefsSchema.shape[section] as unknown as z.ZodObject<
        Record<string, z.ZodType>
      >
    ).shape;
    const sec: Obj = {};
    for (const [k, v] of Object.entries(value)) {
      const leaf = shape[k];
      if (!leaf) continue;
      if (
        section === "notifications" &&
        (k === "events" || k === "emailEvents")
      ) {
        const ev: Obj = {};
        if (isObj(v))
          for (const [e, on] of Object.entries(v))
            if (
              (NOTIFY_EVENT_KEYS as readonly string[]).includes(e) &&
              typeof on === "boolean"
            )
              ev[e] = on;
        if (Object.keys(ev).length) sec[k] = ev;
        continue;
      }
      if (leaf.safeParse(v).success) sec[k] = v;
    }
    if (Object.keys(sec).length) out[section] = sec;
  }
  return out as PrefsPatch;
}

/** Apply a patch to sparse overrides (returns a new sparse object). */
export function mergeOverrides(
  base: PrefsPatch,
  patch: PrefsPatch
): PrefsPatch {
  const out: Obj = JSON.parse(JSON.stringify(base ?? {}));
  for (const section of PREFS_SECTIONS) {
    const p = (patch as Obj)[section];
    if (!isObj(p)) continue;
    const cur: Obj = isObj(out[section]) ? (out[section] as Obj) : {};
    for (const [k, v] of Object.entries(p)) {
      if (v === undefined) continue;
      if (section === "defaultViews") {
        if (v === null) delete cur[k];
        else cur[k] = v;
      } else if (
        section === "notifications" &&
        (k === "events" || k === "emailEvents") &&
        isObj(v)
      ) {
        cur[k] = { ...(isObj(cur[k]) ? cur[k] : {}), ...v };
      } else {
        cur[k] = v;
      }
    }
    if (Object.keys(cur).length) out[section] = cur;
    else delete out[section];
  }
  return sanitizeOverrides(out);
}

/** Remove a whole section (or everything) from sparse overrides. */
export function resetOverrides(
  base: PrefsPatch,
  section?: PrefsSection
): PrefsPatch {
  if (!section) return {};
  const out: Obj = { ...(base as Obj) };
  delete out[section];
  return out as PrefsPatch;
}

/** DEFAULT_PREFS ← company ← user, leaf by leaf. */
export function resolvePrefs(company: unknown, user: unknown): Prefs {
  const layers = [sanitizeOverrides(company), sanitizeOverrides(user)] as Obj[];
  const out = JSON.parse(JSON.stringify(DEFAULT_PREFS)) as Obj;
  for (const layer of layers) {
    for (const section of PREFS_SECTIONS) {
      const l = layer[section];
      if (!isObj(l)) continue;
      const target = out[section] as Obj;
      for (const [k, v] of Object.entries(l)) {
        if (
          section === "notifications" &&
          (k === "events" || k === "emailEvents") &&
          isObj(v)
        )
          target[k] = { ...(target[k] as Obj), ...v };
        else if (section === "defaultViews") target[k] = v;
        else target[k] = v;
      }
    }
  }
  return out as Prefs;
}

/** Whether an in-app notification of this kind should be created for the user. */
export function wantsNotification(prefs: Prefs, kind: NotifyEvent): boolean {
  return prefs.notifications.events[kind] !== false;
}

/**
 * Whether a notification of this kind should also be emailed. Email is a copy of the in-app
 * notification, so a category switched off in the app is never emailed.
 */
export function wantsEmail(prefs: Prefs, kind: NotifyEvent): boolean {
  return (
    wantsNotification(prefs, kind) &&
    prefs.notifications.emailEvents[kind] !== false
  );
}

/** Legacy notifications have no kind column. New notifications retain exact kinds in settings sidecars. */
export function inferNotificationKind(title: string, link = ""): NotifyEvent {
  const text = `${title} ${link}`.toLowerCase();
  if (/mentioned|mention/.test(title.toLowerCase())) return "mention";
  if (/assigned|assignment/.test(title.toLowerCase())) return "assignment";
  if (/drawing/.test(text)) return "drawing_review";
  if (/delivery|deliveries|late load/.test(text)) return "delivery_late";
  if (/delay[- _]?notice|\/dn\//.test(text)) return "delay_notice";
  if (/rfi/.test(text)) return "rfi_due";
  if (/change order|\/co\//.test(text)) return "co_status";
  if (/approv|reject|submitted|returned/.test(title.toLowerCase()))
    return "approval";
  if (/report.*ready|scheduled report/.test(text)) return "report";
  return "other";
}

/** Whether `now` (HH:MM in the user's zone) falls inside quiet hours (handles overnight windows). */
export function inQuietHours(prefs: Prefs, hhmmNow: string): boolean {
  const q = prefs.notifications.quietHours;
  if (!q.enabled || q.start === q.end) return false;
  return q.start < q.end
    ? hhmmNow >= q.start && hhmmNow < q.end
    : hhmmNow >= q.start || hhmmNow < q.end;
}
