/**
 * End-to-end check of the drawing register through the real tRPC router and database.
 * Run against a throwaway database: DATABASE_URL=... npx tsx scripts/drawings-e2e.ts
 * File storage is stubbed (no network): uploads return a fake /manus-storage/ path.
 */
import { eq } from "drizzle-orm";
import { drawingRevisions } from "../drizzle/schema";
import { db } from "../server/db";
import { ok, expectErr, caller } from "./drawings-e2e-lib";

export async function markupAndReadChecks({
  A,
  d,
  imp,
  pid,
  S,
  V,
}: {
  A: ReturnType<typeof caller>;
  d: Awaited<ReturnType<typeof db>>;
  imp: { id: number };
  pid: number;
  S: ReturnType<typeof caller>;
  V: ReturnType<typeof caller>;
}) {
  /* -------- markups and scales -------- */
  const m1 = await S.drawings.saveMark({
    sheetId: imp.id,
    rev: 2,
    page: 1,
    kind: "cloud",
    points: [
      [0.1, 0.1],
      [0.2, 0.2],
    ],
    color: "#E8590C",
    note: "Check embed",
  });
  const m2 = await S.drawings.saveMark({
    sheetId: imp.id,
    rev: 2,
    page: 1,
    kind: "note",
    points: [[0.5, 0.5]],
    color: "#2563EB",
    note: "Field verify",
  });
  const m3 = await A.drawings.saveMark({
    sheetId: imp.id,
    rev: 2,
    page: 1,
    kind: "length",
    points: [
      [0.1, 0.5],
      [0.4, 0.5],
    ],
    color: "#16A34A",
  });
  ok(
    "markups numbered N1, N2; lengths unnumbered",
    m1.label === "N1" && m2.label === "N2" && m3.label === null,
    [m1, m2, m3]
  );
  await expectErr(
    "markup on a revision the sheet doesn't have",
    () =>
      S.drawings.saveMark({
        sheetId: imp.id,
        rev: 9,
        kind: "note",
        points: [[0.5, 0.5]],
        color: "#E8590C",
      }),
    /no Rev 9/
  );
  await expectErr(
    "two-point markup needs two points",
    () =>
      S.drawings.saveMark({
        sheetId: imp.id,
        rev: 2,
        kind: "arrow",
        points: [[0.5, 0.5]],
        color: "#E8590C",
      }),
    /two points/
  );
  await expectErr(
    "viewer cannot add markups",
    () =>
      V.drawings.saveMark({
        sheetId: imp.id,
        rev: 2,
        kind: "note",
        points: [[0.5, 0.5]],
        color: "#E8590C",
      }),
    /document\.upload/
  );
  await expectErr(
    "superintendent cannot change an admin's markup",
    () => S.drawings.removeMark({ id: m3.id }),
    /author or an editor/
  );
  await A.drawings.saveMark({
    id: m1.id,
    sheetId: imp.id,
    rev: 2,
    page: 1,
    kind: "cloud",
    points: [
      [0.1, 0.1],
      [0.3, 0.3],
    ],
    color: "#DC2626",
    note: "Check embed — moved",
  });
  await S.drawings.removeMark({ id: m2.id });
  await S.drawings.setScale({
    sheetId: imp.id,
    rev: 2,
    page: 1,
    feetPerWidth: 288,
    label: '1/8" = 1\'-0"',
  });
  await S.drawings.setScale({
    sheetId: imp.id,
    rev: 2,
    page: 1,
    feetPerWidth: 144,
    label: '1/4" = 1\'-0"',
  });
  const mk = await V.drawings.marks({ sheetId: imp.id });
  ok(
    "editor changed a markup; author removed theirs; scale set once per page",
    mk.marks.length === 2 &&
      mk.marks.find(m => m.id === m1.id)?.color === "#DC2626" &&
      mk.scales.length === 1 &&
      mk.scales[0].feetPerWidth === 144 &&
      !mk.canMark,
    mk
  );

  /* -------- framing reads -------- */
  const data = {
    w: 2592,
    h: 1728,
    ppf: 9,
    sl: '1/8"=1\'-0"',
    lvl: "L2",
    lvlBy: "read" as const,
    tos: 120.5,
    tosBy: "hand" as const,
    grids: [
      { n: "A", a: [0, 100, 2000, 100] as [number, number, number, number] },
    ],
    pcs: [
      {
        id: "p1",
        k: "beam" as const,
        mark: "B1",
        size: "W16X26",
        a: [100, 100, 500, 100] as [number, number, number, number],
        len: 22.5,
        ends: [],
        via: "" as const,
        st: "auto" as const,
      },
    ],
    cols: [],
    left: [],
    aside: [],
  };
  await expectErr(
    "superintendent cannot save framing (editors only)",
    () =>
      S.model.saveRead({
        sheetId: imp.id,
        rev: 2,
        page: 1,
        data,
        expected: { id: null, version: 0 },
        fresh: true,
      }),
    /project\.edit/
  );
  const fr = await A.model.saveRead({
    sheetId: imp.id,
    rev: 2,
    page: 1,
    readerVersion: 7,
    data,
    expected: { id: null, version: 0 },
    fresh: true,
  });
  ok("first framing read is version 1", fr.version === 1);
  await expectErr(
    "a stale framing save is refused",
    () =>
      A.model.saveRead({
        sheetId: imp.id,
        rev: 2,
        page: 1,
        data,
        expected: { id: null, version: 0 },
      }),
    /changed|meanwhile|reload/i
  );
  await expectErr(
    "duplicate piece ids refused",
    () =>
      A.model.saveRead({
        sheetId: imp.id,
        rev: 2,
        page: 1,
        data: { ...data, pcs: [data.pcs[0], data.pcs[0]] },
        expected: { id: fr.id, version: 1 },
      }),
    /listed twice/
  );
  const fr2 = await A.model.saveRead({
    sheetId: imp.id,
    rev: 2,
    page: 1,
    data: { ...data, pcs: [{ ...data.pcs[0], st: "ok" as const }] },
    expected: { id: fr.id, version: 1 },
    summary: "accepted 1 piece",
  });
  const mj = await V.model.job({ projectId: pid });
  ok(
    "framing review saved as version 2 and readable by viewers",
    fr2.version === 2 &&
      mj.reads.length === 1 &&
      mj.reads[0].data.pcs[0].st === "ok" &&
      !mj.canEdit
  );
  await A.model.saveSettings({
    projectId: pid,
    data: { allow: 10, base: 100, jw: [{ mark: "J1", lb: 250 }] },
    expectedVersion: 0,
  });
  await expectErr(
    "stale settings save refused",
    () =>
      A.model.saveSettings({
        projectId: pid,
        data: { allow: 5, base: null, jw: [] },
        expectedVersion: 0,
      }),
    /meanwhile/
  );
  await A.drawings.removeSheet({ id: imp.id });
  const left = await V.model.job({ projectId: pid });
  const mk2 = await d
    .select()
    .from(drawingRevisions)
    .where(eq(drawingRevisions.sheetId, imp.id));
  ok(
    "deleting a sheet removes its markups' sheet rows, scales and framing reads",
    left.reads.length === 0 && mk2.length === 0
  );
}
