import { FILE_TAB } from "@/lib/links";
import {
  DateInput,
  NumberInput,
  RecordDrawer,
  SimpleSelect,
} from "@/components/ks/Controls";
import { ErrorState, Field } from "@/components/ks/Layout";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { photoForLog } from "@/features/logs/photoFile";
import { EntryState, editableState } from "@/features/time/shared";
import {
  errMsg,
  fileToBase64,
  fmtDate,
  fmtMoney,
  weekStart,
} from "@/lib/format";
import { useRefData, type RouterOutputs } from "@/lib/ref";
import { trpc } from "@/lib/trpc";
import {
  EXPENSE_UNITS,
  isExpenseUnit,
  receiptExpected,
  unitAmount,
} from "@shared/expenseReports";
import { ExternalLink } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

export type ExpenseRow = RouterOutputs["expenses"]["mine"][number];

const MAX_RECEIPT = 10 * 1024 * 1024;
const isPhoto = (file: File) => file.type.startsWith("image/");

/** A phone photo is shrunk and turned upright; a PDF is sent as it is. */
async function receiptUpload(file: File) {
  if (isPhoto(file))
    try {
      const { fileName, mimeType, base64 } = await photoForLog(file);
      return { fileName, mimeType, base64 };
    } catch {
      // A picture this browser cannot open is kept as it came.
    }
  if (file.size > MAX_RECEIPT)
    throw new Error("Receipt must be 10 MB or smaller.");
  return {
    fileName: file.name,
    mimeType: file.type || "application/octet-stream",
    base64: await fileToBase64(file),
  };
}

export function ExpenseDrawer({
  row,
  report,
  onClose,
  onSaved,
}: {
  row: ExpenseRow | null;
  /** A new expense goes straight on this report. */
  report?: { id: number; number: string; projectId?: number };
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { today, ref } = useRefData();
  const jobs = trpc.time.week.useQuery({ weekStart: weekStart(today) });
  const [project, setProject] = useState<string | null>(
    row
      ? String(row.e.projectId)
      : report?.projectId
        ? String(report.projectId)
        : null
  );
  const [code, setCode] = useState<string | null>(
    row?.e.expenseCodeId ? String(row.e.expenseCodeId) : null
  );
  const [date, setDate] = useState<string | null>(row?.e.expenseDate ?? today);
  const [vendor, setVendor] = useState(row?.e.vendor ?? "");
  const [description, setDescription] = useState(row?.e.description ?? "");
  const [amount, setAmount] = useState<number | null>(row?.e.amount ?? null);
  const [billable, setBillable] = useState(row?.e.billable ?? true);
  const [costable, setCostable] = useState(row?.e.costable ?? true);
  const [quantity, setQuantity] = useState<number | null>(
    row?.e.quantity ?? null
  );
  const [ownRate, setOwnRate] = useState<number | null>(
    row?.e.unitRate ?? null
  );
  const [company, setCompany] = useState(row?.e.paidWith === "company");
  const [noReceipt, setNoReceipt] = useState(row?.e.noReceiptReason ?? "");
  const [receipt, setReceipt] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const locked = !!row && !editableState(row.e.state);
  const save = trpc.expenses.save.useMutation();
  const definition = ref?.expenseCodes.find(c => c.id === Number(code));
  // An expense entered in dollars before its code counted miles or days stays in dollars.
  const inDollars =
    !!row && row.e.unit === null && row.e.expenseCodeId === Number(code);
  const unit =
    definition && isExpenseUnit(definition.unit) && !inDollars
      ? definition.unit
      : null;
  // The server decides the same way: a saved line keeps the rate it was entered at.
  const fixedRate =
    definition?.rate != null
      ? row?.e.expenseCodeId === definition.id && row.e.unit === unit
        ? (row.e.unitRate ?? definition.rate)
        : definition.rate
      : null;
  const rate = fixedRate ?? ownRate;
  const dollars = unit
    ? quantity && rate
      ? unitAmount(quantity, rate)
      : null
    : amount;
  const wantsReceipt =
    receiptExpected({
      unit,
      amount: dollars ?? 0,
      codeName: definition?.name ?? null,
    }) &&
    !receipt &&
    !row?.e.receiptUrl;
  const jobOptions = (jobs.data?.projects ?? []).map(job => ({
    value: String(job.id),
    label: `${job.code ?? ""} · ${job.name}`,
  }));
  if (row && !jobOptions.some(job => job.value === String(row.e.projectId)))
    jobOptions.push({
      value: String(row.e.projectId),
      label: `${row.projectCode ?? ""} · ${row.projectName}`,
    });
  async function persist() {
    if (!project || !date || !dollars || dollars <= 0 || locked) return;
    setBusy(true);
    try {
      const upload = receipt ? await receiptUpload(receipt) : undefined;
      await save.mutateAsync({
        id: row?.e.id,
        projectId: Number(project),
        expenseCodeId: code ? Number(code) : null,
        expenseDate: date,
        vendor: vendor || null,
        description: description || null,
        ...(unit ? { quantity, unitRate: rate } : { amount: dollars }),
        paidWith: company ? "company" : "personal",
        noReceiptReason: wantsReceipt ? noReceipt.trim() || null : null,
        reportId: row ? undefined : report?.id,
        billable,
        costable,
        receipt: upload,
      });
      toast.success("Expense saved.");
      await onSaved();
    } catch (error) {
      toast.error(errMsg(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <RecordDrawer
      open
      onOpenChange={open => !open && !busy && onClose()}
      eyebrow={report ? report.number : "My expenses"}
      title={row ? `Expense · ${fmtDate(row.e.expenseDate)}` : "Add expense"}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {locked ? "Close" : "Cancel"}
          </Button>
          {!locked && (
            <Button
              disabled={
                busy ||
                !project ||
                !date ||
                !dollars ||
                dollars <= 0 ||
                dollars > 10000000
              }
              onClick={persist}
            >
              {busy ? "Saving…" : "Save expense"}
            </Button>
          )}
        </div>
      }
    >
      {row && (
        <div className="mb-4">
          <EntryState state={row.e.state} />
          {row.e.rejectReason && (
            <div className="mt-2 border bg-[var(--ks-red-soft)] p-3 text-[var(--ks-red-strong)]">
              {row.e.rejectReason}
            </div>
          )}
          {locked && (
            <p className="mt-2 text-xs text-muted-foreground">
              Submitted, approved and invoiced expenses are locked.
            </p>
          )}
        </div>
      )}
      {jobs.error && <ErrorState error={jobs.error} />}
      <fieldset disabled={locked || busy} className="grid gap-4 sm:grid-cols-2">
        <Field label="Job" className="sm:col-span-2">
          <SimpleSelect
            value={project}
            onChange={setProject}
            options={jobOptions}
            disabled={locked || busy}
          />
        </Field>
        <Field label="Expense code">
          <SimpleSelect
            value={code}
            allowNone
            disabled={locked || busy}
            onChange={value => {
              setCode(value);
              const definition = ref?.expenseCodes.find(
                code => code.id === Number(value)
              );
              if (definition) {
                setBillable(definition.billable);
                setCostable(definition.costable);
              }
            }}
            options={(ref?.expenseCodes ?? [])
              .filter(code => code.isActive || code.id === row?.e.expenseCodeId)
              .map(code => ({ value: String(code.id), label: code.name }))}
          />
        </Field>
        <Field label="Date">
          <DateInput
            value={date}
            onChange={setDate}
            disabled={locked || busy}
          />
        </Field>
        <Field label="Vendor">
          <Input
            value={vendor}
            maxLength={200}
            onChange={event => setVendor(event.target.value)}
          />
        </Field>
        {unit ? (
          <>
            <Field label={unit === "mile" ? "Miles" : "Days"}>
              <NumberInput
                value={quantity}
                min={0}
                onChange={setQuantity}
                disabled={locked || busy}
              />
            </Field>
            {fixedRate == null && (
              <Field label={EXPENSE_UNITS[unit].rate}>
                <NumberInput
                  value={ownRate}
                  min={0}
                  onChange={setOwnRate}
                  disabled={locked || busy}
                />
              </Field>
            )}
            <div className="self-end pb-2 text-[13.5px]" aria-live="polite">
              <span className="num font-semibold">
                {fmtMoney(dollars ?? 0, { cents: true })}
              </span>
              {fixedRate != null && (
                <span className="text-muted-foreground">
                  {" "}
                  at ${fixedRate} per {EXPENSE_UNITS[unit].one}
                </span>
              )}
            </div>
          </>
        ) : (
          <Field label="Amount ($)">
            <NumberInput
              value={amount}
              min={0.01}
              step="0.01"
              onChange={setAmount}
              disabled={locked || busy}
            />
          </Field>
        )}
        <Field label="Paid with">
          <SimpleSelect
            value={company ? "company" : "personal"}
            onChange={v => setCompany(v === "company")}
            disabled={locked || busy}
            options={{
              personal: "My own money",
              company: "Company card",
            }}
          />
        </Field>
        <Field label="Description" className="sm:col-span-2">
          <Textarea
            value={description}
            maxLength={500}
            rows={3}
            onChange={event => setDescription(event.target.value)}
          />
        </Field>
        <label className="flex items-center gap-2">
          <Checkbox
            checked={billable}
            disabled={locked || busy}
            onCheckedChange={value => setBillable(value === true)}
          />
          Billable
        </label>
        <label className="flex items-center gap-2">
          <Checkbox
            checked={costable}
            disabled={locked || busy}
            onCheckedChange={value => setCostable(value === true)}
          />
          Costable
        </label>
        {!locked && (
          <Field label="Receipt photo or PDF" className="sm:col-span-2">
            <Input
              type="file"
              aria-label="Receipt photo or PDF"
              accept="image/*,application/pdf"
              onChange={event => {
                const file = event.target.files?.[0] ?? null;
                // Photos are shrunk before they are sent; other files go as they are.
                if (file && !isPhoto(file) && file.size > MAX_RECEIPT) {
                  toast.error("Receipt must be 10 MB or smaller.");
                  event.target.value = "";
                  return;
                }
                setReceipt(file);
              }}
            />
            <div className="mt-1 text-xs text-muted-foreground">
              {receipt
                ? receipt.name
                : row?.e.receiptUrl
                  ? "The receipt on file is kept unless you replace it."
                  : "A PDF can be up to 10 MB."}
            </div>
          </Field>
        )}
        {wantsReceipt && (dollars ?? 0) > 0 && (
          <Field label="Reason for no receipt" className="sm:col-span-2">
            <Input
              value={noReceipt}
              maxLength={300}
              onChange={event => setNoReceipt(event.target.value)}
            />
          </Field>
        )}
      </fieldset>
      {row?.e.receiptUrl && (
        <a
          className="mt-4 inline-flex items-center gap-1 text-[var(--ks-blue)]"
          href={row.e.receiptUrl}
          target={FILE_TAB}
        >
          Open receipt
          <ExternalLink className="size-3" />
        </a>
      )}
    </RecordDrawer>
  );
}
