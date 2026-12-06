import { useSearch } from "wouter";
import { PrintDocument, PrintSection } from "@/components/print/PrintDocument";
import { fmtDate, fmtNum } from "@/lib/format";
import { trpc } from "@/lib/trpc";

const HEALTH: Record<string, string> = {
  on_track: "On track",
  at_risk: "At risk",
  delayed: "Delayed",
  blocked: "Blocked",
};
const RISK: Record<string, string> = {
  late: "LATE",
  at_risk: "At risk",
  ok: "On track",
  received: "Received",
};

/** /print/fieldbrief/:projectId — a one-page field-coordination handoff for the foreman. */
export default function FieldBriefPrint({ id }: { id: string }) {
  const search = new URLSearchParams(useSearch());
  const daysRaw = Number(search.get("days"));
  const days =
    Number.isInteger(daysRaw) && daysRaw >= 1 && daysRaw <= 60 ? daysRaw : 14;
  const valid = /^[1-9]\d*$/.test(id);
  const q = trpc.print.fieldBrief.useQuery(
    { projectId: Number(id), days },
    { enabled: valid }
  );
  const data = q.data;

  return (
    <PrintDocument
      title="Field coordination brief"
      docNumber={data ? fmtDate(data.today) : undefined}
      ready={valid && !!data && !q.error}
      subtitle={
        data?.project
          ? `${data.project.code ? `${data.project.code} · ` : ""}${data.project.name}`
          : undefined
      }
      meta={
        data
          ? [
              {
                label: "Window",
                value: `${fmtDate(data.window.from)} – ${fmtDate(data.window.to)} (${data.window.days} days)`,
              },
              {
                label: "Project manager",
                value: data.project.managerName || "—",
              },
              {
                label: "Site",
                value: data.project.siteAddress || "—",
                wide: true,
              },
              {
                label: "Crew this week",
                value: data.crew.headcount
                  ? `${data.crew.headcount} on site · ${fmtNum(data.crew.hours)} h`
                  : "No hours logged yet",
              },
            ]
          : []
      }
    >
      {data && (
        <>
          <PrintSection title="Loads due in this window">
            {data.deliveries.length ? (
              <table className="ks-print-table">
                <thead>
                  <tr>
                    <th>Load</th>
                    <th>Need on site</th>
                    <th>Fabricator</th>
                    <th>Sequence</th>
                    <th>Tons</th>
                    <th>Pieces</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {data.deliveries.map(l => (
                    <tr key={l.id}>
                      <td>{l.loadNumber}</td>
                      <td>{l.needDate ? fmtDate(l.needDate) : "—"}</td>
                      <td>{l.fabricatorName || "—"}</td>
                      <td>{l.sequenceName || l.description || "—"}</td>
                      <td className="num">{l.tons ? fmtNum(l.tons) : "—"}</td>
                      <td className="num">{l.pieces || "—"}</td>
                      <td>{RISK[l.risk] ?? l.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="ks-print-none">
                No loads outstanding in this window.
              </p>
            )}
          </PrintSection>

          <PrintSection title="Schedule — work driving the window">
            {data.work.length ? (
              <table className="ks-print-table">
                <thead>
                  <tr>
                    <th>WBS</th>
                    <th>Activity</th>
                    <th>Finish</th>
                    <th>%</th>
                    <th>Health</th>
                  </tr>
                </thead>
                <tbody>
                  {data.work.map(t => (
                    <tr key={t.id}>
                      <td>{t.wbs || "—"}</td>
                      <td>
                        {t.isCritical ? "★ " : ""}
                        {t.name}
                      </td>
                      <td>{t.finishDate ? fmtDate(t.finishDate) : "—"}</td>
                      <td className="num">{t.percentComplete ?? 0}%</td>
                      <td>{HEALTH[t.health] ?? t.health}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="ks-print-none">
                No critical or at-risk work in this window.
              </p>
            )}
            {data.work.some(t => t.isCritical) && (
              <p className="ks-print-footnote">★ on the critical path</p>
            )}
          </PrintSection>

          <PrintSection title="Open RFIs">
            {data.rfis.length ? (
              <table className="ks-print-table">
                <thead>
                  <tr>
                    <th>RFI</th>
                    <th>Subject</th>
                    <th>Age</th>
                    <th>Due</th>
                    <th>With</th>
                  </tr>
                </thead>
                <tbody>
                  {data.rfis.map(r => (
                    <tr key={r.id}>
                      <td>{r.label}</td>
                      <td>{r.title}</td>
                      <td className="num">{r.ageDays}d</td>
                      <td>{r.dueDate ? fmtDate(r.dueDate) : "—"}</td>
                      <td>{r.assigneeName || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="ks-print-none">No open RFIs.</p>
            )}
          </PrintSection>

          <PrintSection title="Milestones ahead">
            {data.milestones.length ? (
              <table className="ks-print-table">
                <thead>
                  <tr>
                    <th>Milestone</th>
                    <th>Target</th>
                    <th>Health</th>
                  </tr>
                </thead>
                <tbody>
                  {data.milestones.map(m => (
                    <tr key={m.id}>
                      <td>{m.name}</td>
                      <td>{m.finishDate ? fmtDate(m.finishDate) : "—"}</td>
                      <td>{HEALTH[m.health] ?? m.health}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="ks-print-none">No milestones in this window.</p>
            )}
          </PrintSection>
        </>
      )}
    </PrintDocument>
  );
}
