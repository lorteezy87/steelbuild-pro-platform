import { describe, expect, it } from "vitest";
import {
  groupTotals,
  reportChecks,
  reportNumber,
  reportOpen,
  reportState,
  reportTotals,
  sumMoney,
  unitAmount,
  type ReportHead,
  type ReportLine,
} from "./expenseReports";

const line = (over: Partial<ReportLine> = {}): ReportLine => ({
  id: 1,
  projectId: 1,
  expenseDate: "2026-12-10",
  amount: 40,
  state: "saved",
  vendor: "Shell",
  description: "Fuel for the lift",
  expenseCodeId: 3,
  codeName: "Fuel",
  unit: null,
  quantity: null,
  unitRate: null,
  paidWith: "personal",
  receiptUrl: null,
  noReceiptReason: null,
  ...over,
});
const head: ReportHead = {
  purpose: "CAMI site week",
  periodStart: "2026-12-07",
  periodEnd: "2026-12-13",
  advance: 0,
  submittedAt: null,
  paidOn: null,
};
const sent = { submittedAt: "2026-12-14T00:00:00Z", paidOn: null };
const states = (...s: string[]) => s.map(state => ({ state }));

describe("report state", () => {
  it("follows its expenses", () => {
    expect(reportState(head, [])).toBe("draft");
    expect(reportState(head, states("saved", "approved"))).toBe("draft");
    // Approved one at a time, then gathered: not sent in yet.
    expect(reportState(head, states("approved"))).toBe("draft");
    expect(reportState(sent, states("submitted", "approved"))).toBe(
      "submitted"
    );
    expect(reportState(sent, states("rejected", "approved"))).toBe("returned");
    // Corrected but not sent again yet.
    expect(reportState(sent, states("saved", "approved"))).toBe("returned");
    expect(reportState(sent, states("approved", "invoiced"))).toBe("approved");
    expect(
      reportState({ ...sent, paidOn: "2026-12-18" }, states("approved"))
    ).toBe("paid");
  });
  it("is locked while under review and once paid, and open when returned", () => {
    expect(reportOpen(head, states("saved"))).toBe(true);
    expect(reportOpen(sent, states("submitted"))).toBe(false);
    expect(reportOpen(sent, states("approved"))).toBe(false);
    expect(reportOpen(sent, states("rejected", "approved"))).toBe(true);
    expect(reportOpen(sent, [])).toBe(true);
    expect(
      reportOpen({ ...head, paidOn: "2026-12-18" }, states("approved"))
    ).toBe(false);
  });
});

describe("money", () => {
  it("adds in cents", () => {
    expect(sumMoney([0.1, 0.2, 0.7])).toBe(1);
    expect(sumMoney(Array(1000).fill(0.01))).toBe(10);
    expect(unitAmount(148, 0.76)).toBe(112.48);
    expect(unitAmount(1, 1.005)).toBe(1.01);
  });
  it("pays back personal spending less the advance", () => {
    const lines = [
      line({ amount: 112.48 }),
      line({ amount: 412.36, paidWith: "company" }),
      line({ amount: 75 }),
    ];
    expect(reportTotals(lines, 100)).toEqual({
      total: 599.84,
      company: 412.36,
      personal: 187.48,
      advance: 100,
      due: 87.48,
    });
    expect(reportTotals(lines, 200).due).toBe(-12.52);
  });
  it("groups, largest first", () => {
    expect(
      groupTotals(
        [
          { amount: 5, c: "Fuel" },
          { amount: 20, c: "Freight" },
          { amount: 6, c: "Fuel" },
        ],
        l => l.c
      )
    ).toEqual([
      { name: "Freight", count: 1, amount: 20 },
      { name: "Fuel", count: 2, amount: 11 },
    ]);
  });
  it("numbers reports", () => expect(reportNumber(7)).toBe("ER-0007"));
});

describe("checks", () => {
  const kinds = (lines: ReportLine[], others: ReportLine[] = [], h = head) =>
    reportChecks(h, lines, "2026-12-14", others).map(c => c.kind);
  it("passes a clean line", () => expect(kinds([line()])).toEqual([]));
  it("asks for a receipt from $75, and for lodging at any amount", () => {
    expect(kinds([line({ amount: 74.99 })])).toEqual([]);
    expect(kinds([line({ amount: 75 })])).toEqual(["receipt"]);
    expect(kinds([line({ amount: 75, receiptUrl: "/r.jpg" })])).toEqual([]);
    expect(kinds([line({ codeName: "Lodging" })])).toEqual(["receipt"]);
    expect(kinds([line({ amount: 300, unit: "day" })])).toEqual([]);
    expect(
      reportChecks(
        head,
        [line({ amount: 90, noReceiptReason: "Pump printer out" })],
        "2026-12-14"
      )[0].text
    ).toBe("No receipt: Pump printer out");
  });
  it("catches an expense claimed twice, on this report or off it", () => {
    expect(kinds([line(), line({ id: 2, vendor: " SHELL " })])).toEqual([
      "duplicate",
    ]);
    expect(kinds([line()], [line({ id: 9 })])).toEqual(["duplicate"]);
    expect(kinds([line({ vendor: null })], [line({ vendor: null })])).toEqual(
      []
    );
  });
  it("flags dates, codes and purpose", () => {
    expect(kinds([line({ expenseDate: "2026-12-20" })])).toEqual([
      "future",
      "period",
    ]);
    expect(kinds([line({ expenseDate: "2026-10-14" })])).toEqual([
      "late",
      "period",
    ]);
    expect(kinds([line({ expenseCodeId: null })])).toEqual(["uncoded"]);
    expect(
      kinds([line({ description: " " })], [], { ...head, purpose: null })
    ).toEqual(["purpose"]);
  });
});
