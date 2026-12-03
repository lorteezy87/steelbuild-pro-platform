import { CardTable } from "@/components/ks/CardTable";
import { EmptyState } from "@/components/ks/Layout";
import { fmtAgo, fmtDate } from "@/lib/format";
import type { RouterOutputs } from "@/lib/ref";
import { ExternalLink } from "lucide-react";

export type ProcoreRow = RouterOutputs["procore"]["job"]["records"][number];
export type ProcoreKindKey = "rfi" | "submittal" | "drawing";
export const KIND_LABEL: Record<ProcoreKindKey, string> = {
  rfi: "RFIs",
  submittal: "Submittals",
  drawing: "Drawings",
};

/** One kind of record from Procore. `live` rows link back to Procore and show when Procore last changed them. */
export function RecordsTable({
  kind,
  rows,
  live,
  empty,
}: {
  kind: ProcoreKindKey;
  rows: ProcoreRow[];
  live: boolean;
  empty: string;
}) {
  if (!rows.length)
    return (
      <EmptyState
        title={`No ${KIND_LABEL[kind].toLowerCase()} here yet`}
        body={empty}
      />
    );
  return (
    <CardTable>
      <thead>
        <tr>
          <th>Title</th>
          <th>No.</th>
          {kind === "drawing" ? <th>Discipline</th> : <th>Status</th>}
          {kind !== "rfi" && <th>Rev</th>}
          {kind !== "drawing" && <th>Due</th>}
          {kind !== "drawing" && <th>Ball in court</th>}
          {live && <th>Updated</th>}
          {live && <th>Open</th>}
        </tr>
      </thead>
      <tbody>
        {rows.map(r => (
          <tr key={r.id}>
            <td>{r.title ?? "—"}</td>
            <td>{r.number ?? "—"}</td>
            <td>{(kind === "drawing" ? r.discipline : r.status) ?? "—"}</td>
            {kind !== "rfi" && <td>{r.revision ?? "—"}</td>}
            {kind !== "drawing" && (
              <td>{r.dueDate ? fmtDate(r.dueDate) : "—"}</td>
            )}
            {kind !== "drawing" && <td>{r.ballInCourt ?? "—"}</td>}
            {live && <td>{r.updatedAt ? fmtAgo(r.updatedAt) : "—"}</td>}
            {live && (
              <td>
                {r.url ? (
                  <a
                    href={r.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[var(--ks-accent)] underline"
                  >
                    Procore <ExternalLink className="size-3.5" />
                  </a>
                ) : (
                  "—"
                )}
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </CardTable>
  );
}
