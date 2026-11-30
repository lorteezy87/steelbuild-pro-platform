import { describe, expect, it } from "vitest";
import { parseBlocks } from "./Markdownish";

describe("assistant reply formatting", () => {
  it("splits headings, lists, tables, code and paragraphs", () => {
    const b = parseBlocks(
      "## Status\nHarbor is 7.7% complete.\nSecond line.\n\n1. First\n2. Second\n   continued\n\n- a\n- b\n\n| Piece | State |\n| --- | --- |\n| ST3009 | Erected |\n\n```\nraw <b>text</b>\n```"
    );
    expect(b.map(x => x.type)).toEqual(["h", "p", "ol", "ul", "table", "pre"]);
    expect(b[1]).toEqual({
      type: "p",
      text: "Harbor is 7.7% complete.\nSecond line.",
    });
    expect(b[2]).toEqual({ type: "ol", items: ["First", "Second continued"] });
    expect(b[4]).toEqual({
      type: "table",
      rows: [
        ["Piece", "State"],
        ["ST3009", "Erected"],
      ],
    });
    expect(b[5]).toEqual({ type: "pre", text: "raw <b>text</b>" });
  });
});
