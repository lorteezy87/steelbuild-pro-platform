import { CardTable } from "@/components/ks/CardTable";
import { EmptyState, ErrorState, Loading, Panel } from "@/components/ks/Layout";
import { Button } from "@/components/ui/button";
import { fmtDate, fmtMoney } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { Plus } from "lucide-react";
import { Link, useLocation } from "wouter";
import { ReportState } from "./shared";

export function ReportsList({ onNew }: { onNew: () => void }) {
  const query = trpc.expenseReports.mine.useQuery();
  const [, navigate] = useLocation();
  return (
    <Panel title="Expense reports">
      {query.isLoading ? (
        <Loading />
      ) : query.error ? (
        <ErrorState error={query.error} />
      ) : !query.data?.length ? (
        <EmptyState
          title="No expense reports yet."
          body="A report gathers expenses for a trip or a pay period, sends them for approval together and exports as a PDF."
          action={
            <Button size="sm" onClick={onNew}>
              <Plus className="size-3.5" />
              New report
            </Button>
          }
        />
      ) : (
        <div className="overflow-x-auto">
          <CardTable className="min-w-[900px]">
            <thead>
              <tr>
                <th>Report</th>
                <th>Period</th>
                <th className="right">Expenses</th>
                <th className="right">Total</th>
                <th className="right">Due to me</th>
                <th>State</th>
              </tr>
            </thead>
            <tbody>
              {query.data.map(r => (
                <tr
                  key={r.id}
                  className="cursor-pointer"
                  onClick={() => navigate(`/expenses/reports/${r.id}`)}
                >
                  <td>
                    <Link
                      href={`/expenses/reports/${r.id}`}
                      className="font-medium hover:underline"
                      onClick={e => e.stopPropagation()}
                    >
                      <span className="num">{r.number}</span> · {r.title}
                    </Link>
                  </td>
                  <td className="num whitespace-nowrap">
                    {fmtDate(r.periodStart)} – {fmtDate(r.periodEnd)}
                  </td>
                  <td className="right num">{r.lineCount}</td>
                  <td className="right num">
                    {fmtMoney(r.totals.total, { cents: true })}
                  </td>
                  <td className="right num">
                    {fmtMoney(r.totals.due, { cents: true })}
                  </td>
                  <td>
                    <ReportState state={r.state} />
                  </td>
                </tr>
              ))}
            </tbody>
          </CardTable>
        </div>
      )}
    </Panel>
  );
}
