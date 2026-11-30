import { describe, expect, it } from "vitest";
import {
  deliveryState,
  gateHold,
  logState,
  resolveRecord,
  sheetState,
  taskReadiness,
  type ReadinessRecord,
  type ResolvedRecord,
} from "./readiness";

const rec = (
  id: number,
  patch: Partial<ReadinessRecord> = {}
): ReadinessRecord => ({
  id,
  kind: "material",
  ref: `R${id}`,
  status: "pending",
  forecastDate: "2026-12-10",
  actualDate: null,
  linkType: "none",
  linkId: null,
  ...patch,
});
const res = (
  id: number,
  patch: Partial<ReadinessRecord> = {}
): ResolvedRecord => resolveRecord(rec(id, patch));
const task = {
  started: false,
  done: false,
  summary: false,
  driver: null as string | null,
  workDaysToStart: 30 as number | null,
};

describe("readiness records", () => {
  it("uses what was entered unless the record is linked to an app record", () => {
    expect(resolveRecord(rec(1))).toMatchObject({
      status: "pending",
      forecastDate: "2026-12-10",
      source: "entered",
      linkMissing: false,
    });
    const linked = resolveRecord(
      rec(1, { linkType: "delivery", linkId: 9, status: "open" }),
      {
        label: "Load 004",
        status: "complete",
        date: "2026-12-02",
        actual: "2026-12-02",
      }
    );
    expect(linked).toMatchObject({
      status: "complete",
      forecastDate: "2026-12-02",
      actualDate: "2026-12-02",
      source: "linked",
      linkLabel: "Load 004",
    });
    // The app record has no date: the entered forecast still places the gate.
    expect(
      resolveRecord(rec(1, { linkType: "sheet", linkId: 3 }), {
        label: "K3203",
        status: "pending",
        date: null,
        actual: null,
      }).forecastDate
    ).toBe("2026-12-10");
    // A link to something deleted falls back to what was entered and is flagged.
    expect(
      resolveRecord(rec(1, { linkType: "log", linkId: 3 }), { missing: true })
    ).toMatchObject({
      status: "pending",
      source: "entered",
      linkMissing: true,
    });
  });
  it("reads deliveries, log items and drawing sheets as gate states", () => {
    const load = {
      loadNumber: "004",
      description: "Stair 2 stringers",
      status: "scheduled",
      needDate: "2026-12-01",
      promisedDate: "2026-12-04",
      shippedDate: null,
      receivedDate: null,
    };
    expect(deliveryState(load)).toEqual({
      label: "Load 004 · Stair 2 stringers",
      status: "pending",
      date: "2026-12-04",
      actual: null,
    });
    expect(deliveryState({ ...load, promisedDate: null }).date).toBe(
      "2026-12-01"
    );
    expect(
      deliveryState({ ...load, status: "received", receivedDate: "2026-12-03" })
    ).toMatchObject({ status: "complete", actual: "2026-12-03" });
    expect(
      deliveryState({
        ...load,
        status: "received_short",
        receivedDate: "2026-12-03",
      })
    ).toMatchObject({
      status: "pending",
      label: "Load 004 · Stair 2 stringers (received short)",
    });
    expect(
      logState({
        appName: "Submittal",
        number: 12,
        title: "Stair 2 shops",
        dueDate: "2026-12-08",
        closedAt: null,
      })
    ).toEqual({
      label: "Submittal #12 · Stair 2 shops",
      status: "pending",
      date: "2026-12-08",
      actual: null,
    });
    expect(
      logState({
        appName: "RFI",
        number: 3,
        title: "Embeds",
        dueDate: "2026-12-08",
        closedAt: "2026-12-05T18:00:00Z",
      })
    ).toMatchObject({ status: "complete", actual: "2026-12-05" });
    expect(
      sheetState({
        sheetNumber: "K3203",
        title: "Stair 2 plan",
        status: "REL",
        sentDate: null,
        returnedDate: "2026-11-30",
      })
    ).toMatchObject({ status: "complete", actual: "2026-11-30" });
    expect(
      sheetState({
        sheetNumber: "K3203",
        title: null,
        status: "REV",
        sentDate: null,
        returnedDate: null,
      })
    ).toEqual({ label: "K3203", status: "pending", date: null, actual: null });
    expect(
      sheetState({
        sheetNumber: "K3203",
        title: null,
        status: "DET",
        sentDate: null,
        returnedDate: null,
      }).status
    ).toBe("open");
  });
});

describe("gates on a task", () => {
  it("holds the start until the latest open forecast; completed gates hold nothing", () => {
    const hold = gateHold([
      res(1, { forecastDate: "2026-12-10" }),
      res(2, { forecastDate: "2026-12-15", kind: "drawing" }),
      res(3, { status: "complete", forecastDate: "2027-01-01" }),
      res(4, { forecastDate: null, kind: "site" }),
    ]);
    expect(hold).toMatchObject({ holdUntil: "2026-12-15", holdRef: 2 });
    expect(hold.open.map(g => g.id)).toEqual([1, 2, 4]);
    expect(hold.unknown.map(g => g.id)).toEqual([4]);
    expect(gateHold([res(3, { status: "complete" })])).toMatchObject({
      holdUntil: null,
      holdRef: null,
      open: [],
    });
  });
  it("rates each kind and decides waiting and blocked", () => {
    const gates = [
      res(1),
      res(2, { kind: "drawing", status: "complete" }),
      res(4, { kind: "site", forecastDate: null, status: "open" }),
    ];
    const far = taskReadiness(gates, task);
    expect(far.byKind).toEqual({
      drawing: "ok",
      material: "pending",
      fab: "na",
      site: "risk",
    });
    expect(far).toMatchObject({
      waiting: true,
      blocked: false,
      heldBy: null,
      open: 2,
      unknown: 1,
    });
    // The material gate is what sets the start: late, and blocked however far out it is.
    expect(taskReadiness(gates, { ...task, driver: "gate:1" })).toMatchObject({
      blocked: true,
      heldBy: 1,
      byKind: { material: "late" },
    });
    // Starts within ten work days with a gate still open: blocked even though logic, not the gate, sets the date.
    expect(
      taskReadiness(gates, {
        ...task,
        driver: "pred:7:FS:0",
        workDaysToStart: 10,
      }).blocked
    ).toBe(true);
    expect(taskReadiness(gates, { ...task, workDaysToStart: 11 }).blocked).toBe(
      false
    );
    // Started, finished and summary rows are never waiting.
    for (const patch of [{ started: true }, { done: true }, { summary: true }])
      expect(
        taskReadiness(gates, { ...task, ...patch, driver: "gate:1" })
      ).toMatchObject({ waiting: false, blocked: false, heldBy: null });
    expect(taskReadiness([], task)).toMatchObject({
      waiting: false,
      blocked: false,
      byKind: { drawing: "na", material: "na", fab: "na", site: "na" },
    });
  });
});
