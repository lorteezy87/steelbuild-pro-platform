import { Button } from "@/components/ui/button";
import { errMsg } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import {
  parseCsv,
  readLog,
  type ImportField,
  type ImportKind,
  type ImportPreview,
} from "@shared/procoreImport";
import { Upload } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";

const MAX_BYTES = 10 * 1024 * 1024;
const FIELD_LABEL: Record<ImportField, string> = {
  number: "Number",
  title: "Title",
  status: "Status",
  dueDate: "Due date",
  ballInCourt: "Ball in court",
  revision: "Revision",
};

/** The file's rows as text. Excel is read in the browser; the file itself is never uploaded. */
async function tableOf(file: File): Promise<string[][]> {
  if (/\.csv$/i.test(file.name) || file.type === "text/csv")
    return parseCsv(await file.text());
  const { default: ExcelJS } = await import("exceljs");
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await file.arrayBuffer());
  const sheet = workbook.worksheets[0];
  if (!sheet) return [];
  const rows: string[][] = [];
  sheet.eachRow({ includeEmpty: false }, row => {
    const cells: string[] = [];
    for (let c = 1; c <= sheet.columnCount; c++) {
      const v = row.getCell(c).value;
      cells.push(
        v == null
          ? ""
          : v instanceof Date
            ? v.toISOString().slice(0, 10)
            : typeof v === "object"
              ? String(
                  ("result" in v && v.result) ||
                    ("text" in v && v.text) ||
                    ("richText" in v && v.richText.map(t => t.text).join("")) ||
                    ""
                )
              : String(v)
      );
    }
    rows.push(cells);
  });
  return rows;
}

/**
 * Bring in an RFI or submittal log exported from Procore. The person sees which columns were recognized and how
 * many rows will come in before anything is saved.
 */
export function ImportLog({
  projectId,
  kind,
  label,
}: {
  projectId: number;
  kind: ImportKind;
  label: string;
}) {
  const utils = trpc.useUtils();
  const input = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<
    (ImportPreview & { fileName: string }) | null
  >(null);
  const save = trpc.procore.importLog.useMutation({
    onSuccess: async r => {
      await utils.procore.job.invalidate({ projectId });
      setPreview(null);
      toast.success(`${r.imported} ${label.toLowerCase()} imported.`);
    },
    onError: e => toast.error(errMsg(e)),
  });
  const choose = async (file: File | undefined) => {
    if (!file) return;
    try {
      if (file.size > MAX_BYTES) throw new Error("That file is over 10 MB.");
      if (!/\.(csv|xlsx)$/i.test(file.name))
        throw new Error(
          "Choose the CSV or Excel (.xlsx) export. A PDF cannot be read."
        );
      setPreview({
        ...readLog(kind, await tableOf(file)),
        fileName: file.name,
      });
    } catch (error) {
      toast.error(errMsg(error));
    } finally {
      if (input.current) input.current.value = "";
    }
  };
  const missing = preview
    ? (Object.keys(FIELD_LABEL) as ImportField[]).filter(
        f => !preview.columns[f] && (kind === "submittal" || f !== "revision")
      )
    : [];
  return (
    <div className="space-y-3">
      <input
        ref={input}
        type="file"
        accept=".csv,.xlsx"
        className="hidden"
        onChange={e => void choose(e.target.files?.[0])}
      />
      <Button variant="outline" onClick={() => input.current?.click()}>
        <Upload className="size-4" />
        Import {label.toLowerCase()} log
      </Button>
      {preview && (
        <div className="rounded-lg border border-[var(--ks-rule)] p-3 text-sm">
          <div className="font-medium">{preview.fileName}</div>
          {preview.problem ? (
            <p className="mt-1 text-[var(--ks-red-strong)]">
              {preview.problem}
            </p>
          ) : (
            <>
              <p className="mt-1">
                {preview.records.length} {label.toLowerCase()} found.
                {preview.skipped
                  ? ` ${preview.skipped} blank row${preview.skipped === 1 ? "" : "s"} skipped.`
                  : ""}
                {preview.privateRows
                  ? ` ${preview.privateRows} row${preview.privateRows === 1 ? "" : "s"} not marked Private: No left out.`
                  : ""}
                {preview.unreadDates
                  ? ` ${preview.unreadDates} due date${preview.unreadDates === 1 ? "" : "s"} could not be read and will be blank.`
                  : ""}
                {preview.truncated
                  ? " Only the first 5,000 rows are read."
                  : ""}
              </p>
              <p className="mt-1 text-muted-foreground">
                Columns used:{" "}
                {(Object.keys(FIELD_LABEL) as ImportField[])
                  .filter(f => preview.columns[f])
                  .map(f => `${FIELD_LABEL[f]} from "${preview.columns[f]}"`)
                  .join(", ")}
                .
                {missing.length
                  ? ` Not found in the file: ${missing.map(f => FIELD_LABEL[f]).join(", ")}.`
                  : ""}
              </p>
              <p className="mt-1 text-muted-foreground">
                This replaces the {label.toLowerCase()} already imported on this
                job.
              </p>
              <div className="mt-2 flex gap-2">
                <Button
                  disabled={save.isPending}
                  onClick={() =>
                    save.mutate({ projectId, kind, records: preview.records })
                  }
                >
                  {save.isPending ? "Importing…" : "Import"}
                </Button>
                <Button variant="ghost" onClick={() => setPreview(null)}>
                  Cancel
                </Button>
              </div>
            </>
          )}
          {preview.problem && (
            <Button
              variant="ghost"
              className="mt-2"
              onClick={() => setPreview(null)}
            >
              Close
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
