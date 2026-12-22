import { CardTable } from "@/components/ks/CardTable";
import { SimpleSelect } from "@/components/ks/Controls";
import { EmptyState, ErrorState, Loading, Panel } from "@/components/ks/Layout";
import { Button } from "@/components/ui/button";
import { fmtDate, fmtMoney } from "@/lib/format";
import { useRefData } from "@/lib/ref";
import { trpc } from "@/lib/trpc";
import { useState } from "react";
import { Link } from "wouter";
import { paymentText } from "./exportReport";
import { PaidDrawer } from "./ReportDrawer";

/** Approved reports waiting to be paid back, and the ones already paid. */
export function ReimburseQueue() {
  const { isAdmin } = useRefData();
  const [paid, setPaid] = useState<string | null>("due");
  const query = trpc.expenseReports.toPay.useQuery({ paid: paid === "paid" });
  const [paying, setPaying] = useState<
    NonNullable<typeof query.data>[number] | null
  >(null);
  return (
    <Panel
      title="Expense reports"
      actions={
        <div className="w-40">
          <SimpleSelect
            aria-label="Show"
            value={paid}
            onChange={setPaid}
            options={{ due: "To reimburse", paid: "Reimbursed" }}
          />
        </div>
      }
    >
      {query.isLoading ? (
        <Loading />
      ) : query.error ? (
        <ErrorState error={query.error} />
      ) : !query.data?.length ? (
        <EmptyState
          title={
            paid === "paid"
              ? "No reimbursed reports."
              : "No reports waiting for reimbursement."
          }
          body="A report appears here once every expense on it is approved, if you handle the money on all of its jobs."
        />
      ) : (
        <div className="overflow-x-auto">
          <CardTable className="min-w-[900px]">
            <thead>
              <tr>
                <th>Report</th>
                <th>Person</th>
                <th>Period</th>
                <th className="right">Total</th>
                <th className="right">Due to employee</th>
                <th>{paid === "paid" ? "Reimbursed" : "Decision"}</th>
              </tr>
            </thead>
            <tbody>
              {query.data.map(r => (
                <tr key={r.id}>
                  <td>
                    <Link
                      href={`/expenses/reports/${r.id}`}
                      className="font-medium hover:underline"
                    >
                      <span className="num">{r.number}</span> · {r.title}
                    </Link>
                  </td>
                  <td>{r.ownerName}</td>
                  <td className="num whitespace-nowrap">
                    {fmtDate(r.periodStart)} – {fmtDate(r.periodEnd)}
                  </td>
                  <td className="right num">
                    {fmtMoney(r.totals.total, { cents: true })}
                  </td>
                  <td className="right num font-semibold">
                    {fmtMoney(r.totals.due, { cents: true })}
                  </td>
                  <td>
                    {r.paidOn ? (
                      paymentText({ ...r, paidByName: null })
                    ) : r.mine && !isAdmin ? (
                      <span className="text-xs text-muted-foreground">
                        Own report
                      </span>
                    ) : (
                      <Button size="sm" onClick={() => setPaying(r)}>
                        Mark reimbursed
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </CardTable>
        </div>
      )}
      {paying && <PaidDrawer report={paying} onClose={() => setPaying(null)} />}
    </Panel>
  );
}
