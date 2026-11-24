import { cn } from "@/lib/utils";
import {
  useLayoutEffect,
  useRef,
  type ReactNode,
  type TableHTMLAttributes,
} from "react";

/** Columns that hold a sentence rather than a value take the full width of the card. */
const WIDE =
  /title|task|sequence|description|subject|notes|name|document|actions|weather/i;

/**
 * A data table that turns into a stack of cards on a phone, so a row can be read without scrolling sideways.
 * On wider screens it is the ordinary `ks-table`. Each cell is labeled from its column heading; the first column
 * becomes the card's heading. Rows that span the table (group headings, empty states) are left as they are.
 */
export function CardTable({
  className,
  children,
  ...rest
}: TableHTMLAttributes<HTMLTableElement> & { children: ReactNode }) {
  const ref = useRef<HTMLTableElement>(null);
  // Runs after every render: rows come and go with filters and paging, and labeling them is cheap.
  useLayoutEffect(() => {
    const table = ref.current;
    if (!table) return;
    const heads = [
      ...table.querySelectorAll<HTMLTableCellElement>(
        ":scope > thead > tr:last-child > th"
      ),
    ].map(th => th.textContent?.trim() ?? "");
    for (const row of table.querySelectorAll<HTMLTableRowElement>(
      ":scope > tbody > tr"
    )) {
      let column = 0;
      for (const cell of row.cells) {
        if (cell.colSpan > 1) {
          column += cell.colSpan;
          continue;
        }
        const label = heads[column++] ?? "";
        if (cell.dataset.label !== label) cell.dataset.label = label;
        const wide = WIDE.test(label) || !label;
        if (wide) cell.dataset.wide = "";
        else delete cell.dataset.wide;
      }
    }
  });
  return (
    <table ref={ref} className={cn("ks-table ks-cards", className)} {...rest}>
      {children}
    </table>
  );
}
