import { EmptyState, Panel } from "@/components/ks/Layout";
import { Pill } from "@/components/ks/Status";
import { fmtDate, fmtHours } from "@/lib/format";
import { useRefData, type RouterOutputs } from "@/lib/ref";
import { AlertTriangle } from "lucide-react";
import { Link } from "wouter";
import { CrewChip, ViaLabel } from "./crewBits";

type Workload = RouterOutputs["resources"]["workload"];

/**
 * Everyone over their hours on at least one day in the range: each date range, the worst day in
 * it, and the tasks (and the crews or direct assignments that put the person on them) involved.
 */
export function OverAllocation({ data }: { data: Workload }) {
  const { jobRoleName } = useRefData();
  const over = data.people.filter(p => p.conflicts.length);
  const crewName = (id: number) =>
    data.crews.find(c => c.id === id)?.name ?? "Crew";
  return (
    <Panel
      title="Over-allocated people"
      actions={
        <Pill tone={over.length ? "red" : "green"} dot>
          {over.length
            ? `${over.length} ${over.length === 1 ? "person" : "people"} over on some days`
            : "Nobody over their hours"}
        </Pill>
      }
    >
      {!over.length ? (
        <EmptyState
          title="No over-allocation in this range."
          body="A person is flagged when the work on one day is more than their hours that day."
        />
      ) : (
        <ul className="divide-y divide-[var(--ks-rule)]">
          {over.map(person => (
            <li key={person.userId} className="space-y-2 px-4 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <AlertTriangle
                  className="size-4 text-[var(--ks-red-strong)]"
                  aria-hidden
                />
                <span className="font-semibold">{person.name}</span>
                <span className="text-xs text-muted-foreground">
                  {jobRoleName(person.jobRoleId)}
                </span>
                {person.crewIds.map(id => (
                  <CrewChip key={id} name={crewName(id)} />
                ))}
              </div>
              {person.conflicts.map(conflict => (
                <div
                  key={conflict.from}
                  className="rounded-md border border-[var(--ks-rule)] bg-[var(--ks-red-soft)]/40"
                >
                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-[var(--ks-rule)] px-3 py-2 text-[13px]">
                    <span className="num font-semibold text-[var(--ks-red-strong)]">
                      {conflict.from === conflict.to
                        ? fmtDate(conflict.from)
                        : `${fmtDate(conflict.from)} – ${fmtDate(conflict.to)}`}
                    </span>
                    <span className="text-[var(--ks-ink-2)]">
                      Up to{" "}
                      <span className="num font-semibold">
                        {fmtHours(conflict.peakHours)}
                      </span>{" "}
                      in a day against{" "}
                      <span className="num">
                        {conflict.peakCapacity
                          ? fmtHours(conflict.peakCapacity)
                          : "no working hours"}
                      </span>
                    </span>
                  </div>
                  <table className="ks-table">
                    <thead>
                      <tr>
                        <th>Task</th>
                        <th>On it through</th>
                        <th className="right">Hours in range</th>
                      </tr>
                    </thead>
                    <tbody>
                      {conflict.tasks.map(task => (
                        <tr key={task.taskId}>
                          <td>
                            <Link
                              href={`/jobs/${task.projectId}/tasks?task=${task.taskId}`}
                              className="hover:underline"
                            >
                              <span className="num font-semibold">
                                {task.projectCode ?? `Job ${task.projectId}`}
                              </span>{" "}
                              · {task.name}
                            </Link>
                          </td>
                          <td>
                            <ViaLabel via={task.via} />
                          </td>
                          <td className="right num">{fmtHours(task.hours)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
