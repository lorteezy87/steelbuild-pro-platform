import { describe, expect, it } from "vitest";
import { resolveRecord } from "./readiness";
import {
  explainTask,
  scheduleImpact,
  type WhyContext,
  type WhyTask,
} from "./scheduleWhy";

const task = (
  id: number,
  name: string,
  patch: Partial<WhyTask> = {}
): WhyTask => ({
  id,
  name,
  wbs: String(id),
  isSummary: false,
  kind: "task",
  startDate: "2026-12-07",
  finishDate: "2026-12-11",
  durationDays: 5,
  percentComplete: 0,
  actualStart: null,
  driver: "start",
  constraintType: "asap",
  constraintDate: null,
  totalFloat: 0,
  isCritical: false,
  ...patch,
});
// Work days are counted as calendar days here: the wording is what is under test.
const days = (a: string, b: string) =>
  Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
const fmt = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`;
const ctx = (
  tasks: WhyTask[],
  extra: Partial<WhyContext> = {}
): WhyContext => ({
  tasks: new Map(tasks.map(t => [t.id, t])),
  records: new Map(),
  baseline: new Map(),
  workDays: days,
  fmt,
  ...extra,
});
const material = resolveRecord({
  id: 44,
  kind: "material",
  ref: "Load 004",
  status: "pending",
  forecastDate: "2026-12-18",
  actualDate: null,
  linkType: "none",
  linkId: null,
});

describe("why a task is where it is", () => {
  it("walks predecessors back to a readiness gate", () => {
    const tasks = [
      task(1, "Fabricate", { driver: "gate:44", finishDate: "2026-12-23" }),
      task(2, "Erect Stair 2", {
        driver: "pred:1:FS:0",
        startDate: "2026-12-24",
        finishDate: "2026-12-30",
        isCritical: true,
      }),
      task(3, "Detail Stair 2", { driver: "pred:2:SS:2", totalFloat: 3 }),
    ];
    const why = explainTask(
      3,
      ctx(tasks, {
        records: new Map([[44, material]]),
        baseline: new Map([
          [3, { startDate: "2026-12-10", finishDate: "2026-12-06" }],
        ]),
      })
    );
    expect(why.steps.map(s => s.text)).toEqual([
      "follows Erect Stair 2 (SS+2d), which finishes 12/30",
      "Erect Stair 2 follows Fabricate, which finishes 12/23",
      "Fabricate waiting on material: Load 004 (On order, forecast 12/18)",
    ]);
    expect(why.steps.at(-1)).toMatchObject({ recordId: 44, root: true });
    expect(why.short).toBe(
      "Finish +5d vs baseline, 3d float. Follows Erect Stair 2 (SS+2d), which finishes 12/30 → Erect Stair 2 follows Fabricate, which finishes 12/23 → Fabricate waiting on material: Load 004 (On order, forecast 12/18)."
    );
    expect(why).toMatchObject({ slip: 5, level: "late" });
  });
  it("names each kind of root cause", () => {
    const short = (patch: Partial<WhyTask>, extra: Partial<WhyContext> = {}) =>
      explainTask(
        1,
        ctx(
          [
            task(1, "Erect", patch),
            task(2, "Mobilize", {
              percentComplete: 100,
              finishDate: "2026-12-04",
            }),
            task(3, "Shops", {
              actualStart: "2026-12-01",
              percentComplete: 40,
              finishDate: "2026-12-09",
            }),
          ],
          extra
        )
      ).short;
    expect(short({ driver: "start" })).toBe(
      "Nothing holds it: it starts at the job start."
    );
    expect(
      short({ driver: "snet", constraintDate: "2026-12-14", isCritical: true })
    ).toBe("Critical. Held by Start-No-Earlier-Than 12/14.");
    expect(short({ driver: "mso", constraintDate: "2026-12-14" })).toContain(
      "Held by Must-Start-On 12/14"
    );
    expect(short({ driver: "manual" })).toContain(
      "Has typed-in dates (manual scheduling)"
    );
    expect(
      short({
        driver: "actual",
        actualStart: "2026-12-08",
        percentComplete: 20,
      })
    ).toContain("Started 12/8; the rest runs from there");
    expect(short({ driver: "pred:2:FS:0" })).toBe(
      "Follows Mobilize, which finished 12/4."
    );
    expect(short({ driver: "pred:3:FS:1" })).toBe(
      "Follows Shops (FS+1d), which is in progress and finishes 12/9 → Shops has nothing holding it: it starts at the job start."
    );
    expect(
      short(
        { driver: "gate:44" },
        {
          records: new Map([
            [44, { ...material, forecastDate: null, status: "open" }],
          ]),
        }
      )
    ).toBe("Waiting on material: Load 004 (Not ordered, no forecast date).");
    expect(short({ driver: "gate:99" })).toContain(
      "readiness record that has since been removed"
    );
  });
  it("handles done, summary, uncalculated and looping data without guessing", () => {
    expect(
      explainTask(1, ctx([task(1, "Erect", { percentComplete: 100 })])).short
    ).toBe("Complete, finished 12/11.");
    expect(
      explainTask(1, ctx([task(1, "Phase", { isSummary: true })]))
    ).toMatchObject({ short: "", steps: [] });
    expect(
      explainTask(1, ctx([task(1, "Erect", { driver: null })])).short
    ).toBe("Not calculated yet for this task. Press Reforecast.");
    expect(explainTask(9, ctx([])).short).toBe("");
    // A loop in stale driver data ends the walk instead of spinning.
    const loop = explainTask(
      1,
      ctx([
        task(1, "A", { driver: "pred:2:FS:0" }),
        task(2, "B", { driver: "pred:1:FS:0" }),
      ])
    );
    expect(loop.steps).toHaveLength(1);
    // Early versus baseline is reported as a negative number, not as late.
    expect(
      explainTask(
        1,
        ctx([task(1, "Erect")], {
          baseline: new Map([
            [1, { startDate: null, finishDate: "2026-12-14" }],
          ]),
        })
      )
    ).toMatchObject({ slip: -3, level: "info" });
  });
});

describe("what an edit moved", () => {
  const a = [
    task(1, "Fabricate"),
    task(2, "Erect", { finishDate: "2026-12-18" }),
    task(3, "Detail", { finishDate: "2026-12-22" }),
    task(9, "Phase", { isSummary: true, finishDate: "2026-12-22" }),
  ];
  it("lists moved tasks, biggest first, and the job finish", () => {
    const b = [
      task(1, "Fabricate"),
      task(2, "Erect", { finishDate: "2026-12-21" }),
      task(3, "Detail", { finishDate: "2026-12-28" }),
      task(9, "Phase", { isSummary: true, finishDate: "2026-12-28" }),
      task(4, "New task", { finishDate: "2026-12-08" }),
    ];
    const impact = scheduleImpact(a, b, days, fmt)!;
    expect(impact.moved.map(m => [m.name, m.days])).toEqual([
      ["Detail", 6],
      ["Erect", 3],
    ]);
    expect(impact.finish).toEqual({
      from: "2026-12-22",
      to: "2026-12-28",
      days: 6,
    });
    expect(impact.text).toBe(
      "2 tasks moved: Detail +6d, Erect +3d. Job finish +6d (12/22 → 12/28)."
    );
  });
  it("says when the job finish held, pulls in, or nothing moved", () => {
    expect(
      scheduleImpact(
        a,
        a.map(t => (t.id === 2 ? { ...t, finishDate: "2026-12-16" } : t)),
        days,
        fmt
      )!.text
    ).toBe("1 task moved: Erect -2d. Job finish unchanged.");
    expect(
      scheduleImpact(
        a,
        a.map(t => (t.id === 3 ? { ...t, finishDate: "2026-12-19" } : t)),
        days,
        fmt
      )!.text
    ).toBe("1 task moved: Detail -3d. Job finish -3d (12/22 → 12/19).");
    expect(scheduleImpact(a, a, days, fmt)).toBeNull();
    expect(
      scheduleImpact(
        a,
        [...a, task(4, "Added", { finishDate: "2026-12-10" })],
        days,
        fmt
      )
    ).toBeNull(); // adding a task that moves nothing is not an impact
    const many = scheduleImpact(
      a,
      a.map(t => ({ ...t, finishDate: "2026-12-30" })),
      days,
      fmt
    )!;
    expect(many.text).toContain("3 tasks moved");
    expect(
      scheduleImpact(
        [task(1, "A"), task(2, "B"), task(3, "C"), task(4, "D")],
        [1, 2, 3, 4].map(i =>
          task(i, "ABCD"[i - 1], { finishDate: "2026-12-14" })
        ),
        days,
        fmt
      )!.text
    ).toMatch(
      /^4 tasks moved: A \+3d, B \+3d, C \+3d, and 1 more\. Job finish \+3d/
    );
  });
});
