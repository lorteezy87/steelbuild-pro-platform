import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  readOfflineTitleBlock,
  offlineReaderStatus,
} from "../server/offlineDrawingReader";

// The fixtures are synthetic raster images: there is no embedded PDF text to use.
const root = process.argv[2];
if (!root)
  throw new Error(
    "Pass the directory containing sheet.png, title.png, rev.png, blank.png"
  );
globalThis.fetch = async () => {
  throw new Error("Network access is forbidden during offline OCR checks");
};
const crops = await Promise.all(
  ["sheet", "title", "rev"].map(async name =>
    (await readFile(`${root}/${name}.png`)).toString("base64")
  )
);
assert.equal((await offlineReaderStatus()).available, true);
const result = await readOfflineTitleBlock(crops, ["", "", ""]);
assert.deepEqual(
  {
    sheet: result.sheet,
    title: result.title,
    rev: result.rev,
    revDate: result.revDate,
    revDesc: result.revDesc,
  },
  {
    sheet: "S-201",
    title: "ROOF FRAMING PLAN",
    rev: 2,
    revDate: "2026-11-07",
    revDesc: "REVISED BEAM",
  }
);
assert.equal(result.reader, "ocr");
const blank = (await readFile(`${root}/blank.png`)).toString("base64");
const empty = await readOfflineTitleBlock([blank, blank, blank], ["", "", ""]);
assert.equal(empty.sheet, "");
assert.equal(empty.title, "");
assert.equal(empty.rev, null);
await assert.rejects(
  () => readOfflineTitleBlock(["invalid", "invalid", "invalid"], ["", "", ""]),
  /could not read/
);
console.log(
  "PASS: genuine raster OCR, all five fields, blank handling, invalid-image rejection, no fetch calls."
);
