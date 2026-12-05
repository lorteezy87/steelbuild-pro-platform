import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  ConfirmButton,
  DateInput,
  NumberInput,
} from "@/components/ks/Controls";
import { ErrorState, Loading, Panel } from "@/components/ks/Layout";
import { Pill } from "@/components/ks/Status";
import { trpc } from "@/lib/trpc";
import {
  computePayApp,
  thisPeriodForPercent,
  type ContinuationTotals,
  type PayAppSheet,
} from "@shared/payApp";
import { Download } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { usd, pct, SECTION_LABEL } from "./sovFormat";

export type Entry = { thisPeriod: number; stored: number };

export function PayApplication({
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
      stamp: saved.app.stamp,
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
                setStatus.mutate({
                  payAppId,
                  status: "submitted",
                  stamp: app.stamp,
                })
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
              onClick={() =>
                setStatus.mutate({
                  payAppId,
                  status: "draft",
                  stamp: app.stamp,
                })
              }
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

export function SheetSection({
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
export function downloadCsv(
  number: number,
  periodTo: string,
  sheet: PayAppSheet
) {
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
