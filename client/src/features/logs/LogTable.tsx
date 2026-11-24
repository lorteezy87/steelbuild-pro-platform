import { CfValue, type CfDef } from "@/components/ks/CustomFields";
import { CardTable } from "@/components/ks/CardTable";
import { PriorityBadge, SlaBadge, StateChip } from "@/components/ks/Status";
import { diffDays, fmtDateShort, toDay } from "@/lib/format";
import { useRefData, type RouterOutputs } from "@/lib/ref";
import { RESPONSIBLE_PARTIES } from "@shared/domain";
import type { LogItem } from "./model";
import { Fragment } from "react";
import { builtInView, VIEW_COLUMNS, type ValueGetter } from "@shared/views";
import type { SavedViewsController } from "@/features/views/useSavedViews";
import { ViewCells, ViewGroupHeader } from "@/features/views/ViewTable";

export function LogTable({
  items,
  states,
  defs,
  showJob,
  selectedId,
  onSelect,
  view,
  viewValue,
}: {
  items: LogItem[];
  states: RouterOutputs["wf"]["list"]["states"];
  defs: CfDef[];
  showJob: boolean;
  selectedId: number | null;
  onSelect: (id: number) => void;
  view?: SavedViewsController;
  viewValue?: ValueGetter<LogItem>;
}) {
  const { today } = useRefData();
  const listDefs = defs.filter(d => d.showInList);
  const ids = VIEW_COLUMNS.logs
    .map(c => c.id)
    .filter(id => showJob || id !== "projectCode");
  const columns = (view?.config.columns ?? builtInView("logs").columns).filter(
    id => showJob || id !== "projectCode"
  );
  const count =
    columns.filter(id => id !== "customFields").length +
    (columns.includes("customFields") ? listDefs.length : 0);
  return (
    <div className="overflow-x-auto">
      <CardTable className="whitespace-nowrap">
        <thead>
          <tr>
            <ViewCells ids={ids} columns={columns} view={view} sortable>
              <th>Number</th>
              {showJob && <th>Job</th>}
              <th>Title</th>
              <th>State</th>
              <th>Priority</th>
              <th>Assignee</th>
              <th>Responsible party</th>
              <th>Due / SLA</th>
              <th className="right">Age days</th>
              <>
                {listDefs.map(d => (
                  <th key={d.key}>{d.label}</th>
                ))}
              </>
            </ViewCells>
          </tr>
        </thead>
        <tbody>
          {items.map((item, rowIndex) => {
            const state = states.find(s => s.id === item.stateId);
            const ageEnd = item.closedAt ? toDay(item.closedAt) : today;
            return (
              <Fragment key={item.id}>
                {viewValue && (
                  <ViewGroupHeader
                    rows={items}
                    index={rowIndex}
                    groupBy={view?.config.groupBy}
                    get={viewValue}
                    colSpan={count}
                  />
                )}
                <tr
                  key={item.id}
                  className={
                    item.id === selectedId ? "is-selected" : "cursor-pointer"
                  }
                  onClick={() => onSelect(item.id)}
                >
                  <ViewCells ids={ids} columns={columns}>
                    <td
                      className={`num font-medium ${item.slaStatus === "delayed" && state?.category !== "end" ? "hazard" : ""}`}
                    >
                      <button
                        className="text-[var(--ks-accent-ink)]"
                        onClick={() => onSelect(item.id)}
                      >
                        {item.label}
                      </button>
                    </td>
                    {showJob && (
                      <td>
                        <span className="num font-medium">
                          {item.projectCode}
                        </span>
                        <div
                          className="max-w-52 truncate text-xs text-muted-foreground"
                          title={item.projectName ?? ""}
                        >
                          {item.projectName}
                        </div>
                      </td>
                    )}
                    <td className="max-w-80 truncate" title={item.title}>
                      {item.title}
                    </td>
                    <td>
                      <StateChip
                        name={state?.name ?? "—"}
                        color={state?.color}
                        category={state?.category}
                      />
                    </td>
                    <td>
                      <PriorityBadge value={item.priority} />
                    </td>
                    <td>{item.assigneeName ?? "Unassigned"}</td>
                    <td>
                      {item.responsibleParty
                        ? (RESPONSIBLE_PARTIES[
                            item.responsibleParty as keyof typeof RESPONSIBLE_PARTIES
                          ] ?? item.responsibleParty)
                        : "—"}
                    </td>
                    <td>
                      <div className="flex items-center gap-2">
                        <span className="num">
                          {fmtDateShort(item.dueDate)}
                        </span>
                        {item.slaDueAt && state?.category !== "end" && (
                          <SlaBadge value={item.slaStatus} />
                        )}
                      </div>
                    </td>
                    <td className="right num">
                      {Math.max(0, diffDays(toDay(item.createdAt), ageEnd))}
                    </td>
                    <>
                      {listDefs.map(d => (
                        <td key={d.key} className="max-w-56 truncate">
                          <CfValue def={d} value={item.customFields[d.key]} />
                        </td>
                      ))}
                    </>
                  </ViewCells>
                </tr>
              </Fragment>
            );
          })}
        </tbody>
      </CardTable>
    </div>
  );
}
