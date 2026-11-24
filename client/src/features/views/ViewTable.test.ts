import { createElement as h, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ViewCells, ViewGroupHeader, groupedOrder } from "./ViewTable";
import { builtInView } from "@shared/views";
import type { SavedViewsController } from "./useSavedViews";

const cell = (text: string) => h("td", { key: text }, text);
function cells(ids: string[], columns: string[], children: unknown[]) {
  return renderToStaticMarkup(
    h(
      "table",
      null,
      h(
        "tbody",
        null,
        h(
          "tr",
          null,
          h(ViewCells, { ids, columns, children: children as never })
        )
      )
    )
  );
}
describe("saved view cell projection", () => {
  it("renders only selected columns in the stored order", () => {
    const html = cells(
      ["a", "b", "c"],
      ["c", "a"],
      [cell("A"), cell("B"), cell("C")]
    );
    expect(html).toContain("<td>C</td><td>A</td>");
    expect(html).not.toContain("<td>B</td>");
  });
  it("does not misalign conditional job/selection cells", () => {
    const html = cells(
      ["number", "title"],
      ["title", "number", "gone"],
      [cell("N"), false, cell("T")]
    );
    expect(html).toContain("<td>T</td><td>N</td>");
  });
  it("flattens date arrays and preserves an optional custom-field block", () => {
    const html = cells(
      ["job", "day1", "day2", "customFields"],
      ["day2", "customFields", "job"],
      [
        cell("J"),
        [cell("D1"), cell("D2")],
        h(Fragment, { key: "custom" }, cell("X"), cell("Y")),
      ]
    );
    expect(html).toContain("<td>D2</td><td>X</td><td>Y</td><td>J</td>");
    expect(html).not.toContain("D1");
  });
  it("respects catalog sortable flags for Timesheet headers", () => {
    const view = {
      listKey: "timesheet",
      config: builtInView("timesheet"),
      setSort: () => undefined,
    } as unknown as SavedViewsController;
    const html = renderToStaticMarkup(
      h(
        "table",
        null,
        h(
          "thead",
          null,
          h(
            "tr",
            null,
            h(ViewCells, {
              ids: ["job", "mon"],
              columns: ["job", "mon"],
              view,
              sortable: true,
              children: [
                h("th", { key: "job" }, "Job"),
                h("th", { key: "mon" }, "Mon"),
              ],
            })
          )
        )
      )
    );
    expect(html).toContain("<button");
    expect(html).toContain("<th>Mon</th>");
  });
});
describe("saved view group presentation", () => {
  const rows = [{ state: "Open" }, { state: "Closed" }, { state: "Open" }];
  const get = (r: (typeof rows)[number]) => r.state;
  it("makes groups contiguous without mutating the source", () => {
    expect(
      groupedOrder(rows, { groupBy: "state" }, get).map(r => r.state)
    ).toEqual(["Open", "Open", "Closed"]);
    expect(rows.map(r => r.state)).toEqual(["Open", "Closed", "Open"]);
  });
  it("shows the count once at the start of a group", () => {
    const ordered = groupedOrder(rows, { groupBy: "state" }, get);
    const render = (index: number) =>
      renderToStaticMarkup(
        h(
          "table",
          null,
          h(
            "tbody",
            null,
            h(ViewGroupHeader, {
              rows: ordered,
              index,
              groupBy: "state",
              get,
              colSpan: 4,
            })
          )
        )
      );
    expect(render(0)).toContain('colSpan="4"');
    expect(render(0)).toContain("Open");
    expect(render(0)).toContain(">2</span>");
    expect(render(1)).not.toContain("<tr");
  });
});
