import { FILE_TAB } from "@/lib/links";
import {
  PrintDocument,
  PrintSection,
  PrintSignatures,
} from "@/components/print/PrintDocument";
import { ErrorState, Loading } from "@/components/ks/Layout";
import { fmtDate, fmtDateTime, fmtHours, fmtNum, fmtTons } from "@/lib/format";
import { useRefData } from "@/lib/ref";
import { trpc } from "@/lib/trpc";
import { DELIVERY_STATUSES } from "@shared/domain";
export default function DailyReportPrint({ id }: { id: string }) {
  const valid = /^[1-9]\d*$/.test(id);
  const q = trpc.print.daily.useQuery({ id: Number(id) }, { enabled: valid });
  const { userName, jobRoleName, equipmentName } = useRefData();
  const data = q.data;
  const report = data?.report;
  const taskName = (taskId: number | null) => {
    const task = data?.taskNames.find(t => t.id === taskId);
    return task
      ? `${task.wbs ? `${task.wbs} · ` : ""}${task.name}`
      : taskId
        ? `#${taskId}`
        : "—";
  };
  const photos =
    data?.attachments.filter(d =>
      /^image\/(png|jpeg|webp|gif)$/.test(d.latest?.mimeType ?? "")
    ) ?? [];
  return (
    <PrintDocument
      title="Daily field report"
      docNumber={report ? `DR-${report.id}` : undefined}
      ready={valid && !!data && !q.error}
      subtitle={
        data?.project
          ? `${data.project.code ? `${data.project.code} · ` : ""}${data.project.name}`
          : undefined
      }
      meta={
        report
          ? [
              { label: "Date", value: fmtDate(report.reportDate) },
              { label: "Foreman", value: userName(report.foremanId) },
              { label: "Weather", value: report.weather || "—" },
              { label: "Temperature", value: report.temperature || "—" },
              { label: "Status", value: report.status },
              {
                label: "Site",
                value: data?.project?.siteAddress || "—",
                wide: true,
              },
              {
                label: "Approved",
                value: report.approvedAt
                  ? `${userName(report.approvedBy)} · ${fmtDateTime(report.approvedAt)}`
                  : "Not approved",
              },
            ]
          : []
      }
    >
      {!valid ? (
        <ErrorState error={{ message: "Invalid daily report link." }} />
      ) : q.isLoading ? (
        <Loading label="Preparing daily report…" />
      ) : q.error ? (
        <ErrorState error={q.error} />
      ) : (
        data &&
        report && (
          <>
            <PrintSection title="Crew">
              <table className="ks-print-table">
                <thead>
                  <tr>
                    {[
                      "Person",
                      "Role",
                      "Task / sequence",
                      "ST hours",
                      "OT hours",
                      "Total hours",
                    ].map(h => (
                      <th key={h}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.crew.map(c => (
                    <tr key={c.id}>
                      <td>{c.workerName || userName(c.userId)}</td>
                      <td>{jobRoleName(c.jobRoleId)}</td>
                      <td>{taskName(c.taskId)}</td>
                      <td className="num">{fmtHours(c.stHours)}</td>
                      <td className="num">{fmtHours(c.otHours)}</td>
                      <td className="num">{fmtHours(c.stHours + c.otHours)}</td>
                    </tr>
                  ))}
                  {!data.crew.length && (
                    <tr>
                      <td colSpan={6}>No crew lines recorded.</td>
                    </tr>
                  )}
                </tbody>
                <tfoot>
                  <tr>
                    <th colSpan={3}>Crew totals</th>
                    <td className="num">
                      {fmtHours(data.crew.reduce((s, c) => s + c.stHours, 0))}
                    </td>
                    <td className="num">
                      {fmtHours(data.crew.reduce((s, c) => s + c.otHours, 0))}
                    </td>
                    <td className="num">
                      {fmtHours(
                        data.crew.reduce((s, c) => s + c.stHours + c.otHours, 0)
                      )}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </PrintSection>
            <PrintSection title="Equipment">
              <table className="ks-print-table">
                <thead>
                  <tr>
                    <th>Equipment</th>
                    <th>Operating hours</th>
                    <th>Standby hours</th>
                  </tr>
                </thead>
                <tbody>
                  {data.equipment.map(e => (
                    <tr key={e.id}>
                      <td>{equipmentName(e.equipmentId)}</td>
                      <td className="num">{fmtHours(e.operatingHours)}</td>
                      <td className="num">{fmtHours(e.standbyHours)}</td>
                    </tr>
                  ))}
                  {!data.equipment.length && (
                    <tr>
                      <td colSpan={3}>No equipment lines recorded.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </PrintSection>
            <PrintSection title="Work performed">
              <p className="whitespace-pre-wrap">
                {report.workPerformed || "No work description recorded."}
              </p>
            </PrintSection>
            {!!data.progress.length && (
              <PrintSection title="Erection progress">
                <table className="ks-print-table">
                  <thead>
                    <tr>
                      <th>Sequence / task</th>
                      <th>Erected</th>
                      <th>Pieces</th>
                      <th>Note</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.progress.map(p => (
                      <tr key={p.id}>
                        <td>{taskName(p.taskId)}</td>
                        <td className="num">{fmtTons(p.tons)}</td>
                        <td className="num">{fmtNum(p.pieces)}</td>
                        <td>{p.note || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </PrintSection>
            )}
            <PrintSection title="Deliveries received">
              <table className="ks-print-table">
                <thead>
                  <tr>
                    <th>Load</th>
                    <th>Ticket</th>
                    <th>Tonnage / pieces</th>
                    <th>Status / notes</th>
                  </tr>
                </thead>
                <tbody>
                  {data.received.map(l => (
                    <tr key={l.id}>
                      <td>{l.loadNumber}</td>
                      <td>{l.ticketNumber || "—"}</td>
                      <td className="num">
                        {fmtTons(l.tons)} / {fmtNum(l.pieces)}
                      </td>
                      <td>
                        {DELIVERY_STATUSES[
                          l.status as keyof typeof DELIVERY_STATUSES
                        ] ?? l.status}
                        {l.shortageNotes ? ` · ${l.shortageNotes}` : ""}
                      </td>
                    </tr>
                  ))}
                  {!data.received.length && (
                    <tr>
                      <td colSpan={4}>
                        No loads recorded as received on this report date.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
              <p className="ks-print-muted mt-1">
                Received loads are matched by job and received date.
              </p>
            </PrintSection>
            <PrintSection title="Safety notes">
              <p className="whitespace-pre-wrap">
                {report.safetyNotes || "None recorded."}
              </p>
            </PrintSection>
            <PrintSection title="Delays / standby">
              <p className="whitespace-pre-wrap">
                {report.delayNotes || "None recorded."}
              </p>
            </PrintSection>
            {!!photos.length && (
              <PrintSection title="Field photos">
                <div className="grid grid-cols-2 gap-3">
                  {photos.map(photo => (
                    <figure key={photo.id} className="ks-print-avoid-break">
                      <img
                        src={photo.latest!.url}
                        alt={photo.photoNote || photo.name}
                        className="h-36 w-full border border-neutral-300 object-contain"
                      />
                      <figcaption className="mt-1 text-xs">
                        {photo.photoLocation && (
                          <strong className="block">
                            {photo.photoLocation}
                          </strong>
                        )}
                        {[photo.photoRef, photo.photoNote]
                          .filter(Boolean)
                          .join(" · ")}
                        <span className="block">
                          {photo.takenAt
                            ? `Taken ${fmtDateTime(photo.takenAt)}`
                            : photo.name}
                        </span>
                      </figcaption>
                    </figure>
                  ))}
                </div>
              </PrintSection>
            )}
            <PrintSection title="Attachments">
              <ul className="space-y-1">
                {data.attachments.map(a => (
                  <li key={a.id}>
                    <a
                      href={a.latest?.url}
                      className="underline"
                      target={FILE_TAB}
                    >
                      {a.name}
                    </a>{" "}
                    · Rev {a.currentRevision} ·{" "}
                    {a.latest?.fileName ?? "No file"}
                  </li>
                ))}
                {!data.attachments.length && <li>No attachments.</li>}
              </ul>
            </PrintSection>
            <PrintSignatures
              labels={["Foreman", "Superintendent / PM", "GC representative"]}
            />
          </>
        )
      )}
    </PrintDocument>
  );
}
