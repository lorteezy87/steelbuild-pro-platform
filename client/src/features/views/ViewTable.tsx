import React, {
  Children,
  Fragment,
  cloneElement,
  isValidElement,
  type ReactNode,
} from "react";
import {
  groupRows,
  VIEW_COLUMNS,
  type ValueGetter,
  type ViewConfig,
} from "@shared/views";
import type { SavedViewsController } from "./useSavedViews";

/** Projects existing cells instead of rebuilding them, preserving forms, bulk selection and handlers.
 * Supply IDs in their original rendered order. Selection/actions should be outside this component.
 * A Fragment may intentionally represent a block of custom-field columns. */
export function ViewCells({
  ids,
  columns,
  children,
  view,
  sortable = false,
}: {
  ids: string[];
  columns: string[];
  children: ReactNode;
  view?: SavedViewsController;
  sortable?: boolean;
}) {
  const cells = Children.toArray(children);
  const byId = new Map(ids.map((id, i) => [id, cells[i]]));
  return (
    <>
      {columns
        .filter(id => byId.has(id))
        .map(id => {
          const cell = byId.get(id);
          if (
            sortable &&
            view &&
            VIEW_COLUMNS[view.listKey].some(c => c.id === id && c.sortable) &&
            isValidElement<{ children: ReactNode }>(cell) &&
            cell.type === "th"
          ) {
            const sort = view.config.sort;
            return cloneElement(cell, {
              key: id,
              children: (
                <button
                  type="button"
                  className="inline-flex items-center gap-1 whitespace-nowrap text-left"
                  onClick={() =>
                    view.setSort({
                      field: id,
                      dir:
                        sort?.field === id && sort.dir === "asc"
                          ? "desc"
                          : "asc",
                    })
                  }
                >
                  {cell.props.children}
                  {sort?.field === id && (
                    <span
                      aria-label={
                        sort.dir === "asc" ? "Ascending" : "Descending"
                      }
                    >
                      {sort.dir === "asc" ? "↑" : "↓"}
                    </span>
                  )}
                </button>
              ),
            });
          }
          return <Fragment key={id}>{cell}</Fragment>;
        })}
    </>
  );
}
export function groupedOrder<T>(
  rows: readonly T[],
  config: Pick<ViewConfig, "groupBy">,
  get?: ValueGetter<T>
): T[] {
  return groupRows(rows, config.groupBy, get).flatMap(g => g.rows);
}
export function ViewGroupHeader<T>({
  rows,
  index,
  groupBy,
  get,
  colSpan,
}: {
  rows: readonly T[];
  index: number;
  groupBy?: string;
  get: ValueGetter<T>;
  colSpan: number;
}) {
  if (!groupBy) return null;
  const label = (row: T) =>
    String(get(row, groupBy) ?? "Unassigned") || "Unassigned";
  const key = label(rows[index]);
  if (index && label(rows[index - 1]) === key) return null;
  const count = rows.filter(row => label(row) === key).length;
  return (
    <tr className="bg-[var(--ks-bone)]">
      <td colSpan={colSpan} className="font-semibold">
        {key}
        <span className="num ml-2 text-xs font-normal text-muted-foreground">
          {count}
        </span>
      </td>
    </tr>
  );
}
