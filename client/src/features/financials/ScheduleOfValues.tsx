import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  ConfirmButton,
  DateInput,
  NumberInput,
} from "@/components/ks/Controls";
import { EmptyState, ErrorState, Loading, Panel } from "@/components/ks/Layout";
import { Pill } from "@/components/ks/Status";
import { trpc } from "@/lib/trpc";
import {
  computePayApp,
  parsePastedSovLines,
  thisPeriodForPercent,
  type ContinuationTotals,
  type PayAppSheet,
  type SovSection,
} from "@shared/payApp";
import { Download, Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

/** Whole dollars, as on a pay application ("amounts are stated to the nearest dollar"). */
const usd = (value: number | null | undefined) =>
  value == null || !Number.isFinite(value)
    ? "—"
    : value.toLocaleString("en-US", {
        style: "currency",
        currency: "USD",
        maximumFractionDigits: 0,
      });
const pct = (value: number | null | undefined) =>
  value == null || !Number.isFinite(value)
    ? "—"
    : `${Math.round(value * 100)}%`;
const SECTION_LABEL: Record<SovSection, string> = {
  base: "Base contract",
  change_order: "Change orders",
};
const today = () => new Date().toLocaleDateString("en-CA");

type LineDraft = {
  id?: number;
  section: SovSection;
  itemNo: number | null;
  description: string;
  scheduledValue: number | null;
};

export function ScheduleOfValues({ projectId }: { projectId: number }) {
  const utils = trpc.useUtils();
  const query = trpc.sov.get.useQuery({ projectId });
  const refresh = () => void utils.sov.invalidate();
  const onError = (error: { message: string }) =>
    void toast.error(error.message);
  const [draft, setDraft] = useState<LineDraft | null>(null);
  const [pasting, setPasting] = useState<{
    section: SovSection;
    text: string;
  } | null>(null);
  const [openApp, setOpenApp] = useState<number | null>(null);
  const [periodTo, setPeriodTo] = useState<string | null>(null);

  const saveLine = trpc.sov.saveLine.useMutation({
    onSuccess: () => {
      setDraft(null);
      refresh();
    },
    onError,
  });
  const addLines = trpc.sov.addLines.useMutation({
    onSuccess: result => {
      setPasting(null);
      refresh();
      toast.success(`${result.added} line(s) added.`);
    },
    onError,
  });
  const deleteLine = trpc.sov.deleteLine.useMutation({
    onSuccess: refresh,
    onError,
  });
  const createApp = trpc.sov.createApp.useMutation({
    onSuccess: result => {
      setOpenApp(result.id);
      setPeriodTo(null);
      refresh();
    },
    onError,
  });

  if (query.isLoading) return <Loading label="Loading schedule of values…" />;
  if (query.error) return <ErrorState error={query.error} />;
  const data = query.data;
  if (!data) return null;
  const { canEdit } = data;
  const pasted = pasting ? parsePastedSovLines(pasting.text) : null;
  const contractGap = Math.round(data.totals.base - data.contractValue);
  const sections = (["base", "change_order"] as const).map(section => ({
    section,
    lines: data.lines.filter(line => line.section === section),
  }));
  const subtotal = (lines: typeof data.lines) => ({
    scheduled: lines.reduce((total, line) => total + line.scheduledValue, 0),
    billed: lines.reduce((total, line) => total + line.billedToDate, 0),
  });
  const submitDraft = () => {
    if (!draft || !draft.description.trim() || draft.scheduledValue == null)
      return void toast.error("Enter a description and a scheduled value.");
    saveLine.mutate({
      projectId,
      id: draft.id,
      section: draft.section,
      itemNo: draft.itemNo ?? undefined,
      description: draft.description.trim(),
      scheduledValue: draft.scheduledValue,
    });
  };

  const editor = draft && (
    <tr>
      <td>
        <NumberInput
          value={draft.itemNo}
          onChange={itemNo => setDraft({ ...draft, itemNo })}
          className="w-16"
          placeholder="auto"
          min={1}
        />
      </td>
      <td>
        <div className="flex gap-2">
          <select
            aria-label="Section"
            className="h-9 border border-[var(--ks-rule)] bg-[var(--ks-paper)] px-2 text-sm"
            value={draft.section}
            onChange={event =>
              setDraft({ ...draft, section: event.target.value as SovSection })
            }
          >
            <option value="base">Base contract</option>
            <option value="change_order">Change order</option>
          </select>
          <Input
            autoFocus
            aria-label="Description of work"
            placeholder="Description of work"
            value={draft.description}
            maxLength={300}
            onChange={event =>
              setDraft({ ...draft, description: event.target.value })
            }
            onKeyDown={event => {
              if (event.key === "Enter") submitDraft();
            }}
          />
        </div>
      </td>
      <td className="right">
        <NumberInput
          value={draft.scheduledValue}
          onChange={scheduledValue => setDraft({ ...draft, scheduledValue })}
          className="w-32 text-right"
          placeholder="0"
          min={0}
        />
      </td>
      <td colSpan={3} />
      <td className="right whitespace-nowrap">
        <Button size="sm" disabled={saveLine.isPending} onClick={submitDraft}>
          Save
        </Button>{" "}
        <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>
          Cancel
        </Button>
      </td>
    </tr>
  );

  return (
    <>
      <Panel
        title="Schedule of values"
        actions={
          canEdit && (
            <>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPasting({ section: "base", text: "" })}
              >
                Paste lines
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  setDraft({
                    section: "base",
                    itemNo: null,
                    description: "",
                    scheduledValue: null,
                  })
                }
              >
                <Plus className="size-3" />
                Add line
              </Button>
            </>
          )
        }
      >
        {data.lines.length > 0 && contractGap !== 0 && (
          <p
            role="alert"
            className="border-b border-[var(--ks-rule)] px-4 py-2 text-sm"
          >
            <strong>Base lines total {usd(data.totals.base)}</strong>, which is{" "}
            {usd(Math.abs(contractGap))} {contractGap > 0 ? "over" : "under"}{" "}
            the job's contract value of {usd(data.contractValue)}. Fix the
            lines, or the contract value under Overview → Job details → Edit.
          </p>
        )}
        {pasting && (
          <div className="space-y-2 border-b border-[var(--ks-rule)] p-4">
            <p className="text-sm">
              Copy the description and scheduled value columns from your SOV
              spreadsheet and paste them here, one line per row. A leading item
              number is fine.
            </p>
            <Textarea
              autoFocus
              rows={6}
              aria-label="Pasted schedule of values"
              placeholder={"Mobilization\t28,820\nStair 1 work\t42,451"}
              value={pasting.text}
              onChange={event =>
                setPasting({ ...pasting, text: event.target.value })
              }
            />
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <select
                aria-label="Section for pasted lines"
                className="h-9 border border-[var(--ks-rule)] bg-[var(--ks-paper)] px-2"
                value={pasting.section}
                onChange={event =>
                  setPasting({
                    ...pasting,
                    section: event.target.value as SovSection,
                  })
                }
              >
                <option value="base">Base contract</option>
                <option value="change_order">Change orders</option>
              </select>
              <span className="flex-1">
                {pasted?.lines.length
                  ? `${pasted.lines.length} line(s) read, total ${usd(pasted.lines.reduce((total, line) => total + line.scheduledValue, 0))}.`
                  : "Nothing read yet."}
                {pasted?.skipped.length
                  ? ` Skipped ${pasted.skipped.length}: ${pasted.skipped.slice(0, 3).join("; ")}`
                  : ""}
              </span>
              <Button
                size="sm"
                disabled={!pasted?.lines.length || addLines.isPending}
                onClick={() =>
                  pasted &&
                  addLines.mutate({
                    projectId,
                    section: pasting.section,
                    lines: pasted.lines,
                  })
                }
              >
                Add {pasted?.lines.length || ""} line(s)
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setPasting(null)}
              >
                Cancel
              </Button>
            </div>
          </div>
        )}
        {data.lines.length || draft ? (
          <div className="overflow-x-auto">
            <table className="ks-table">
              <thead>
                <tr>
                  <th className="w-16">Item</th>
                  <th>Description of work</th>
                  <th className="right">Scheduled value</th>
                  <th className="right">Billed to date</th>
                  <th className="right">%</th>
                  <th className="right">Balance to finish</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {draft && !draft.id && editor}
                {sections.map(({ section, lines }) =>
                  lines.length ? (
                    <SectionRows
                      key={section}
                      label={SECTION_LABEL[section]}
                      totals={subtotal(lines)}
                    >
                      {lines.map(line =>
                        draft?.id === line.id ? (
                          <EditorSlot key={line.id}>{editor}</EditorSlot>
                        ) : (
                          <tr key={line.id}>
                            <td className="num">{line.itemNo}</td>
                            <td>{line.description}</td>
                            <td className="right num">
                              {usd(line.scheduledValue)}
                            </td>
                            <td className="right num">
                              {usd(line.billedToDate)}
                            </td>
                            <td className="right num">{pct(line.pct)}</td>
                            <td className="right num">
                              {usd(line.scheduledValue - line.billedToDate)}
                            </td>
                            <td className="right whitespace-nowrap">
                              {canEdit && (
                                <>
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    aria-label={`Edit ${line.description}`}
                                    onClick={() => setDraft({ ...line })}
                                  >
                                    <Pencil className="size-3" />
                                  </Button>
                                  <ConfirmButton
                                    variant="ghost"
                                    size="icon"
                                    destructive
                                    title="Delete this line?"
                                    body={`${line.description} · ${usd(line.scheduledValue)}`}
                                    confirmLabel="Delete"
                                    onConfirm={() =>
                                      deleteLine.mutate({ id: line.id })
                                    }
                                  >
                                    <Trash2 className="size-3" />
                                  </ConfirmButton>
                                </>
                              )}
                            </td>
                          </tr>
                        )
                      )}
                    </SectionRows>
                  ) : null
                )}
                {data.lines.length > 0 && (
                  <tr className="font-semibold">
                    <td />
                    <td>Subcontract sum to date</td>
                    <td className="right num">{usd(data.totals.total)}</td>
                    <td className="right num">
                      {usd(subtotal(data.lines).billed)}
                    </td>
                    <td className="right num">
                      {pct(
                        data.totals.total
                          ? subtotal(data.lines).billed / data.totals.total
                          : null
                      )}
                    </td>
                    <td className="right num">
                      {usd(data.totals.total - subtotal(data.lines).billed)}
                    </td>
                    <td />
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            title="No schedule of values yet."
            body={
              canEdit
                ? "Add the lines of your SOV one at a time, or paste them from the spreadsheet you submit to the GC."
                : "A job editor can enter the schedule of values here."
            }
          />
        )}
      </Panel>

      <Panel
        title="Pay applications"
        actions={
          canEdit &&
          data.lines.length > 0 && (
            <>
              <span className="label-caps">Period to</span>
              <DateInput
                value={periodTo}
                onChange={setPeriodTo}
                className="h-8 w-40"
              />
              <Button
                variant="outline"
                size="sm"
                disabled={!periodTo || createApp.isPending}
                onClick={() =>
                  periodTo &&
                  createApp.mutate({
                    projectId,
                    periodTo,
                    applicationDate: today(),
                  })
                }
              >
                <Plus className="size-3" />
                New application
              </Button>
            </>
          )
        }
      >
        {data.apps.length ? (
          <div className="overflow-x-auto">
            <table className="ks-table">
              <thead>
                <tr>
                  <th>Application</th>
                  <th>Period to</th>
                  <th>Status</th>
                  <th className="right">Completed and stored</th>
                  <th className="right">Retainage</th>
                  <th className="right">Current payment due</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {data.apps.map(app => (
                  <tr
                    key={app.id}
                    aria-current={openApp === app.id || undefined}
                  >
                    <td className="num">No. {app.number}</td>
                    <td className="num">{app.periodTo}</td>
                    <td>
                      <Pill
                        tone={app.status === "submitted" ? "green" : "amber"}
                      >
                        {app.status === "submitted" ? "Submitted" : "Draft"}
                      </Pill>
                    </td>
                    <td className="right num">{usd(app.completedAndStored)}</td>
                    <td className="right num">{usd(app.retainage)}</td>
                    <td className="right num font-semibold">
                      {usd(app.currentPaymentDue)}
                    </td>
                    <td className="right">
                      <Button
                        variant={openApp === app.id ? "default" : "outline"}
                        size="sm"
                        onClick={() =>
                          setOpenApp(openApp === app.id ? null : app.id)
                        }
                      >
                        {openApp === app.id ? "Close" : "Open"}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            title="No pay applications yet."
            body={
              data.lines.length
                ? "Pick the period-to date and start application no. 1."
                : "Enter the schedule of values first; pay applications bill against its lines."
            }
          />
        )}
      </Panel>
      {openApp != null && (
        <PayApplication
          key={openApp}
          payAppId={openApp}
          onGone={() => {
            setOpenApp(null);
            refresh();
          }}
        />
      )}
    </>
  );
}

function EditorSlot({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

function SectionRows({
  label,
  totals,
  children,
}: {
  label: string;
  totals: { scheduled: number; billed: number };
  children: React.ReactNode;
}) {
  return (
    <>
      <tr>
        <td colSpan={7} className="label-caps bg-[var(--ks-surface)]">
          {label}
        </td>
      </tr>
      {children}
      <tr className="font-medium">
        <td />
        <td>{label} subtotal</td>
        <td className="right num">{usd(totals.scheduled)}</td>
        <td className="right num">{usd(totals.billed)}</td>
        <td className="right num">
          {pct(totals.scheduled ? totals.billed / totals.scheduled : null)}
        </td>
        <td className="right num">{usd(totals.scheduled - totals.billed)}</td>
        <td />
      </tr>
    </>
  );
}

type Entry = { thisPeriod: number; stored: number };

function PayApplication({
  payAppId,
  onGone,
}: {
  payAppId: number;
  onGone: () => void;
}) {
  const utils = trpc.useUtils();
  const query = trpc.sov.app.useQuery({ payAppId });
  const onError = (error: { message: string }) =>
    void toast.error(error.message);
  const [entries, setEntries] = useState<Record<number, Entry>>({});
  const [header, setHeader] = useState<{
    periodTo: string;
    applicationDate: string | null;
    retainagePct: number;
    storedRetainagePct: number;
  } | null>(null);
  const [dirty, setDirty] = useState(false);

  // Load the saved figures once per fetch; typing afterwards is local until Save.
  useEffect(() => {
    const data = query.data;
    if (!data || dirty) return;
    setEntries(
      Object.fromEntries(
        data.sheet.rows.map(row => [
          row.sovLineId,
          { thisPeriod: row.thisPeriod, stored: row.stored },
        ])
      )
    );
    setHeader({
      periodTo: data.app.periodTo,
      applicationDate: data.app.applicationDate,
      retainagePct: data.app.retainagePct,
      storedRetainagePct: data.app.storedRetainagePct,
    });
  }, [query.data, dirty]);

  const done = () => {
    setDirty(false);
    void utils.sov.invalidate();
  };
  const save = trpc.sov.saveApp.useMutation({
    onSuccess: () => {
      done();
      toast.success("Pay application saved.");
    },
    onError,
  });
  const setStatus = trpc.sov.setStatus.useMutation({
    onSuccess: done,
    onError,
  });
  const remove = trpc.sov.deleteApp.useMutation({ onSuccess: onGone, onError });

  const saved = query.data;
  /** The sheet as it will be once saved: the same math the server runs, on what is typed so far. */
  const sheet = useMemo<PayAppSheet | null>(() => {
    if (!saved || !header) return null;
    const lines = saved.sheet.rows.map(row => ({
      id: row.sovLineId,
      section: row.section,
      itemNo: row.itemNo,
      description: row.description,
      scheduledValue: row.scheduledValue,
    }));
    const live = computePayApp(
      lines,
      [
        {
          id: -1,
          number: 0,
          retainagePct: 0,
          storedRetainagePct: 0,
          entries: saved.sheet.rows.map(row => ({
            sovLineId: row.sovLineId,
            thisPeriod: row.previous,
            stored: 0,
          })),
        },
        {
          id: payAppId,
          number: 1,
          retainagePct: header.retainagePct,
          storedRetainagePct: header.storedRetainagePct,
          entries: lines.map(line => ({
            sovLineId: line.id,
            ...(entries[line.id] ?? { thisPeriod: 0, stored: 0 }),
          })),
        },
      ],
      payAppId
    );
    // Line 7 depends on the retainage of earlier applications, which only the server knows.
    const previousCertificates = saved.sheet.summary.previousCertificates;
    const currentPaymentDue =
      Math.round(
        (live.summary.earnedLessRetainage - previousCertificates) * 100
      ) / 100;
    return {
      ...live,
      summary: { ...live.summary, previousCertificates, currentPaymentDue },
    };
  }, [saved, header, entries, payAppId]);

  if (query.isLoading) return <Loading label="Loading pay application…" />;
  if (query.error) return <ErrorState error={query.error} />;
  if (!saved || !sheet || !header) return null;
  const { app } = saved;
  const editable = saved.canEdit && app.status === "draft";
  const update = (sovLineId: number, patch: Partial<Entry>) => {
    setEntries(current => ({
      ...current,
      [sovLineId]: {
        ...(current[sovLineId] ?? { thisPeriod: 0, stored: 0 }),
        ...patch,
      },
    }));
    setDirty(true);
  };
  const setHead = (patch: Partial<typeof header>) => {
    setHeader({ ...header, ...patch });
    setDirty(true);
  };
  const overbilled = sheet.rows.filter(row => row.overbilled);
  const submit = () =>
    save.mutate({
      payAppId,
      periodTo: header.periodTo,
      applicationDate: header.applicationDate,
      retainagePct: header.retainagePct,
      storedRetainagePct: header.storedRetainagePct,
      entries: sheet.rows.map(row => ({
        sovLineId: row.sovLineId,
        thisPeriod: row.thisPeriod,
        stored: row.stored,
      })),
    });
  const totalRow = (
    label: string,
    totals: ContinuationTotals,
    strong = false
  ) => (
    <tr className={strong ? "font-semibold" : "font-medium"}>
      <td />
      <td>{label}</td>
      <td className="right num">{usd(totals.scheduledValue)}</td>
      <td className="right num">{usd(totals.previous)}</td>
      <td className="right num">{usd(totals.thisPeriod)}</td>
      <td className="right num">{usd(totals.stored)}</td>
      <td className="right num">{usd(totals.totalToDate)}</td>
      <td className="right num">{pct(totals.pct)}</td>
      <td className="right num">{usd(totals.balance)}</td>
      <td className="right num">{usd(totals.retainage)}</td>
    </tr>
  );
  const summary = sheet.summary;
  const summaryLines: [string, number, boolean?][] = [
    ["1. Original subcontract sum", summary.originalSum],
    ["2. Net change by change orders", summary.changeOrders],
    ["3. Subcontract sum to date (1 ± 2)", summary.sumToDate],
    [
      "4. Total completed and stored to date (column G)",
      summary.completedAndStored,
    ],
    [
      `5a. ${header.retainagePct}% of completed work (columns D + E)`,
      summary.retainageWork,
    ],
    [
      `5b. ${header.storedRetainagePct}% of stored material (column F)`,
      summary.retainageStored,
    ],
    ["5. Total retainage", summary.retainage],
    ["6. Total earned less retainage (4 − 5)", summary.earnedLessRetainage],
    ["7. Less previous certificates for payment", summary.previousCertificates],
    ["8. Current payment due", summary.currentPaymentDue, true],
    [
      "9. Balance to finish, including retainage (3 − 6)",
      summary.balanceToFinish,
    ],
  ];

  return (
    <Panel
      title={`Application no. ${app.number} · continuation sheet`}
      actions={
        <>
          {dirty && <Pill tone="amber">Unsaved changes</Pill>}
          <Button
            variant="outline"
            size="sm"
            onClick={() => downloadCsv(app.number, header.periodTo, sheet)}
          >
            <Download className="size-3" />
            CSV
          </Button>
          {editable && (
            <Button
              size="sm"
              disabled={!dirty || save.isPending}
              onClick={submit}
            >
              Save
            </Button>
          )}
          {editable && (
            <ConfirmButton
              title={`Mark application no. ${app.number} submitted?`}
              body={`Current payment due ${usd(summary.currentPaymentDue)}. It is locked until reopened, and application no. ${app.number + 1} can then be started.`}
              confirmLabel="Mark submitted"
              disabled={dirty || setStatus.isPending}
              onConfirm={() =>
                setStatus.mutate({ payAppId, status: "submitted" })
              }
            >
              Mark submitted
            </ConfirmButton>
          )}
          {saved.canEdit && app.status === "submitted" && app.isLatest && (
            <Button
              variant="outline"
              size="sm"
              disabled={setStatus.isPending}
              onClick={() => setStatus.mutate({ payAppId, status: "draft" })}
            >
              Reopen
            </Button>
          )}
          {editable && app.isLatest && (
            <ConfirmButton
              variant="ghost"
              destructive
              title={`Delete application no. ${app.number}?`}
              body="Its this-period and stored amounts are removed."
              confirmLabel="Delete"
              onConfirm={() => remove.mutate({ payAppId })}
            >
              Delete
            </ConfirmButton>
          )}
        </>
      }
    >
      <div className="flex flex-wrap items-end gap-4 border-b border-[var(--ks-rule)] p-4 text-sm">
        <label className="space-y-1">
          <span className="label-caps block">Period to</span>
          <DateInput
            value={header.periodTo}
            disabled={!editable}
            onChange={value => value && setHead({ periodTo: value })}
            className="w-40"
          />
        </label>
        <label className="space-y-1">
          <span className="label-caps block">Application date</span>
          <DateInput
            value={header.applicationDate}
            disabled={!editable}
            onChange={applicationDate => setHead({ applicationDate })}
            className="w-40"
          />
        </label>
        <label className="space-y-1">
          <span className="label-caps block">Retainage, work %</span>
          <NumberInput
            value={header.retainagePct}
            disabled={!editable}
            min={0}
            onChange={value =>
              setHead({ retainagePct: Math.min(100, value ?? 0) })
            }
            className="w-24"
          />
        </label>
        <label className="space-y-1">
          <span className="label-caps block">Retainage, stored %</span>
          <NumberInput
            value={header.storedRetainagePct}
            disabled={!editable}
            min={0}
            onChange={value =>
              setHead({ storedRetainagePct: Math.min(100, value ?? 0) })
            }
            className="w-24"
          />
        </label>
        {editable && (
          <p className="max-w-md flex-1">
            Type dollars under This period, or type a percent complete to date
            in the Set % box and press Enter.
          </p>
        )}
      </div>
      {overbilled.length > 0 && (
        <p
          role="alert"
          className="border-b border-[var(--ks-rule)] px-4 py-2 text-sm"
        >
          <strong>Overbilled:</strong>{" "}
          {overbilled.map(row => `${row.itemNo} ${row.description}`).join("; ")}
          . Completed and stored is more than the scheduled value.
        </p>
      )}
      <div className="overflow-x-auto">
        <table className="ks-table">
          <thead>
            <tr>
              <th className="w-12">
                A<br />
                Item
              </th>
              <th>
                B<br />
                Description of work
              </th>
              <th className="right">
                C<br />
                Scheduled value
              </th>
              <th className="right">
                D<br />
                From previous
              </th>
              <th className="right">
                E<br />
                This period
              </th>
              <th className="right">
                F<br />
                Stored
              </th>
              <th className="right">
                G<br />
                Total to date
              </th>
              <th className="right">
                %<br />
                (G / C)
              </th>
              <th className="right">
                H<br />
                Balance
              </th>
              <th className="right">
                I<br />
                Retainage
              </th>
            </tr>
          </thead>
          <tbody>
            {(["base", "change_order"] as const).map(section => {
              const rows = sheet.rows.filter(row => row.section === section);
              if (!rows.length) return null;
              return (
                <SheetSection key={section} label={SECTION_LABEL[section]}>
                  {rows.map(row => (
                    <tr key={row.sovLineId}>
                      <td className="num">{row.itemNo}</td>
                      <td>{row.description}</td>
                      <td className="right num">{usd(row.scheduledValue)}</td>
                      <td className="right num">{usd(row.previous)}</td>
                      <td className="right num">
                        {editable ? (
                          <div className="flex justify-end gap-1">
                            <NumberInput
                              value={row.thisPeriod}
                              onChange={value =>
                                update(row.sovLineId, {
                                  thisPeriod: value ?? 0,
                                })
                              }
                              className="h-8 w-28 text-right"
                            />
                            <Input
                              aria-label={`Percent complete to date, ${row.description}`}
                              placeholder="Set %"
                              inputMode="decimal"
                              className="num h-8 w-16 bg-[var(--ks-paper)] text-right"
                              onKeyDown={event => {
                                if (event.key === "Enter")
                                  event.currentTarget.blur();
                              }}
                              onBlur={event => {
                                const typed = Number(
                                  event.target.value.replace("%", "")
                                );
                                if (
                                  event.target.value.trim() &&
                                  Number.isFinite(typed) &&
                                  typed >= 0
                                ) {
                                  update(row.sovLineId, {
                                    thisPeriod: thisPeriodForPercent(
                                      row.scheduledValue,
                                      row.previous,
                                      row.stored,
                                      typed
                                    ),
                                  });
                                }
                                event.target.value = "";
                              }}
                            />
                          </div>
                        ) : (
                          usd(row.thisPeriod)
                        )}
                      </td>
                      <td className="right num">
                        {editable ? (
                          <NumberInput
                            value={row.stored}
                            min={0}
                            onChange={value =>
                              update(row.sovLineId, {
                                stored: Math.max(0, value ?? 0),
                              })
                            }
                            className="h-8 w-24 text-right"
                          />
                        ) : (
                          usd(row.stored)
                        )}
                      </td>
                      <td className="right num">{usd(row.totalToDate)}</td>
                      <td
                        className={`right num ${row.overbilled ? "text-[var(--ks-red)]" : ""}`}
                      >
                        {pct(row.pct)}
                      </td>
                      <td className="right num">{usd(row.balance)}</td>
                      <td className="right num">{usd(row.retainage)}</td>
                    </tr>
                  ))}
                  {totalRow(
                    `${SECTION_LABEL[section]} subtotal`,
                    section === "base" ? sheet.base : sheet.changeOrder
                  )}
                </SheetSection>
              );
            })}
            {totalRow("Grand totals", sheet.grand, true)}
          </tbody>
        </table>
      </div>
      <dl className="grid max-w-xl grid-cols-[1fr_auto] gap-x-6 gap-y-1 border-t border-[var(--ks-rule)] p-4 text-sm">
        {summaryLines.map(([label, value, strong]) => (
          <div
            key={label}
            className={`contents ${strong ? "font-semibold" : ""}`}
          >
            <dt>{label}</dt>
            <dd className="num text-right">{usd(value)}</dd>
          </div>
        ))}
      </dl>
    </Panel>
  );
}

function SheetSection({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <>
      <tr>
        <td colSpan={10} className="label-caps bg-[var(--ks-surface)]">
          {label}
        </td>
      </tr>
      {children}
    </>
  );
}

/** The continuation sheet as a spreadsheet file, columns in G703 order, for pasting into the GC's form. */
function downloadCsv(number: number, periodTo: string, sheet: PayAppSheet) {
  const cell = (value: string | number) =>
    typeof value === "number"
      ? String(Math.round(value * 100) / 100)
      : `"${value.replace(/"/g, '""')}"`;
  const row = (values: (string | number)[]) => values.map(cell).join(",");
  const total = (label: string, totals: ContinuationTotals) =>
    row([
      "",
      label,
      totals.scheduledValue,
      totals.previous,
      totals.thisPeriod,
      totals.stored,
      totals.totalToDate,
      totals.pct == null ? "" : Math.round(totals.pct * 1000) / 10,
      totals.balance,
      totals.retainage,
    ]);
  const summary = sheet.summary;
  const out = [
    row([
      "Item",
      "Description of work",
      "Scheduled value",
      "From previous application",
      "This period",
      "Materials presently stored",
      "Total completed and stored to date",
      "% (G/C)",
      "Balance to finish",
      "Retainage",
    ]),
    ...sheet.rows.map(line =>
      row([
        `${line.section === "change_order" ? "CO " : ""}${line.itemNo}`,
        line.description,
        line.scheduledValue,
        line.previous,
        line.thisPeriod,
        line.stored,
        line.totalToDate,
        line.pct == null ? "" : Math.round(line.pct * 1000) / 10,
        line.balance,
        line.retainage,
      ])
    ),
    total("Base contract subtotal", sheet.base),
    total("Change order subtotal", sheet.changeOrder),
    total("Grand totals", sheet.grand),
    "",
    row(["", "1. Original subcontract sum", summary.originalSum]),
    row(["", "2. Net change by change orders", summary.changeOrders]),
    row(["", "3. Subcontract sum to date", summary.sumToDate]),
    row([
      "",
      "4. Total completed and stored to date",
      summary.completedAndStored,
    ]),
    row(["", "5. Total retainage", summary.retainage]),
    row(["", "6. Total earned less retainage", summary.earnedLessRetainage]),
    row([
      "",
      "7. Less previous certificates for payment",
      summary.previousCertificates,
    ]),
    row(["", "8. Current payment due", summary.currentPaymentDue]),
    row([
      "",
      "9. Balance to finish, including retainage",
      summary.balanceToFinish,
    ]),
  ].join("\r\n");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(
    new Blob(["﻿" + out], { type: "text/csv;charset=utf-8" })
  );
  link.download = `pay-app-${number}-period-to-${periodTo}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}
