import { spawn } from "node:child_process";
import path from "node:path";
import { parseTbText, tbRevDate } from "../shared/titleBlock";

type OcrResult = { text: string; confidence: number };
export const offlineReaderEnabled = () =>
  process.env.LOCAL_MODE === "true" || process.env.DRAWING_READER === "offline";

function command(check: boolean) {
  const script = path.resolve("scripts/offline-ocr.py");
  const extra = check ? ["--check"] : [];
  if (process.platform === "win32") {
    if (!/^[A-Za-z]:\\/.test(script))
      throw new Error("Offline OCR requires a local drive path");
    const linuxPath = `/mnt/${script[0].toLowerCase()}/${script.slice(3).replaceAll("\\", "/")}`;
    return {
      file: "wsl.exe",
      args: ["-d", "Ubuntu", "--", "python3", linuxPath, ...extra],
    };
  }
  return { file: "python3", args: [script, ...extra] };
}

function runOcr(crops?: string[]): Promise<any> {
  const { file, args } = command(!crops);
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, {
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let output = "";
    let settled = false;
    const finish = (error?: Error, result?: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve(result);
    };
    const timer = setTimeout(
      () => {
        child.kill();
        finish(
          new Error("Offline reading timed out. Try smaller title-block boxes.")
        );
      },
      crops ? 90_000 : 15_000
    );
    child.stdout.on("data", data => {
      output += data.toString();
      if (output.length > 100_000) {
        child.kill();
        finish(new Error("OCR output exceeded its limit"));
      }
    });
    child.stderr.on("data", () => {});
    child.on("error", () =>
      finish(new Error("Offline OCR is not installed. Run npm run setup:ocr."))
    );
    child.stdin.on("error", () => {});
    child.on("close", code => {
      if (code !== 0)
        return finish(
          new Error(
            "Offline OCR could not read the crop. Check the image, or run npm run setup:ocr."
          )
        );
      try {
        finish(undefined, JSON.parse(output));
      } catch {
        finish(new Error("Offline OCR returned an invalid response"));
      }
    });
    child.stdin.end(crops ? JSON.stringify({ crops }) : undefined);
  });
}

let status:
  | { until: number; promise: Promise<{ available: boolean; message: string }> }
  | undefined;
export function offlineReaderStatus() {
  if (!status || status.until < Date.now())
    status = {
      until: Date.now() + 30_000,
      promise: runOcr().then(
        () => ({ available: true, message: "" }),
        () => ({
          available: false,
          message:
            "Offline OCR is not installed. Run npm run setup:ocr, then reopen this dialog.",
        })
      ),
    };
  return status.promise;
}

export function parseOfflineResults(ocr: OcrResult[], pdfTexts: string[]) {
  if (ocr.length !== 3 || pdfTexts.length !== 3)
    throw new Error("Three title-block fields required");
  // Original PDF text takes precedence; OCR fills boxes with no embedded text.
  const texts = pdfTexts.map((text, i) => text.trim() || ocr[i].text);
  const parsed = parseTbText(texts);
  const revDate = tbRevDate(texts[2], parsed.letter || parsed.rev);
  const validDate =
    /^\d{4}-\d{2}-\d{2}$/.test(revDate) &&
    !Number.isNaN(Date.parse(revDate)) &&
    new Date(revDate).toISOString().slice(0, 10) === revDate;
  const revisionLine = texts[2]
    .split("\n")
    .find(line =>
      new RegExp(`^\\s*${parsed.letter || parsed.rev}\\s+`).test(line)
    );
  const revDesc = parsed.rev
    ? revisionLine
        ?.replace(
          /^\s*(?:\d{1,2}|[A-Z])\s+\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4}\s*/,
          ""
        )
        .trim() || ""
    : "";
  const scores = texts.map((text, i) =>
    pdfTexts[i].trim() ? 1 : text.trim() ? ocr[i].confidence : 0
  );
  return {
    sheet: parsed.sheet.slice(0, 64),
    title: parsed.title.slice(0, 255),
    rev: parsed.rev === "" ? null : Number(parsed.rev),
    revDate: validDate ? revDate : "",
    revDesc: revDesc.slice(0, 600),
    confidence: Math.min(...scores),
    reader: "ocr" as const,
    letter: parsed.letter,
  };
}

let busy = false;
export async function readOfflineTitleBlock(crops: string[], texts: string[]) {
  if (busy)
    throw new Error(
      "Offline reader is busy. Please retry when the current page finishes."
    );
  busy = true;
  try {
    const result = await runOcr(crops);
    if (!Array.isArray(result.results) || result.results.length !== 3)
      throw new Error("Invalid OCR fields");
    return parseOfflineResults(result.results, texts);
  } finally {
    busy = false;
  }
}
