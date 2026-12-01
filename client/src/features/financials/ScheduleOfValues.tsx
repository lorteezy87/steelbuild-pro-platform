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
import { parsePastedSovLines, type SovSection } from "@shared/payApp";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { usd, pct, SECTION_LABEL } from "./sovFormat";
import { PayApplication } from "./PayApplication";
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
