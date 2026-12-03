import { spreadsheetText } from "@/features/reports/exportSheet";
import type { PayrollSheet } from "@shared/payrollWorkbook";

/** Write the payroll sheets to an .xlsx file and download it. The Excel library loads only when used. */
export async function downloadPayrollWorkbook(
  sheets: PayrollSheet[],
  fileName: string
) {
  const { default: ExcelJS } = await import("exceljs");
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "SteelBuild Pro";
  for (const data of sheets) {
    const top = data.heading.length + 2;
    const sheet = workbook.addWorksheet(data.name, {
      views: [{ state: "frozen", ySplit: top }],
      pageSetup: { orientation: "landscape", fitToPage: true, fitToHeight: 0 },
    });
    data.widths.forEach((width, i) => (sheet.getColumn(i + 1).width = width));
    data.heading.forEach((line, i) => {
      const cell = sheet.getCell(i + 1, 1);
      cell.value = spreadsheetText(line);
      cell.font =
        i === 0 ? { bold: true, size: 14 } : { color: { argb: "FF555555" } };
    });
    const header = sheet.getRow(top);
    header.values = data.header;
    header.font = { bold: true };
    header.eachCell(cell => {
      cell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "FFE9ECEF" },
      };
      cell.border = { bottom: { style: "thin" } };
    });
    for (const row of data.rows) {
      const added = sheet.addRow(
        row.map(v => (typeof v === "string" ? spreadsheetText(v) : v))
      );
      // Every number on these sheets is hours.
      row.forEach((v, i) => {
        if (typeof v === "number") added.getCell(i + 1).numFmt = "0.00";
      });
    }
    if (data.total) {
      const first = top + 1,
        last = top + data.rows.length;
      // Totals are live formulas, so a number corrected in Excel still adds up.
      const total = sheet.addRow(
        data.total.map((v, i) => {
          if (typeof v !== "number") return v;
          const col = sheet.getColumn(i + 1).letter;
          return { formula: `SUM(${col}${first}:${col}${last})`, result: v };
        })
      );
      total.font = { bold: true };
      total.eachCell(cell => {
        if (typeof cell.value === "object") cell.numFmt = "0.00";
      });
      total.eachCell(cell => (cell.border = { top: { style: "thin" } }));
    }
    if (data.name === "Payroll summary") {
      const at = sheet.rowCount + 3;
      sheet.getCell(at, 1).value = "Checked by:";
      sheet.getCell(at, 3).value = "Date:";
      sheet.getCell(at + 2, 1).value = "Approved for payroll by:";
      sheet.getCell(at + 2, 3).value = "Date:";
    }
    sheet.autoFilter = {
      from: { row: top, column: 1 },
      to: { row: top + data.rows.length, column: data.header.length },
    };
  }
  const buffer = await workbook.xlsx.writeBuffer();
  const url = URL.createObjectURL(
    new Blob([new Uint8Array(buffer)], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    })
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
