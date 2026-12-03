import { describe, expect, it } from "vitest";
import { importDay, parseCsv, readLog } from "./procoreImport";

describe("reading a Procore log export", () => {
  it("splits CSV with quoted commas, doubled quotes and line breaks", () => {
    expect(
      parseCsv(
        '﻿Number,Subject\r\n12,"Embed plate, grid C"\n13,"He said ""hold""\nuntil Friday"\n\n'
      )
    ).toEqual([
      ["Number", "Subject"],
      ["12", "Embed plate, grid C"],
      ["13", 'He said "hold"\nuntil Friday'],
    ]);
  });

  it("reads dates the ways Procore prints them", () => {
    expect(importDay("12/10/2026")).toBe("2026-12-10");
    expect(importDay("2026-12-10T08:00:00Z")).toBe("2026-12-10");
    expect(importDay("Dec 10, 2026 at 5:00 pm")).toBe("2026-12-10");
    expect(importDay("10 December 2026")).toBe("2026-12-10");
    expect(importDay("1/5/26")).toBe("2026-01-05");
    expect(importDay("TBD")).toBeNull();
    expect(importDay("13/40/2026")).toBeNull();
  });

  it("finds the headings under title lines and maps an RFI log", () => {
    const preview = readLog("rfi", [
      ["RFI Log - CAMI"],
      ["Filtered by: Open"],
      [
        "Number",
        "Subject",
        "Status",
        "Ball In Court",
        "Due Date",
        "Cost Impact",
        "Private",
      ],
      [
        "12",
        "Embed elevation at grid C",
        "Open",
        "Jane Architect",
        "12/10/2026",
        "TBD",
        "No",
      ],
      ["13", "Stair stringer  bearing", "Closed", "", "soon", "", "No"],
      ["", "", "", "", "", "", ""],
    ]);
    expect(preview.problem).toBeNull();
    expect(preview.columns).toMatchObject({
      number: "Number",
      title: "Subject",
      ballInCourt: "Ball In Court",
      revision: null,
    });
    expect(preview.records).toEqual([
      {
        number: "12",
        title: "Embed elevation at grid C",
        status: "Open",
        dueDate: "2026-12-10",
        ballInCourt: "Jane Architect",
        revision: null,
        private: false,
      },
      {
        number: "13",
        title: "Stair stringer bearing",
        status: "Closed",
        dueDate: null,
        ballInCourt: null,
        revision: null,
        private: false,
      },
    ]);
    expect(preview.skipped).toBe(1);
    expect(preview.unreadDates).toBe(1);
  });

  it("maps a submittal log with # and Rev. headings and prefers the final due date", () => {
    const preview = readLog("submittal", [
      [
        "Spec Section",
        "#",
        "Rev.",
        "Title",
        "Status",
        "Ball In Court",
        "Due Date",
        "Final Due Date",
        "Private",
      ],
      [
        "05 12 00",
        "3",
        "1",
        "Anchor rod shop drawings",
        "Open",
        "EOR",
        "11/01/2026",
        "11/20/2026",
        "No",
      ],
    ]);
    expect(preview.records[0]).toMatchObject({
      number: "3",
      revision: "1",
      title: "Anchor rod shop drawings",
      dueDate: "2026-11-20",
    });
  });

  it("refuses a file that is not a log", () => {
    expect(
      readLog("rfi", [
        ["Name", "Hours"],
        ["Elliot", "40"],
      ]).problem
    ).toMatch(/does not look like an RFI log/);
  });

  it("copies only rows marked Private: No, and nothing from a log without the column", () => {
    const preview = readLog("rfi", [
      ["#", "Subject", "Status", "Private"],
      ["101", "Embed plate at grid C/4", "Open", "No"],
      ["102", "Owner budget question", "Open", "Yes"],
      // Blank or unrecognized: not plainly shared, so left out.
      ["103", "Stair stringer clearance", "Closed", ""],
      ["104", "Legal hold on change order", "Open", "TRUE"],
      ["105", "Column base plate", "Open", "maybe"],
      ["106", "Moment connection at L3", "Open", "false"],
    ]);
    expect(preview.records.map(r => r.number)).toEqual(["101", "106"]);
    expect(preview.privateRows).toBe(4);
    expect(
      readLog("submittal", [
        ["#", "Title", "Private"],
        ["05 12 00-1", "Shop drawings", "Yes"],
      ]).problem
    ).toMatch(/none are copied/);
    const noColumn = readLog("rfi", [
      ["#", "Subject", "Status"],
      ["101", "Embed plate at grid C/4", "Open"],
    ]);
    expect(noColumn.records).toEqual([]);
    expect(noColumn.problem).toMatch(/no Private column/);
  });
});
