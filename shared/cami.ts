import { z } from "zod";
import { CAMI_PROFILES, CAMI_SHEETS, camiSheetNumber } from "./camiProfiles";
import {
  newFlight,
  stairFlightSchema,
  stairEvidence,
  elevationFromNote,
  runFromNote,
  riseFromNote,
} from "./stairs";

const num = z.number().finite().min(-10000).max(10000);
const refSchema = z.object({
  sheetId: z.number().int().positive(),
  sheet: z.string().max(80),
  rev: z.number().int().min(0),
  page: z.number().int().min(1).max(500),
  hash: z.string().max(32),
});
export type CamiSource = z.infer<typeof refSchema>;
export type CamiPage = Omit<CamiSource, "hash"> & {
  parts: string[];
  geometryHash?: string;
};
const flightSchema = z.object({
  flight: stairFlightSchema,
  refs: z.array(z.string().max(100)).max(60),
  supported: z.array(z.string().max(400)).max(30),
  estimates: z.array(z.string().max(600)).max(30),
  edited: z.boolean(),
});
const landingSchema = z.object({
  id: z.string().max(80),
  name: z.string().max(120),
  x: num,
  y: num,
  z: num,
  width: z.number().finite().min(1).max(60),
  depth: z.number().finite().min(0.5).max(60),
  thickness: z.number().finite().min(0.1).max(24),
  refs: z.array(z.string().max(100)).max(60),
  estimates: z.array(z.string().max(600)).max(30),
});
const overrideSchema = z.object({ dx: num, dy: num, dz: num });
export const camiDraftSchema = z
  .object({
    v: z.literal(1),
    sourceKey: z.string().max(40),
    created: z.string().max(40),
    completeSources: z.boolean(),
    sources: z.array(refSchema).max(200),
    issues: z.array(z.string().max(800)).max(500),
    assemblies: z
      .array(
        z.object({
          number: z.number().int().min(1).max(3),
          name: z.string().max(100),
          hold: z.boolean(),
          flights: z.array(flightSchema).max(60),
          landings: z.array(landingSchema).max(60),
          issues: z.array(z.string().max(800)).max(100),
        })
      )
      .max(3),
    overrides: z
      .record(z.string().max(120), overrideSchema)
      .refine(
        v => Object.keys(v).length <= 1000,
        "Too many component overrides"
      ),
  })
  .refine(
    d => new Set(d.assemblies.map(a => a.number)).size === d.assemblies.length,
    "Duplicate assemblies"
  )
  .refine(d => {
    const ids = d.assemblies.flatMap(a => [
      ...a.flights.map(f => f.flight.id),
      ...a.landings.map(l => l.id),
    ]);
    return new Set(ids).size === ids.length;
  }, "Duplicate component identities");
export type CamiDraft = z.infer<typeof camiDraftSchema>;
export type CamiFlight = z.infer<typeof flightSchema>;
export type CamiLanding = z.infer<typeof landingSchema>;
export function camiHash(text: string) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++)
    h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0).toString(16);
}
export function camiSourceKey(sources: CamiSource[]) {
  return camiHash(
    JSON.stringify(
      [...sources].sort(
        (a, b) =>
          a.sheet.localeCompare(b.sheet) || a.page - b.page || a.rev - b.rev
      )
    )
  );
}
export function camiRef(source: Omit<CamiSource, "hash">) {
  return `${source.sheet} · Rev ${source.rev} · p${source.page}`;
}

export function buildCamiDraft(
  input: CamiPage[],
  previous?: CamiDraft
): CamiDraft {
  const pages = [
    ...new Map(
      input
        .filter(p => CAMI_SHEETS.includes(camiSheetNumber(p.sheet)))
        .map(p => [
          `${p.sheetId}:${p.rev}:${p.page}`,
          { ...p, sheet: camiSheetNumber(p.sheet) },
        ])
    ).values(),
  ];
  if (!pages.length || !pages.some(p => /\bCAMI\b/i.test(p.parts.join(" "))))
    throw new Error(
      "No recognized CAMI drawing set. This builder is specific to CAMI Stairs 1–3."
    );
  // Use a single latest revision per sheet, including when the caller supplies old revisions.
  const latest = pages.filter(
    p => !pages.some(q => q.sheet === p.sheet && q.rev > p.rev)
  );
  const rejected = latest.filter(
    p => !p.parts.some(t => t.trim()) || !/\bCAMI\b/i.test(p.parts.join(" "))
  );
  const read = latest
    .filter(p => !rejected.includes(p))
    .map(p => ({ page: p, notes: stairEvidence(p.parts) }));
  const sources = read.map(({ page: p, notes }) => ({
    sheetId: p.sheetId,
    sheet: p.sheet,
    rev: p.rev,
    page: p.page,
    hash: camiHash(JSON.stringify([p.parts, p.geometryHash || "", notes.text])),
  }));
  const missing = CAMI_SHEETS.filter(
    name => !read.some(p => p.page.sheet === name)
  );
  const issues: string[] = missing.length
    ? [
        `Missing current sheets: ${missing.join(", ")}. Coverage is incomplete; profile estimates are not a replacement for these drawings.`,
      ]
    : [];
  issues.push(
    ...rejected.map(
      p =>
        `${camiRef(p)}: unreadable or unrelated drawing text. Not counted as source coverage; attach a text-readable CAMI sheet.`
    )
  );
  const result: CamiDraft = {
    v: 1,
    sourceKey: camiSourceKey(sources),
    created: new Date().toISOString(),
    sources,
    completeSources: !missing.length,
    issues,
    assemblies: [],
    overrides: {},
  };
  for (const profile of CAMI_PROFILES) {
    const related = read.filter(p => p.page.sheet.startsWith(profile.prefix));
    const refs = related.map(p => camiRef(p.page));
    const values = related.flatMap(p =>
      p.notes.elevations.map(note => ({
        value: elevationFromNote(note),
        note,
        ref: camiRef(p.page),
      }))
    );
    const matched = profile.levels.filter(level =>
      values.some(v => v.value != null && Math.abs(v.value - level) < 1 / 192)
    );
    if (
      !related.some(p => p.page.sheet === `${profile.prefix}01`) ||
      !related.some(p => p.page.sheet === profile.elevation) ||
      matched.length < 3
    ) {
      issues.push(
        `${profile.name}: insufficient matching plan/elevation evidence. Assembly not generated; add the current plan and elevation/section sheets.`
      );
      continue;
    }
    const assembly: CamiDraft["assemblies"][number] = {
      number: profile.number,
      name: profile.name,
      hold: related.some(p => p.notes.hold || /\bHOLD\b/.test(p.notes.text)),
      flights: [],
      landings: [],
      issues: [],
    };
    const runs = related.flatMap(p =>
      p.notes.runs.map(note => ({
        note,
        value: runFromNote(note),
        ref: camiRef(p.page),
      }))
    );
    const rises = related.flatMap(p =>
      p.notes.rises.map(note => ({
        note,
        value: riseFromNote(note),
        ref: camiRef(p.page),
      }))
    );
    for (const run of runs.filter(r => !r.value))
      issues.push(
        `${profile.name}: conflicting or unreadable tread equation on ${run.ref}: ${run.note}. It was not applied.`
      );
    assembly.issues.push(
      "CAMI topology profile used. Plan registration, widths, landing footprints, framing positions and rail details remain estimates; inspect against the source views."
    );
    if (assembly.hold)
      assembly.issues.push(
        "Source sheets contain HOLD / ON HOLD notes. Railing/cable scope is not released by this preview."
      );
    if (profile.number === 3)
      assembly.issues.push(
        "Stair 3: sections distinguish walking surfaces, steel and a final stair endpoint below Level 2. The Level 2 connection and last rise remain estimated; check E3302–E3304 before use."
      );
    const allRunValues = runs.filter(r => r.value);
    for (let i = 0; i < profile.levels.length - 1; i++) {
      const bottom = profile.levels[i],
        top = profile.levels[i + 1],
        count = profile.risers[i];
      const matchingRun = allRunValues.find(r => r.value!.risers === count);
      const matchingRise = rises.find(
        r =>
          r.value?.risers === count &&
          Math.abs(r.value.rise - (top - bottom)) < 1 / 192
      );
      const run = matchingRun?.value?.run ?? ((count - 1) * 11) / 12;
      // Lower Stair 2 has three flights per story and a shorter horizontal footprint.
      const envelope = profile.number === 2 && i < 6 ? 8.25 : profile.envelope;
      const odd = i % 2 === 1;
      const f = {
        ...newFlight(),
        id: `cami-${profile.number}-flight-${i + 1}`,
        name: `${profile.name} · flight ${i + 1}`,
        sheetId: related[0].page.sheetId,
        rev: related[0].page.rev,
        page: related[0].page.page,
        x: odd ? profile.separation : 0,
        y: odd ? 0 : envelope,
        heading: odd ? 90 : -90,
        run,
        width: profile.width,
        bottom,
        top,
        risers: count,
        rails: true,
        railHeight: 3.5,
        treadThickness: 3,
        landingDepth: 0,
        landingThickness: 3,
        source: refs.slice(0, 4).join("; "),
      };
      const estimates = [
        "Flight placement and view-to-component association use the CAMI layout profile, not verified automatic registration.",
        "Clear width, tread thickness, stringer end details and rail layout are profile estimates until checked.",
      ];
      const supported: string[] = [];
      for (const [label, value] of [
        ["Bottom", bottom],
        ["Top", top],
      ] as const) {
        const found = values.find(
          v => v.value != null && Math.abs(v.value - value) < 1e-7
        );
        if (found)
          supported.push(
            `${label} ${value.toFixed(5)} ft occurs in ${found.ref}: ${found.note}. Association to this flight is estimated.`
          );
        else
          estimates.push(
            `${label} ${value.toFixed(5)} ft is from the inspected CAMI profile; no matching current note was found.`
          );
      }
      if (matchingRun)
        supported.push(
          `Run ${run.toFixed(5)} ft / ${count - 1} treads supported by ${matchingRun.ref}: ${matchingRun.note}. Flight association estimated.`
        );
      else
        estimates.push(
          `Run estimated as ${count - 1} treads × 11 inches; no matching run equation found.`
        );
      if (matchingRise)
        supported.push(
          `Rise/riser count corroborated by ${matchingRise.ref}: ${matchingRise.note}.`
        );
      else
        estimates.push(
          `Riser count ${count} and total rise ${(top - bottom).toFixed(5)} ft are not corroborated by one current total-rise note.`
        );
      assembly.flights.push({
        flight: f,
        refs,
        supported,
        estimates,
        edited: false,
      });
    }
    // One shared platform at each destination, sized to connect incoming/outgoing local lanes.
    assembly.flights.forEach(({ flight: f }, i) => {
      const next = assembly.flights[i + 1]?.flight;
      const endpoint = f.y + Math.sin((f.heading * Math.PI) / 180) * f.run!;
      const other = next?.y ?? endpoint;
      const near = f.heading < 0;
      const lo = Math.min(endpoint, other) - (near ? profile.landingDepth : 0),
        hi = Math.max(endpoint, other) + (near ? 0 : profile.landingDepth);
      assembly.landings.push({
        id: `cami-${profile.number}-landing-${i + 1}`,
        name: `${profile.name} · landing ${i + 1}`,
        x: profile.separation / 2,
        y: (lo + hi) / 2,
        z: f.top!,
        width: profile.width + profile.separation,
        depth: hi - lo,
        thickness: 3,
        refs,
        estimates: [
          "Shared landing footprint estimated to join adjacent flight endpoints; check actual extent, opening, thickness and support elevations.",
        ],
      });
    });
    result.assemblies.push(assembly);
  }
  if (!result.assemblies.length)
    throw new Error(
      "CAMI sheets were found, but no stair has enough matching plan and elevation evidence to bound an assembly."
    );
  if (previous?.sourceKey === result.sourceKey) {
    for (const a of result.assemblies)
      for (const f of a.flights) {
        const old = previous.assemblies
          .find(x => x.number === a.number)
          ?.flights.find(x => x.flight.id === f.flight.id);
        if (old?.edited) {
          f.flight = structuredClone(old.flight);
          f.edited = true;
          f.estimates.push(
            "User override retained from the same source fingerprint."
          );
        }
      }
    result.overrides = structuredClone(previous.overrides);
  } else if (previous)
    issues.push(
      "Source evidence changed. Previous overrides were not carried into this new draft; the saved assembly remains unchanged until Save."
    );
  result.issues = [...new Set(result.issues)].slice(0, 500);
  return camiDraftSchema.parse(result);
}
