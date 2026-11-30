import { describe, expect, it } from "vitest";
import { csvCell, parseMsProject, parseXml, toCsv } from "./scheduleExchange";

const task = (uid: number, name: string, level: number, extra = "") =>
  `<Task><UID>${uid}</UID><ID>${uid}</ID><Name>${name}</Name><OutlineLevel>${level}</OutlineLevel>${extra}</Task>`;
const link = (uid: number, type: number, lag = 0) =>
  `<PredecessorLink><PredecessorUID>${uid}</PredecessorUID><Type>${type}</Type><LinkLag>${lag}</LinkLag></PredecessorLink>`;
const project = (body: string) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<!-- exported -->\n<Project xmlns="http://schemas.microsoft.com/project"><Title>Harbor &amp; Stairs</Title><MinutesPerDay>480</MinutesPerDay><Tasks>${task(0, "Harbor", 0)}${body}</Tasks></Project>`;

describe("reading XML", () => {
  it("reads elements, text, entities and CDATA, and rejects broken files", () => {
    const doc = parseXml(
      `<?xml version="1.0"?><a x="1 > 0"><b>one &amp; two &#233;</b><c/><d><![CDATA[<raw>]]></d></a>`
    )!;
    expect(doc.tag).toBe("a");
    expect(doc.children.map(c => [c.tag, c.text])).toEqual([
      ["b", "one & two é"],
      ["c", ""],
      ["d", "<raw>"],
    ]);
    expect(parseXml("<a><b></a>")).toBeNull();
    expect(parseXml("not xml")).toBeNull();
    expect(parseXml("<a></a><b></b>")).toBeNull();
  });
});

describe("MS Project import", () => {
  const xml = project(
    task(
      1,
      "Stair 2",
      1,
      "<Summary>1</Summary><Duration>PT120H0M0S</Duration>"
    ) +
      task(
        2,
        "Detailing",
        2,
        "<Duration>PT120H0M0S</Duration><PercentComplete>40</PercentComplete>"
      ) +
      task(
        3,
        "Shops approved",
        2,
        `<Duration>PT0H0M0S</Duration><Milestone>1</Milestone>${link(2, 1)}`
      ) +
      task(
        4,
        "Fabrication",
        2,
        `<Duration>PT60H0M0S</Duration>${link(3, 1, 9600)}${link(2, 3, 0)}${link(1, 1)}${link(99, 1)}<ConstraintType>4</ConstraintType><ConstraintDate>2026-12-14T08:00:00</ConstraintDate>`
      ) +
      `<Task><UID>5</UID><IsNull>1</IsNull></Task>` +
      task(
        6,
        "Erection",
        1,
        `<Duration>PT80H0M0S</Duration>${link(4, 0, -4800)}<ConstraintType>1</ConstraintType>`
      )
  );
  it("brings across outline, durations, milestones, constraints, percent and links with lag", () => {
    const got = parseMsProject(xml, "harbor.xml");
    expect(got.name).toBe("Harbor & Stairs");
    expect(got.tasks).toEqual([
      {
        key: "1",
        parentKey: null,
        name: "Stair 2",
        kind: "task",
        durationDays: 15,
        constraintType: "asap",
        constraintDate: null,
        percentComplete: 0,
      },
      {
        key: "2",
        parentKey: "1",
        name: "Detailing",
        kind: "task",
        durationDays: 15,
        constraintType: "asap",
        constraintDate: null,
        percentComplete: 40,
      },
      {
        key: "3",
        parentKey: "1",
        name: "Shops approved",
        kind: "milestone",
        durationDays: 0,
        constraintType: "asap",
        constraintDate: null,
        percentComplete: 0,
      },
      {
        key: "4",
        parentKey: "1",
        name: "Fabrication",
        kind: "task",
        durationDays: 7.5,
        constraintType: "snet",
        constraintDate: "2026-12-14",
        percentComplete: 0,
      },
      {
        key: "6",
        parentKey: null,
        name: "Erection",
        kind: "task",
        durationDays: 10,
        constraintType: "asap",
        constraintDate: null,
        percentComplete: 0,
      },
    ]);
    // 9600 tenths of a minute = 960 minutes = 2 days. Type 0 = FF, 1 = FS, 3 = SS.
    expect(got.links).toEqual([
      { from: "2", to: "3", type: "FS", lagDays: 0 },
      { from: "3", to: "4", type: "FS", lagDays: 2 },
      { from: "2", to: "4", type: "SS", lagDays: 0 },
      { from: "4", to: "6", type: "FF", lagDays: -1 },
    ]);
    expect(got.notes).toEqual([
      "1 link to or from summary rows left out (the app links detail tasks only).",
      "1 link to tasks not in the file left out.",
      "1 constraint of a kind the app does not have (for example As Late As Possible) imported as As Soon As Possible.",
      "1 blank row skipped.",
      "Not imported: resources and assignments, calendars, actual dates, baselines, costs and notes. Dates are recalculated on this job's calendar from the links and durations.",
    ]);
  });
  it("uses the file's hours per day and the file name when there is no title", () => {
    const tenHour = `<Project><MinutesPerDay>600</MinutesPerDay><Tasks>${task(1, "Erect", 1, "<Duration>PT50H0M0S</Duration>")}</Tasks></Project>`;
    expect(parseMsProject(tenHour, "Madison.xml")).toMatchObject({
      name: "Madison",
      tasks: [{ durationDays: 5 }],
    });
  });
  it("never calls a summary row a milestone", () => {
    const got = parseMsProject(
      `<Project><Tasks>${task(1, "Stair 2", 1)}${task(2, "Erect", 2, "<Duration>PT8H0M0S</Duration>")}${task(3, "Turnover", 1)}</Tasks></Project>`
    );
    expect(got.tasks.map(t => [t.name, t.kind])).toEqual([
      ["Stair 2", "task"],
      ["Erect", "task"],
      ["Turnover", "milestone"],
    ]);
  });
  it("refuses what is not an MS Project XML file", () => {
    for (const bad of [
      "",
      "<html><body>hi</body></html>",
      "<Project><Tasks></Tasks></Project>",
      "ID,Name\n1,Erect",
    ])
      expect(() => parseMsProject(bad)).toThrow(/not an MS Project XML file/);
    expect(() =>
      parseMsProject(`<Project><Tasks>${task(0, "Root", 0)}</Tasks></Project>`)
    ).toThrow(/no tasks to import/);
  });
});

describe("CSV export", () => {
  it("quotes what needs quoting and never lets a cell run as a formula", () => {
    expect(
      [
        "plain",
        'say "hi"',
        "a,b",
        "line\nbreak",
        null,
        12.5,
        "-5",
        "=SUM(A1)",
        "+1 other job",
        "@x",
        "-not a number",
      ].map(csvCell)
    ).toEqual([
      "plain",
      '"say ""hi"""',
      '"a,b"',
      '"line\nbreak"',
      "",
      "12.5",
      "-5",
      "'=SUM(A1)",
      "'+1 other job",
      "'@x",
      "'-not a number",
    ]);
    expect(
      toCsv([
        ["WBS", "Task"],
        ["1.1", "Erect, plumb"],
      ])
    ).toBe('WBS,Task\r\n1.1,"Erect, plumb"\r\n');
  });
});
