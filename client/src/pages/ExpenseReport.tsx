import { CardTable } from "@/components/ks/CardTable";
import { ConfirmButton } from "@/components/ks/Controls";
import {
  EmptyState,
  ErrorState,
  Kpi,
  Loading,
  PageHeader,
  Panel,
} from "@/components/ks/Layout";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  ExpenseDrawer,
  type ExpenseRow,
} from "@/features/expenses/ExpenseDrawer";
import {
  exportExpenseReport,
  paymentText,
  type ReportData,
} from "@/features/expenses/exportReport";
import { PaidDrawer, ReportDrawer } from "@/features/expenses/ReportDrawer";
import { ReportState, useExpenseRefresh } from "@/features/expenses/shared";
import {
  EntryState,
  RejectDrawer,
  editableState,
} from "@/features/time/shared";
import { errMsg, fmtDate, fmtDateTime, fmtMoney } from "@/lib/format";
import { FILE_TAB } from "@/lib/links";
import { trpc } from "@/lib/trpc";
import {
  EXPENSE_UNITS,
  isExpenseUnit,
  receiptExpected,
} from "@shared/expenseReports";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ChevronDown,
  ExternalLink,
  FileDown,
  Pencil,
  Plus,
  Send,
  Trash2,
  X,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Link, useLocation } from "wouter";

type Line = ReportData["lines"][number];
const cents = (n: number) => fmtMoney(n, { cents: true });
const asRow = ({ codeName, projectCode, projectName, ...e }: Line) =>
  ({ e, codeName, projectCode, projectName }) as ExpenseRow;

/** One expense report: what is on it, what is owed, and where it stands. */
export default function ExpenseReport({ id }: { id: string }) {
  const valid = /^[1-9]\d*$/.test(id);
  const query = trpc.expenseReports.get.useQuery(
    { id: Number(id) },
    { enabled: valid }
  );
  if (!valid || query.error)
    return (
      <div className="p-6">
        <BackLink />
        <ErrorState
          error={query.error ?? new Error("Expense report not found")}
        />
      </div>
    );
  if (!query.data) return <Loading />;
  return <ReportPage report={query.data} />;
}

const BackLink = () => (
  <Link
    href="/expenses?tab=reports"
    className="inline-flex items-center gap-1 hover:underline"
  >
    <ArrowLeft className="size-3.5" />
    Expense reports
  </Link>
);

function ReportPage({ report }: { report: ReportData }) {
  const [, navigate] = useLocation();
  const refresh = useExpenseRefresh();
  const [editing, setEditing] = useState<Line | "new" | null>(null);
  const [drawer, setDrawer] = useState<"details" | "paid" | null>(null);
  const [rejecting, setRejecting] = useState<Line[] | null>(null);
  const done = (message: string) => ({
    onSuccess: async () => {
      toast.success(message);
      await refresh();
    },
    onError: async (e: unknown) => {
      toast.error(errMsg(e));
      await refresh();
    },
  });
  const submit = trpc.expenseReports.submit.useMutation(
    done(`${report.number} submitted.`)
  );
  const takeOff = trpc.expenseReports.removeExpense.useMutation(
    done("Taken off the report. It is still in your expenses.")
  );
  const undo = trpc.expenseReports.undoPaid.useMutation(
    done("Reimbursement taken back.")
  );
  const remove = trpc.expenseReports.remove.useMutation({
    onSuccess: async () => {
      toast.success("Report deleted. Its expenses are kept.");
      navigate("/expenses?tab=reports");
      await refresh();
    },
    onError: e => toast.error(errMsg(e)),
  });
  const decide = trpc.expenses.decide.useMutation();
  const busy =
    submit.isPending ||
    takeOff.isPending ||
    undo.isPending ||
    remove.isPending ||
    decide.isPending;
  const waiting = report.lines.filter(l => l.canDecide);
  async function decision(
    action: "approve" | "reject",
    lines: Line[],
    reason?: string
  ) {
    try {
      await decide.mutateAsync({
        ids: lines.map(l => l.id),
        action,
        reason,
        seen: lines.map(l => ({ id: l.id, stamp: l.stamp })),
      });
      toast.success(
        action === "approve"
          ? "Expenses approved."
          : "Returned to the employee for correction."
      );
      setRejecting(null);
    } catch (e) {
      toast.error(errMsg(e));
      setRejecting(null);
    }
    await refresh();
  }
  const { totals } = report;
  const missing = report.checks.filter(c => c.kind === "receipt").length;
  return (
    <>
      <PageHeader
        eyebrow={<BackLink />}
        title={
          <>
            <span className="num">{report.number}</span> · {report.title}
          </>
        }
        subtitle={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <ReportState state={report.state} />
            <span>{report.ownerName}</span>
            <span className="num">
              {fmtDate(report.periodStart)} – {fmtDate(report.periodEnd)}
            </span>
            {report.submittedAt && (
              <span>Submitted {fmtDateTime(report.submittedAt)}</span>
            )}
            {report.paidOn && <span>Reimbursed {paymentText(report)}</span>}
          </span>
        }
        actions={
          <>
            <ExportButton report={report} />
            {report.can.edit && (
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => setDrawer("details")}
              >
                <Pencil className="size-4" />
                Edit details
              </Button>
            )}
            {report.can.edit && (
              <ConfirmButton
                variant="default"
                size="default"
                title={`Submit ${report.number} for approval?`}
                body={
                  report.checks.length
                    ? `${report.checks.length} item${report.checks.length === 1 ? "" : "s"} to check ${report.checks.length === 1 ? "is" : "are"} listed on the report. The approver sees the same list.`
                    : "It goes to the project manager of each job. You can change it again only if it is returned."
                }
                confirmLabel="Submit report"
                disabled={busy || !report.lines.length}
                onConfirm={() => submit.mutate({ id: report.id })}
              >
                <Send className="size-4" />
                Submit report
              </ConfirmButton>
            )}
            {waiting.length > 0 && (
              <>
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => setRejecting(waiting)}
                >
                  <X className="size-4" />
                  Reject {waiting.length}
                </Button>
                <Button
                  disabled={busy}
                  onClick={() => decision("approve", waiting)}
                >
                  <Check className="size-4" />
                  Approve {waiting.length}
                </Button>
              </>
            )}
            {report.can.pay &&
              (report.state === "paid" ? (
                <ConfirmButton
                  size="default"
                  title="Take back this reimbursement?"
                  body="The report goes back to approved and the payment date and reference are cleared."
                  confirmLabel="Take back"
                  disabled={busy}
                  onConfirm={() => undo.mutate({ id: report.id })}
                >
                  Undo reimbursement
                </ConfirmButton>
              ) : (
                <Button disabled={busy} onClick={() => setDrawer("paid")}>
                  Mark reimbursed
                </Button>
              ))}
          </>
        }
      />
      <div className="space-y-4 p-6">
        {report.hidden > 0 && (
          <p className="text-[13.5px]">
            {report.hidden} expense{report.hidden === 1 ? " is" : "s are"} on
            jobs you do not review. The figures below leave{" "}
            {report.hidden === 1 ? "it" : "them"} out.
          </p>
        )}
        {report.purpose && (
          <p className="max-w-3xl whitespace-pre-wrap text-[14px]">
            {report.purpose}
          </p>
        )}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Kpi
            label="Total expenses"
            value={cents(totals.total)}
            sub={`${report.lines.length} expense${report.lines.length === 1 ? "" : "s"}`}
          />
          <Kpi
            label="On company card"
            value={cents(totals.company)}
            sub="Not paid back"
          />
          <Kpi
            label="Cash advance"
            value={cents(totals.advance)}
            sub="Already received"
          />
          <Kpi
            label={totals.due < 0 ? "Owed to company" : "Due to employee"}
            value={cents(Math.abs(totals.due))}
            sub={
              missing
                ? `${missing} without a receipt`
                : "Own money less advance"
            }
          />
        </div>
        <Panel
          title="Expenses on this report"
          actions={
            report.can.edit && (
              <Button size="sm" onClick={() => setEditing("new")}>
                <Plus className="size-3.5" />
                Add expense
              </Button>
            )
          }
        >
          {!report.lines.length ? (
            <EmptyState
              title="No expenses on this report."
              body="Add one here, or select saved expenses in your expense register and add them to this report."
            />
          ) : (
            <div className="overflow-x-auto">
              <CardTable className="min-w-[860px]">
                <thead>
                  <tr>
                    <th>Vendor / description</th>
                    <th>Date</th>
                    <th>Job</th>
                    <th>Code</th>
                    <th>Receipt</th>
                    <th className="right">Amount</th>
                    <th>State</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {report.lines.map(l => (
                    <LineRow
                      key={l.id}
                      line={l}
                      checks={report.checks.filter(c => c.lineId === l.id)}
                      onOpen={report.can.edit ? () => setEditing(l) : undefined}
                      actions={
                        <div className="flex justify-end gap-2">
                          {report.can.edit &&
                            (!report.submittedAt || editableState(l.state)) && (
                              <>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={busy}
                                  aria-label={`Edit ${l.vendor || l.description || "expense"}`}
                                  onClick={() => setEditing(l)}
                                >
                                  <Pencil className="size-3.5" />
                                </Button>
                                <ConfirmButton
                                  title="Take this expense off the report?"
                                  body="It stays in your expenses."
                                  confirmLabel="Take off"
                                  disabled={busy}
                                  onConfirm={() =>
                                    takeOff.mutate({
                                      id: report.id,
                                      expenseId: l.id,
                                    })
                                  }
                                >
                                  <X className="size-3.5" />
                                </ConfirmButton>
                              </>
                            )}
                          {l.canDecide && waiting.length > 1 && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busy}
                              onClick={() => setRejecting([l])}
                            >
                              Reject
                            </Button>
                          )}
                        </div>
                      }
                    />
                  ))}
                </tbody>
              </CardTable>
            </div>
          )}
        </Panel>
        {report.can.remove && (
          <ConfirmButton
            title={`Delete ${report.number}?`}
            body="Only the report is deleted. Its expenses stay in your register."
            confirmLabel="Delete report"
            destructive
            disabled={busy}
            onConfirm={() => remove.mutate({ id: report.id })}
          >
            <Trash2 className="size-3.5" />
            Delete report
          </ConfirmButton>
        )}
      </div>
      {editing && (
        <ExpenseDrawer
          key={editing === "new" ? "new" : editing.id}
          row={editing === "new" ? null : asRow(editing)}
          report={{
            id: report.id,
            number: report.number,
            // Most reports are for one job: start the next expense there.
            projectId: report.lines.at(-1)?.projectId,
          }}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            await refresh();
          }}
        />
      )}
      {drawer === "details" && (
        <ReportDrawer
          report={report}
          onClose={() => setDrawer(null)}
          onSaved={() => setDrawer(null)}
        />
      )}
      {drawer === "paid" && (
        <PaidDrawer report={report} onClose={() => setDrawer(null)} />
      )}
      {rejecting && (
        <RejectDrawer
          open
          count={rejecting.length}
          busy={decide.isPending}
          onClose={() => setRejecting(null)}
          onReject={reason => decision("reject", rejecting, reason)}
        />
      )}
    </>
  );
}

function LineRow({
  line: l,
  checks,
  onOpen,
  actions,
}: {
  line: Line;
  checks: ReportData["checks"];
  onOpen?: () => void;
  actions: React.ReactNode;
}) {
  const name = l.vendor || l.description || l.codeName || "Expense";
  return (
    <tr>
      <td>
        {onOpen ? (
          <button
            type="button"
            className="text-left font-medium hover:underline"
            onClick={onOpen}
          >
            {name}
          </button>
        ) : (
          <span className="font-medium">{name}</span>
        )}
        {isExpenseUnit(l.unit) && l.quantity && (
          <div className="num text-xs font-normal text-muted-foreground">
            {l.quantity.toLocaleString()}{" "}
            {l.quantity === 1
              ? EXPENSE_UNITS[l.unit].one
              : EXPENSE_UNITS[l.unit].many}{" "}
            at ${l.unitRate}
          </div>
        )}
        {l.vendor && l.description && (
          <div className="max-w-80 whitespace-pre-wrap text-xs font-normal text-muted-foreground">
            {l.description}
          </div>
        )}
        {checks.map(c => (
          <div
            key={c.kind}
            className="mt-1 flex items-start gap-1 text-xs font-normal text-[var(--ks-red-strong)]"
          >
            <AlertTriangle className="mt-0.5 size-3 shrink-0" />
            {c.text}
          </div>
        ))}
      </td>
      <td className="num whitespace-nowrap">{fmtDate(l.expenseDate)}</td>
      <td>
        <span className="num font-semibold">{l.projectCode}</span>
        <div className="text-xs text-muted-foreground">{l.projectName}</div>
      </td>
      <td>
        {l.codeName ?? "Uncoded"}
        <div className="text-xs text-muted-foreground">
          {l.paidWith === "company" ? "Company card" : "Own money"}
        </div>
      </td>
      <td>
        {l.receiptUrl ? (
          <a
            href={l.receiptUrl}
            target={FILE_TAB}
            className="inline-flex items-center gap-1 text-[var(--ks-blue)]"
          >
            View
            <ExternalLink className="size-3" />
          </a>
        ) : receiptExpected(l) ? (
          "Missing"
        ) : (
          "—"
        )}
      </td>
      <td className="right num">{cents(l.amount)}</td>
      <td>
        <EntryState state={l.state} />
        {l.rejectReason && (
          <div className="mt-1 max-w-52 text-xs text-[var(--ks-red-strong)]">
            {l.rejectReason}
          </div>
        )}
      </td>
      <td className="right">{actions}</td>
    </tr>
  );
}

function ExportButton({ report }: { report: ReportData }) {
  const company = trpc.company.profile.useQuery(undefined, {
    staleTime: 300_000,
  });
  const [progress, setProgress] = useState<string | null>(null);
  const receipts = report.lines.filter(l => l.receiptUrl).length;
  async function run(withReceipts: boolean) {
    if (!company.data) return;
    setProgress("Preparing PDF…");
    try {
      const { unreadable } = await exportExpenseReport(
        report,
        company.data,
        withReceipts,
        (done, of) => setProgress(`Receipt ${done + 1} of ${of}…`)
      );
      if (unreadable)
        toast.warning(
          `PDF saved, but ${unreadable} receipt${unreadable === 1 ? "" : "s"} could not be placed in it. Attach ${unreadable === 1 ? "it" : "them"} separately.`
        );
      else toast.success("PDF saved to your downloads.");
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setProgress(null);
    }
  }
  const disabled = !!progress || !company.data || !report.lines.length;
  const label = (
    <>
      <FileDown className="size-4" />
      {progress ?? "Export PDF"}
    </>
  );
  if (!receipts)
    return (
      <Button variant="outline" disabled={disabled} onClick={() => run(false)}>
        {label}
      </Button>
    );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" disabled={disabled}>
          {label}
          <ChevronDown className="size-3.5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => void run(true)}>
          With {receipts} receipt{receipts === 1 ? "" : "s"} attached
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void run(false)}>
          Report only
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
