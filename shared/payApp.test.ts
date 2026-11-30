import { describe, expect, it } from "vitest";
import {
  computePayApp,
  parsePastedSovLines,
  sortSovLines,
  thisPeriodForPercent,
  type PayAppInput,
  type SovLineInput,
} from "./payApp";

// A sample subcontract: the schedule of values and application no. 1 as submitted.
const Harbor: SovLineInput[] = [
  [1, "Mobilization", 28_820],
  [2, "Courtyard fence, gallery head, gen yard framing", 61_160],
  [3, "Stair 1 work", 42_451],
  [4, "Stair 2 work", 120_577],
  [5, "Stair 3 work", 38_334],
  [6, "Wall Rails", 28_664],
  [7, "Rail Returns, clasp, cutting", 47_480],
  [8, "Loading dock rails", 14_031],
  [9, "Prefabricated panels/courtyard steel", 72_870],
].map(([itemNo, description, scheduledValue]) => ({
  id: Number(itemNo),
  section: "base" as const,
  itemNo: Number(itemNo),
  description: String(description),
  scheduledValue: Number(scheduledValue),
}));

const app1: PayAppInput = {
  id: 101,
  number: 1,
  retainagePct: 5,
  storedRetainagePct: 0,
  entries: [
    { sovLineId: 1, thisPeriod: 6_300, stored: 0 },
    { sovLineId: 4, thisPeriod: 73_552, stored: 0 },
  ],
};
const dollars = (value: number) => Math.round(value);

describe("pay application math", () => {
  it("reproduces the submitted Harbor application no. 1 to the dollar", () => {
    const sheet = computePayApp(Harbor, [app1], 101);
    expect(sheet.summary.originalSum).toBe(454_387);
    expect(sheet.summary.changeOrders).toBe(0);
    expect(sheet.summary.sumToDate).toBe(454_387);
    expect(sheet.summary.completedAndStored).toBe(79_852);
    expect(dollars(sheet.summary.retainage)).toBe(3_993);
    expect(dollars(sheet.summary.earnedLessRetainage)).toBe(75_859);
    expect(sheet.summary.previousCertificates).toBe(0);
    expect(dollars(sheet.summary.currentPaymentDue)).toBe(75_859);
    expect(dollars(sheet.summary.balanceToFinish)).toBe(378_528);
    expect(sheet.grand.balance).toBe(374_535);
    expect(Math.round(sheet.grand.pct! * 100)).toBe(18);

    const row = (itemNo: number) =>
      sheet.rows.find(candidate => candidate.itemNo === itemNo)!;
    expect(Math.round(row(1).pct! * 100)).toBe(22);
    expect(row(1).balance).toBe(22_520);
    expect(dollars(row(1).retainage)).toBe(315);
    expect(Math.round(row(4).pct! * 100)).toBe(61);
    expect(row(4).balance).toBe(47_025);
    expect(dollars(row(4).retainage)).toBe(3_678);
    // Untouched lines carry their full value as balance to finish.
    expect(row(8).balance).toBe(14_031);
    expect(row(9).balance).toBe(72_870);
    // Every column foots: the rows add up to the totals.
    expect(sheet.rows.reduce((total, line) => total + line.balance, 0)).toBe(
      sheet.grand.balance
    );
    expect(
      sheet.rows.reduce((total, line) => total + line.scheduledValue, 0)
    ).toBe(454_387);
  });

  it("carries earlier applications into column D and line 7", () => {
    const app2: PayAppInput = {
      id: 102,
      number: 2,
      retainagePct: 5,
      storedRetainagePct: 0,
      entries: [
        { sovLineId: 4, thisPeriod: 20_000, stored: 0 },
        { sovLineId: 3, thisPeriod: 10_000, stored: 4_000 },
      ],
    };
    // Order of the list must not matter.
    const sheet = computePayApp(Harbor, [app2, app1], 102);
    const stair2 = sheet.rows.find(row => row.itemNo === 4)!;
    expect(stair2).toMatchObject({
      previous: 73_552,
      thisPeriod: 20_000,
      totalToDate: 93_552,
      balance: 27_025,
    });
    const stair1 = sheet.rows.find(row => row.itemNo === 3)!;
    expect(stair1).toMatchObject({
      previous: 0,
      thisPeriod: 10_000,
      stored: 4_000,
      totalToDate: 14_000,
      retainage: 500,
    });
    expect(sheet.summary.completedAndStored).toBe(113_852);
    expect(sheet.summary.retainageWork).toBe(5_492.6);
    expect(sheet.summary.retainageStored).toBe(0);
    expect(sheet.summary.previousCertificates).toBe(75_859.4);
    expect(sheet.summary.currentPaymentDue).toBe(32_500);
    expect(sheet.summary.earnedLessRetainage).toBe(
      sheet.summary.previousCertificates + sheet.summary.currentPaymentDue
    );
    // Application 1 is unchanged by the existence of application 2.
    expect(
      dollars(
        computePayApp(Harbor, [app2, app1], 101).summary.currentPaymentDue
      )
    ).toBe(75_859);
  });

  it("releases retainage when the rate drops on a later application", () => {
    const final: PayAppInput = {
      id: 103,
      number: 2,
      retainagePct: 0,
      storedRetainagePct: 0,
      entries: [],
    };
    const sheet = computePayApp(Harbor, [app1, final], 103);
    expect(sheet.summary.retainage).toBe(0);
    expect(sheet.summary.currentPaymentDue).toBe(3_992.6);
  });

  it("totals change orders separately and flags an overbilled line", () => {
    const lines: SovLineInput[] = [
      ...Harbor,
      {
        id: 50,
        section: "change_order",
        itemNo: 1,
        description: "CO 1 Door 372-2",
        scheduledValue: 5_000,
      },
    ];
    const app: PayAppInput = {
      id: 1,
      number: 1,
      retainagePct: 10,
      storedRetainagePct: 10,
      entries: [{ sovLineId: 50, thisPeriod: 5_500, stored: 0 }],
    };
    const sheet = computePayApp(lines, [app], 1);
    expect(sheet.summary).toMatchObject({
      originalSum: 454_387,
      changeOrders: 5_000,
      sumToDate: 459_387,
    });
    expect(sheet.changeOrder).toMatchObject({
      scheduledValue: 5_000,
      totalToDate: 5_500,
      balance: -500,
    });
    expect(sheet.rows.at(-1)).toMatchObject({
      section: "change_order",
      overbilled: true,
    });
    expect(sheet.rows.filter(row => row.overbilled)).toHaveLength(1);
  });

  it("orders base lines before change orders by item number", () => {
    const mixed = [
      { id: 3, section: "change_order" as const, itemNo: 1 },
      { id: 2, section: "base" as const, itemNo: 2 },
      { id: 1, section: "base" as const, itemNo: 1 },
    ];
    expect(sortSovLines(mixed).map(line => line.id)).toEqual([1, 2, 3]);
  });

  it("converts a percent complete into this-period dollars", () => {
    expect(thisPeriodForPercent(120_577, 0, 0, 61)).toBe(73_551.97);
    expect(thisPeriodForPercent(42_451, 10_000, 4_000, 50)).toBe(7_225.5);
    expect(thisPeriodForPercent(28_820, 28_820, 0, 100)).toBe(0);
  });
});

describe("pasting a schedule of values", () => {
  it("reads rows copied from Excel, with or without an item number column", () => {
    const pasted =
      "1\tMobilization\t $ 28,820.00 \t $ - \n2\tCourtyard fence, gallery head, gen yard framing\t$61,160.00\nStair 1 work\t42451\n";
    expect(parsePastedSovLines(pasted)).toEqual({
      lines: [
        { description: "Mobilization", scheduledValue: 28_820 },
        {
          description: "Courtyard fence, gallery head, gen yard framing",
          scheduledValue: 61_160,
        },
        { description: "Stair 1 work", scheduledValue: 42_451 },
      ],
      skipped: [],
    });
  });

  it("reads typed rows and reports the ones it cannot read", () => {
    const result = parsePastedSovLines(
      "4 Stair 2 work $ 120,577.00\nWall Rails: 28664\nBase Contract Sub Total\n\n"
    );
    expect(result.lines).toEqual([
      { description: "Stair 2 work", scheduledValue: 120_577 },
      { description: "Wall Rails", scheduledValue: 28_664 },
    ]);
    expect(result.skipped).toEqual(["Base Contract Sub Total"]);
  });
});
