import { FILE_TAB } from "@/lib/links";
import { CardTable } from "@/components/ks/CardTable";
import { ConfirmButton, SimpleSelect } from "@/components/ks/Controls";
import {
  EmptyState,
  ErrorState,
  Kpi,
  Loading,
  PageHeader,
  Panel,
  TabStrip,
} from "@/components/ks/Layout";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  ExpenseDrawer,
  type ExpenseRow,
} from "@/features/expenses/ExpenseDrawer";
import {
  AddToReportDrawer,
  ReportDrawer,
} from "@/features/expenses/ReportDrawer";
import { ReportsList } from "@/features/expenses/ReportsList";
import { useExpenseRefresh } from "@/features/expenses/shared";
import { EntryState, editableState } from "@/features/time/shared";
import { errMsg, fmtDate, fmtMoney } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { reportNumber } from "@shared/expenseReports";
import { ExternalLink, FilePlus2, Plus, Send, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Link, useLocation, useSearch } from "wouter";

export default function Expenses() {
  const [, navigate] = useLocation();
  const tab =
    new URLSearchParams(useSearch()).get("tab") === "reports"
      ? "reports"
      : "expenses";
  const refresh = useExpenseRefresh();
  /** The report being started, with the expenses chosen for it, or the open one they are added to. */
  const [reporting, setReporting] = useState<{
    to: "new" | "open";
    chosen: ExpenseRow[];
  } | null>(null);
  const query = trpc.expenses.mine.useQuery();
  const [selected, setSelected] = useState<number[]>([]);
  const [editing, setEditing] = useState<ExpenseRow | "new" | null>(null);
  const [filter, setFilter] = useState<string | null>("all");
  const invalidate = async () => {
    setSelected([]);
    await refresh();
  };
  const submit = trpc.expenses.submit.useMutation({
    onSuccess: async () => {
      toast.success("Expenses submitted.");
      await invalidate();
    },
    onError: error => toast.error(errMsg(error)),
  });
  const remove = trpc.expenses.remove.useMutation({
    onSuccess: async () => {
      toast.success("Expense deleted.");
      await invalidate();
    },
    onError: error => toast.error(errMsg(error)),
  });
  const rows = (query.data ?? []).filter(
    row => filter === "all" || row.e.state === filter
  );
  // One already on a report is sent in with it, so it is not picked here.
  const selectable = rows.filter(row => !row.e.reportId);
  const chosen = selectable.filter(row => selected.includes(row.e.id));
  const selectedIds = chosen.map(row => row.e.id);
  const sendable = chosen.filter(row => editableState(row.e.state));
  const editable = (query.data ?? []).filter(row => editableState(row.e.state));
  const pending = (query.data ?? []).filter(row => row.e.state === "submitted");
  return (
    <>
      <PageHeader
        eyebrow="Out-of-pocket job costs"
        title="My expenses"
        subtitle="Save receipts, gather them on a report and submit it for approval."
        actions={
          <>
            <Button
              variant="outline"
              onClick={() => setReporting({ to: "new", chosen: [] })}
            >
              <FilePlus2 className="size-4" />
              New report
            </Button>
            <Button onClick={() => setEditing("new")}>
              <Plus className="size-4" />
              Add expense
            </Button>
          </>
        }
      />
      <div className="px-6 pt-2">
        <TabStrip
          active={tab}
          onSelect={key =>
            navigate(
              key === "reports" ? "/expenses?tab=reports" : "/expenses",
              {
                replace: true,
              }
            )
          }
          tabs={[
            { key: "expenses", label: "Expenses" },
            { key: "reports", label: "Reports" },
          ]}
        />
      </div>
      {tab === "reports" ? (
        <div className="p-6">
          <ReportsList onNew={() => setReporting({ to: "new", chosen: [] })} />
        </div>
      ) : (
        <div className="space-y-4 p-6">
          <div className="grid gap-3 sm:grid-cols-3">
            <Kpi
              label="Ready to submit"
              value={fmtMoney(editable.reduce((n, row) => n + row.e.amount, 0))}
              sub={`${editable.length} saved / rejected expenses`}
            />
            <Kpi
              label="Awaiting approval"
              value={fmtMoney(pending.reduce((n, row) => n + row.e.amount, 0))}
              tone="amber"
              sub={`${pending.length} submitted expenses`}
            />
            <Kpi
              label="Total expenses"
              value={fmtMoney(
                (query.data ?? []).reduce((n, row) => n + row.e.amount, 0)
              )}
              sub="Latest 500 records"
            />
          </div>
          <Panel
            title="Expense register"
            actions={
              <>
                <div className="w-36">
                  <SimpleSelect
                    value={filter}
                    onChange={setFilter}
                    options={{
                      all: "All states",
                      saved: "Saved",
                      submitted: "Submitted",
                      approved: "Approved",
                      rejected: "Rejected",
                      invoiced: "Invoiced",
                    }}
                  />
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!chosen.length}
                  onClick={() => setReporting({ to: "open", chosen })}
                >
                  <FilePlus2 className="size-3.5" />
                  Add to report
                </Button>
                <Button
                  size="sm"
                  disabled={!sendable.length || submit.isPending}
                  onClick={() =>
                    submit.mutate({ ids: sendable.map(row => row.e.id) })
                  }
                >
                  <Send className="size-3.5" />
                  Submit {sendable.length || "selected"}
                </Button>
              </>
            }
          >
            {query.isLoading ? (
              <Loading />
            ) : query.error ? (
              <ErrorState error={query.error} />
            ) : !rows.length ? (
              <EmptyState
                title="No expenses in this view."
                body="Add a job expense and attach its receipt."
              />
            ) : (
              <div className="overflow-x-auto">
                <CardTable className="min-w-[1050px]">
                  <thead>
                    <tr>
                      <th>
                        <Checkbox
                          aria-label="Select all expenses not on a report"
                          checked={
                            selectable.length > 0 &&
                            selectedIds.length === selectable.length
                          }
                          onCheckedChange={checked =>
                            setSelected(
                              checked ? selectable.map(row => row.e.id) : []
                            )
                          }
                        />
                      </th>
                      <th>Code</th>
                      <th>Date</th>
                      <th>Job</th>
                      <th>Vendor / description</th>
                      <th className="right">Amount</th>
                      <th>Bill / cost</th>
                      <th>Receipt</th>
                      <th>Report</th>
                      <th>State</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(row => (
                      <tr
                        key={row.e.id}
                        className={
                          selectedIds.includes(row.e.id) ? "is-selected" : ""
                        }
                        onClick={() => setEditing(row)}
                      >
                        <td onClick={event => event.stopPropagation()}>
                          <Checkbox
                            aria-label={`Select expense ${row.e.id}`}
                            disabled={!!row.e.reportId}
                            checked={selectedIds.includes(row.e.id)}
                            onCheckedChange={checked =>
                              setSelected(
                                checked
                                  ? [...selected, row.e.id]
                                  : selected.filter(id => id !== row.e.id)
                              )
                            }
                          />
                        </td>
                        <td>{row.codeName ?? "Uncoded"}</td>
                        <td className="num whitespace-nowrap">
                          {fmtDate(row.e.expenseDate)}
                        </td>
                        <td>
                          <span className="num font-semibold">
                            {row.projectCode}
                          </span>
                          <div className="text-xs text-muted-foreground">
                            {row.projectName}
                          </div>
                        </td>
                        <td>
                          <button
                            type="button"
                            className="text-left font-medium hover:underline"
                            onClick={() => setEditing(row)}
                          >
                            {row.e.vendor ?? "—"}
                          </button>
                          <div className="max-w-72 truncate text-xs text-muted-foreground">
                            {row.e.description}
                          </div>
                        </td>
                        <td className="right num">
                          {fmtMoney(row.e.amount, { cents: true })}
                        </td>
                        <td className="text-xs">
                          {row.e.billable ? "Billable" : "Non-billable"}
                          <div>
                            {row.e.costable ? "Costable" : "Non-costable"}
                          </div>
                        </td>
                        <td>
                          {row.e.receiptUrl ? (
                            <a
                              href={row.e.receiptUrl}
                              target={FILE_TAB}
                              onClick={event => event.stopPropagation()}
                              className="inline-flex items-center gap-1 text-[var(--ks-blue)]"
                            >
                              View
                              <ExternalLink className="size-3" />
                            </a>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td onClick={event => event.stopPropagation()}>
                          {row.e.reportId ? (
                            <Link
                              href={`/expenses/reports/${row.e.reportId}`}
                              className="num whitespace-nowrap text-[var(--ks-blue)] hover:underline"
                            >
                              {reportNumber(row.e.reportId)}
                            </Link>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td>
                          <EntryState state={row.e.state} />
                          {row.e.rejectReason && (
                            <div className="mt-1 max-w-52 text-xs text-[var(--ks-red-strong)]">
                              {row.e.rejectReason}
                            </div>
                          )}
                        </td>
                        <td onClick={event => event.stopPropagation()}>
                          {editableState(row.e.state) && (
                            <ConfirmButton
                              title="Delete this expense?"
                              confirmLabel="Delete"
                              destructive
                              disabled={remove.isPending}
                              onConfirm={() => remove.mutate({ id: row.e.id })}
                            >
                              <Trash2 className="size-3.5" />
                            </ConfirmButton>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </CardTable>
              </div>
            )}
          </Panel>
        </div>
      )}
      {reporting?.to === "new" && (
        <ReportDrawer
          chosen={reporting.chosen}
          onClose={() => setReporting(null)}
          onSaved={id => navigate(`/expenses/reports/${id}`)}
        />
      )}
      {reporting?.to === "open" && (
        <AddToReportDrawer
          chosen={reporting.chosen}
          onClose={() => setReporting(null)}
          onNew={() => setReporting({ to: "new", chosen: reporting.chosen })}
          onAdded={() => {
            setReporting(null);
            setSelected([]);
          }}
        />
      )}
      {editing && (
        <ExpenseDrawer
          key={editing === "new" ? "new" : editing.e.id}
          row={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            await invalidate();
          }}
        />
      )}
    </>
  );
}
