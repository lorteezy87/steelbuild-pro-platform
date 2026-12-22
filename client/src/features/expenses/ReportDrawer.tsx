import {
  DateInput,
  NumberInput,
  RecordDrawer,
  SimpleSelect,
} from "@/components/ks/Controls";
import { Field } from "@/components/ks/Layout";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { errMsg, fmtMoney } from "@/lib/format";
import { useRefData } from "@/lib/ref";
import { trpc } from "@/lib/trpc";
import {
  PAID_METHODS,
  reportNumber,
  sumMoney,
  type PaidMethod,
} from "@shared/expenseReports";
import { useState } from "react";
import { toast } from "sonner";
import type { ExpenseRow } from "./ExpenseDrawer";
import type { ReportData } from "./exportReport";
import { useExpenseRefresh } from "./shared";

/** Starts a report, from chosen expenses or from what is loose in its dates, or edits an open one. */
export function ReportDrawer({
  report,
  chosen = [],
  onClose,
  onSaved,
}: {
  report?: ReportData;
  chosen?: ExpenseRow[];
  onClose: () => void;
  onSaved: (id: number) => void;
}) {
  const { today } = useRefData();
  const refresh = useExpenseRefresh();
  const mine = trpc.expenses.mine.useQuery(undefined, {
    enabled: !report && !chosen.length,
  });
  const dates = chosen.map(r => r.e.expenseDate).sort();
  const [title, setTitle] = useState(report?.title ?? "");
  const [purpose, setPurpose] = useState(report?.purpose ?? "");
  const [from, setFrom] = useState<string | null>(
    report?.periodStart ?? dates[0] ?? `${today.slice(0, 8)}01`
  );
  const [to, setTo] = useState<string | null>(
    report?.periodEnd ?? dates.at(-1) ?? today
  );
  const [advance, setAdvance] = useState<number | null>(
    report?.advance || null
  );
  const [gather, setGather] = useState(true);
  const save = trpc.expenseReports.save.useMutation();
  const backwards = !!from && !!to && to < from;
  const loose = (mine.data ?? []).filter(
    r =>
      !r.e.reportId &&
      (r.e.state === "saved" || r.e.state === "rejected") &&
      !!from &&
      !!to &&
      r.e.expenseDate >= from &&
      r.e.expenseDate <= to
  );
  const adding = chosen.length ? chosen : gather && !report ? loose : [];
  async function persist() {
    if (!from || !to) return;
    try {
      const { id } = await save.mutateAsync({
        id: report?.id,
        title,
        purpose: purpose || null,
        periodStart: from,
        periodEnd: to,
        advance: advance ?? 0,
        expenseIds: adding.map(r => r.e.id),
      });
      await refresh();
      toast.success(report ? "Report saved." : `${reportNumber(id)} started.`);
      onSaved(id);
    } catch (error) {
      toast.error(errMsg(error));
    }
  }
  const total = (rows: ExpenseRow[]) =>
    fmtMoney(sumMoney(rows.map(r => r.e.amount)), { cents: true });
  return (
    <RecordDrawer
      open
      onOpenChange={open => !open && !save.isPending && onClose()}
      eyebrow={report?.number ?? "Expense reports"}
      title={report ? "Edit report details" : "New expense report"}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="outline" disabled={save.isPending} onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={
              save.isPending ||
              !title.trim() ||
              !from ||
              !to ||
              backwards ||
              (!report && !chosen.length && mine.isLoading)
            }
            onClick={persist}
          >
            {save.isPending
              ? "Saving…"
              : report
                ? "Save details"
                : "Create report"}
          </Button>
        </div>
      }
    >
      <fieldset disabled={save.isPending} className="grid gap-4 sm:grid-cols-2">
        <Field label="Title" className="sm:col-span-2">
          <Input
            value={title}
            maxLength={160}
            autoFocus
            placeholder="CAMI site week, Dec 7 to 13"
            onChange={e => setTitle(e.target.value)}
          />
        </Field>
        <Field label="From">
          <DateInput value={from} onChange={setFrom} />
        </Field>
        <Field label="To">
          <DateInput value={to} onChange={setTo} />
        </Field>
        {backwards && (
          <p className="text-xs text-[var(--ks-red-strong)] sm:col-span-2">
            The end date is before the start date.
          </p>
        )}
        <Field label="Business purpose" className="sm:col-span-2">
          <Textarea
            value={purpose}
            maxLength={500}
            rows={3}
            onChange={e => setPurpose(e.target.value)}
          />
        </Field>
        <Field label="Cash advance received ($)">
          <NumberInput value={advance} min={0} onChange={setAdvance} />
        </Field>
        {!report &&
          (chosen.length ? (
            <p className="text-[13.5px] sm:col-span-2">
              {chosen.length} selected expense{chosen.length === 1 ? "" : "s"},{" "}
              {total(chosen)}, will go on this report.
            </p>
          ) : loose.length ? (
            <label className="flex items-start gap-2 text-[13.5px] sm:col-span-2">
              <Checkbox
                className="mt-0.5"
                checked={gather}
                onCheckedChange={v => setGather(v === true)}
              />
              <span>
                Add my {loose.length} unsubmitted expense
                {loose.length === 1 ? "" : "s"} from these dates ({total(loose)}
                )
              </span>
            </label>
          ) : (
            <p className="text-[13.5px] text-muted-foreground sm:col-span-2">
              No unsubmitted expenses in these dates. You can add them after the
              report is created.
            </p>
          ))}
      </fieldset>
    </RecordDrawer>
  );
}

/** Puts chosen expenses on a report that is already started. */
export function AddToReportDrawer({
  chosen,
  onClose,
  onAdded,
  onNew,
}: {
  chosen: ExpenseRow[];
  onClose: () => void;
  onAdded: () => void;
  onNew: () => void;
}) {
  const reports = trpc.expenseReports.mine.useQuery();
  const refresh = useExpenseRefresh();
  const open = (reports.data ?? []).filter(
    r => r.state === "draft" || r.state === "returned"
  );
  const [id, setId] = useState<string | null>(null);
  const picked = id ?? (open[0] ? String(open[0].id) : null);
  const add = trpc.expenseReports.addExpenses.useMutation({
    onSuccess: async () => {
      await refresh();
      toast.success(`Added to ${reportNumber(Number(picked))}.`);
      onAdded();
    },
    onError: e => toast.error(errMsg(e)),
  });
  return (
    <RecordDrawer
      open
      onOpenChange={o => !o && !add.isPending && onClose()}
      eyebrow="Expense reports"
      title={`Add ${chosen.length} expense${chosen.length === 1 ? "" : "s"} to a report`}
      width={480}
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" disabled={add.isPending} onClick={onNew}>
            Start a new report
          </Button>
          <Button
            disabled={!picked || add.isPending}
            onClick={() =>
              add.mutate({
                id: Number(picked),
                expenseIds: chosen.map(r => r.e.id),
              })
            }
          >
            Add to report
          </Button>
        </div>
      }
    >
      <Field label="Report">
        <SimpleSelect
          value={picked}
          onChange={setId}
          placeholder={reports.isLoading ? "Loading…" : "No open reports"}
          disabled={!open.length}
          options={open.map(r => ({
            value: String(r.id),
            label: `${r.number} · ${r.title}`,
          }))}
        />
      </Field>
    </RecordDrawer>
  );
}

/** Records that the person was paid back. It moves no money. */
export function PaidDrawer({
  report,
  onClose,
}: {
  report: { id: number; number: string; totals: { due: number } };
  onClose: () => void;
}) {
  const { today } = useRefData();
  const refresh = useExpenseRefresh();
  const [paidOn, setPaidOn] = useState<string | null>(today);
  const [method, setMethod] = useState<PaidMethod | null>("payroll");
  const [ref, setRef] = useState("");
  const pay = trpc.expenseReports.markPaid.useMutation({
    onSuccess: async () => {
      await refresh();
      toast.success(`${report.number} marked reimbursed.`);
      onClose();
    },
    onError: e => toast.error(errMsg(e)),
  });
  return (
    <RecordDrawer
      open
      onOpenChange={o => !o && !pay.isPending && onClose()}
      eyebrow={report.number}
      title="Mark reimbursed"
      width={480}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="outline" disabled={pay.isPending} onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!paidOn || !method || pay.isPending}
            onClick={() =>
              paidOn &&
              method &&
              pay.mutate({ id: report.id, paidOn, method, ref: ref || null })
            }
          >
            Mark reimbursed
          </Button>
        </div>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <p className="text-[13.5px] sm:col-span-2">
          {report.totals.due < 0
            ? `${fmtMoney(-report.totals.due, { cents: true })} is owed to the company.`
            : `${fmtMoney(report.totals.due, { cents: true })} is due to the employee.`}{" "}
          This records the payment. It does not send money.
        </p>
        <Field label="Date paid">
          <DateInput value={paidOn} onChange={setPaidOn} />
        </Field>
        <Field label="Paid by">
          <SimpleSelect
            value={method}
            onChange={setMethod}
            options={PAID_METHODS}
          />
        </Field>
        <Field label="Check or payroll reference" className="sm:col-span-2">
          <Input
            value={ref}
            maxLength={80}
            onChange={e => setRef(e.target.value)}
          />
        </Field>
      </div>
    </RecordDrawer>
  );
}
