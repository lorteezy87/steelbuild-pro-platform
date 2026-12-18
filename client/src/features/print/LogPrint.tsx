import { FILE_TAB } from "@/lib/links";
import {
  PrintDocument,
  PrintSection,
  PrintSignatures,
  type PrintMeta,
} from "@/components/print/PrintDocument";
import { ErrorState, Loading } from "@/components/ks/Layout";
import { CfValue } from "@/components/ks/CustomFields";
import { fmtDate, fmtDateTime, fmtMoney, fmtNum } from "@/lib/format";
import { useRefData } from "@/lib/ref";
import { trpc } from "@/lib/trpc";
export default function LogPrint({ id }: { id: string }) {
  const valid = /^[1-9]\d*$/.test(id);
  const q = trpc.print.log.useQuery({ id: Number(id) }, { enabled: valid });
  const company = trpc.company.profile.useQuery(undefined, {
    staleTime: 300_000,
  });
  const { companyName } = useRefData();
  const data = q.data;
  const item = data?.item;
  const state = data?.states.find(s => s.id === item?.stateId);
  const name = (uid: number | null | undefined) =>
    data?.names.find(p => p.id === uid)?.name || (uid ? `Person ${uid}` : "—");
  const fields = data?.customFields ?? {};
  const from =
    fields.from_company ?? fields.from_party ?? company.data?.name ?? "—";
  const to =
    fields.to_company ||
    fields.to_party ||
    fields.submitted_to ||
    fields.notified_party ||
    (data?.linkedDelivery?.fabricatorCompanyId
      ? companyName(data.linkedDelivery.fabricatorCompanyId)
      : data?.gc || "Not specified");
  const hasNoticePolicy = data?.policies.some(
    p => p.source === "project_notice"
  );
  const noticeDeadline =
    item && hasNoticePolicy && data?.project
      ? new Date(
          item.createdAt.getTime() + data.project.noticeHours * 3_600_000
        )
      : null;
  const answerEvent = data?.events.find(
    e => data.states.find(s => s.id === e.ev.toStateId)?.name === "Answered"
  );
  const meta: PrintMeta[] =
    item && data
      ? [
          { label: "Type", value: data.app.name },
          { label: "Status", value: state?.name ?? "Unknown" },
          { label: "Created", value: fmtDateTime(item.createdAt) },
          { label: data.app.dueDateLabel, value: fmtDate(item.dueDate) },
          { label: "From company", value: String(from), wide: true },
          { label: "To company / party", value: String(to), wide: true },
          { label: "Requestor", value: name(item.requestorId) },
          { label: "Assignee", value: name(item.assigneeId) },
          { label: "Priority", value: item.priority },
          {
            label: "Responsible party",
            value: item.responsibleParty?.replace(/_/g, " ") ?? "—",
          },
          ...(answerEvent
            ? [
                {
                  label: "Response recorded",
                  value: fmtDateTime(answerEvent.ev.createdAt),
                },
              ]
            : []),
          ...(noticeDeadline
            ? [
                {
                  label: "Contract notice deadline",
                  value: fmtDateTime(noticeDeadline),
                  wide: true,
                },
              ]
            : []),
          ...(item.slaDueAt
            ? [
                {
                  label: "Current SLA deadline",
                  value: fmtDateTime(item.slaDueAt),
                },
              ]
            : []),
          ...(item.closedAt
            ? [{ label: "Closed", value: fmtDateTime(item.closedAt) }]
            : []),
        ]
      : [];
  const ack =
    data?.app.key === "rfi"
      ? "Response by"
      : data?.app.key === "co"
        ? "Approved by GC"
        : data?.app.key === "delay"
          ? "Received by"
          : data?.app.key === "delivery_issue"
            ? "Acknowledged by fabricator"
            : "Acknowledged by";
  return (
    <PrintDocument
      title={data?.app.name ?? "Workflow log"}
      docNumber={item?.label}
      ready={valid && !!data && !q.error}
      subtitle={
        data
          ? `${data.project ? `${data.project.code ? `${data.project.code} · ` : ""}${data.project.name} · ` : ""}${item?.title}`
          : undefined
      }
      meta={meta}
    >
      {!valid ? (
        <ErrorState error={{ message: "Invalid workflow print link." }} />
      ) : q.isLoading ? (
        <Loading label="Preparing workflow document…" />
      ) : q.error ? (
        <ErrorState error={q.error} />
      ) : (
        data &&
        item && (
          <>
            <PrintSection title="Description">
              <p className="whitespace-pre-wrap">
                {item.description || "No description recorded."}
              </p>
            </PrintSection>
            <PrintSection title="Log fields">
              <dl className="grid grid-cols-2 gap-x-5 gap-y-3">
                {data.fieldDefs.map(def => (
                  <div
                    key={def.key}
                    className={`ks-print-avoid-break ${def.fieldType === "richtext" ? "col-span-2" : ""}`}
                  >
                    <dt className="font-semibold">{def.label}</dt>
                    <dd className="mt-0.5 whitespace-pre-wrap break-words">
                      <CfValue def={def} value={fields[def.key]} />
                    </dd>
                  </div>
                ))}
                {!data.fieldDefs.length && <div>No custom fields defined.</div>}
              </dl>
            </PrintSection>
            <PrintSection title="Cost / schedule impact">
              <div className="flex gap-8">
                <span>
                  Schedule:{" "}
                  <strong>{fmtNum(item.scheduleImpactDays)} days</strong>
                </span>
                {data.canFinancials && (
                  <span>
                    Cost: <strong>{fmtMoney(item.costImpact)}</strong>
                  </span>
                )}
              </div>
              {!data.canFinancials && (
                <p className="ks-print-muted mt-1">
                  Financial values are omitted for this viewer.
                </p>
              )}
            </PrintSection>
            {(data.linkedTask || data.linkedDelivery) && (
              <PrintSection title="Linked field records">
                {data.linkedTask && (
                  <p>
                    Task / sequence: {data.linkedTask.wbs} ·{" "}
                    {data.linkedTask.name}
                  </p>
                )}
                {data.linkedDelivery && (
                  <p>
                    Load: {data.linkedDelivery.loadNumber} · Ticket{" "}
                    {data.linkedDelivery.ticketNumber || "—"}
                  </p>
                )}
              </PrintSection>
            )}
            <PrintSection title="Responses / workflow history">
              <ol className="space-y-3">
                {data.events.map(({ ev, userName }) => (
                  <li
                    key={ev.id}
                    className="ks-print-avoid-break border-l-2 border-neutral-300 pl-3"
                  >
                    <div className="text-xs font-semibold">
                      {fmtDateTime(ev.createdAt)} ·{" "}
                      {ev.isAuto ? "Automatic action" : userName || "System"} ·{" "}
                      {ev.fromStateId
                        ? `${data.states.find(s => s.id === ev.fromStateId)?.name ?? "—"} → `
                        : "Created → "}
                      {data.states.find(s => s.id === ev.toStateId)?.name ??
                        "—"}
                    </div>
                    {ev.comment && (
                      <p className="mt-1 whitespace-pre-wrap">{ev.comment}</p>
                    )}
                  </li>
                ))}
              </ol>
            </PrintSection>
            <PrintSection title="Comments thread">
              <ol className="space-y-3">
                {data.comments.map(c => (
                  <li key={c.id} className="ks-print-avoid-break">
                    <div className="text-xs font-semibold">
                      {c.userName ?? "User"} · {fmtDateTime(c.createdAt)}
                    </div>
                    <p className="whitespace-pre-wrap">{c.body}</p>
                  </li>
                ))}
                {!data.comments.length && <li>No comments.</li>}
              </ol>
            </PrintSection>
            {!!data.photos.length && (
              <PrintSection title={`Photos (${data.photos.length})`}>
                <ul className="grid grid-cols-2 gap-3">
                  {data.photos.map((p, i) => (
                    <li key={p.id} className="ks-print-avoid-break">
                      <img
                        src={p.url}
                        alt={`Photo ${i + 1}: ${p.name}`}
                        className="max-h-72 w-full border border-neutral-300 object-contain"
                      />
                      <div className="mt-1 text-xs">
                        Photo {i + 1} · {p.uploaderName ?? "—"} ·{" "}
                        {fmtDateTime(p.uploadedAt)}
                      </div>
                    </li>
                  ))}
                </ul>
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
                {!data.attachments.length && (
                  <li>
                    {data.canAttachments
                      ? "No attachments."
                      : "Job attachments are not available to this viewer / log scope."}
                  </li>
                )}
              </ul>
            </PrintSection>
            <PrintSignatures labels={[ack, "Name / company"]} />
          </>
        )
      )}
    </PrintDocument>
  );
}
