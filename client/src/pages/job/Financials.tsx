import {
  EmptyState,
  ErrorState,
  Kpi,
  Loading,
  Panel,
  TitleBlock,
} from "@/components/ks/Layout";
import { FinancialTransactions } from "@/features/financials/FinancialTransactions";
import { ScheduleOfValues } from "@/features/financials/ScheduleOfValues";
import { fmtHours, fmtMoney, fmtNum, fmtPct, fmtTons } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { CpiCheck } from "@/features/financials/CpiCheck";
import { useJob } from "./JobContext";

const ratioTone = (value: number | null) =>
  value == null
    ? ("gray" as const)
    : value < 0.95
      ? ("red" as const)
      : value < 1
        ? ("amber" as const)
        : ("green" as const);
export default function Financials() {
  const { projectId, data: job } = useJob();
  const query = trpc.financials.summary.useQuery(
    { projectId },
    { enabled: job.canFinancials }
  );
  const reprice = trpc.financials.repriceUnpricedLabor.useMutation({
    onSuccess: r => {
      void query.refetch();
      if (r.stillUnpriced.length)
        toast.warning(
          `Re-priced ${r.repriced} line(s) (${fmtMoney(r.amount)}). Still no rate for: ${r.stillUnpriced.join(", ")}.`
        );
      else
        toast.success(
          `Re-priced ${r.repriced} line(s): ${fmtMoney(r.amount)} added to labor cost.`
        );
    },
    onError: e => toast.error(e.message),
  });
  if (!job.canFinancials)
    return (
      <ErrorState
        error={new Error("Financial access is required for this job.")}
      />
    );
  if (query.isLoading) return <Loading label="Loading job financials…" />;
  if (query.error) return <ErrorState error={query.error} />;
  const data = query.data;
  if (!data) return null;
  const eva = data.eva;
  return (
    <div className="space-y-4 p-6">
      {data.unpricedLabor.lines > 0 && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 border border-[var(--ks-red)] bg-[var(--ks-surface)] p-3 text-sm"
        >
          <span className="flex-1">
            <strong>Labor cost is understated.</strong>{" "}
            {fmtHours(data.unpricedLabor.hours)} on {data.unpricedLabor.lines}{" "}
            line(s) posted at $0 because no cost rate was found (
            {data.unpricedLabor.people.join(", ")}). Set a cost rate or role in
            Resources, then re-price. Each re-priced line is annotated with who
            and when.
          </span>
          <button
            type="button"
            className="min-h-10 border border-[var(--ks-rule)] px-3 font-medium"
            disabled={reprice.isPending}
            onClick={() => reprice.mutate({ projectId })}
          >
            {reprice.isPending ? "Re-pricing…" : "Re-price $0 labor"}
          </button>
        </div>
      )}
      <Panel
        title="Contract / change orders"
        actions={
          <span className="label-caps">
            {data.contractType.replaceAll("_", " ")}
          </span>
        }
      >
        <TitleBlock
          cells={[
            {
              label: "Original contract",
              value: (
                <span className="num">{fmtMoney(data.contractValue)}</span>
              ),
            },
            {
              label: "Approved COs",
              value: (
                <span className="num text-[var(--ks-green)]">
                  + {fmtMoney(data.changeOrders.coApproved)}
                </span>
              ),
            },
            {
              label: "Pending COs · excluded",
              value: (
                <span className="num text-[var(--ks-amber)]">
                  {fmtMoney(data.changeOrders.coPending)}
                </span>
              ),
            },
            {
              label: "Revised contract",
              value: (
                <span className="num font-semibold">
                  {fmtMoney(data.revisedContract)}
                </span>
              ),
            },
          ]}
        />
      </Panel>
      <ScheduleOfValues projectId={projectId} />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi
          label="Actual job cost"
          value={fmtMoney(data.costs.total)}
          sub={`Cost budget ${fmtMoney(data.budget)}`}
          tone={data.costs.total > data.budget ? "red" : "gray"}
        />
        <Kpi
          label="Labor cost"
          value={fmtMoney(data.costs.laborCost)}
          sub={`${fmtHours(data.costs.laborHours)} · ST/OT at stored cost rates`}
        />
        <Kpi
          label="Equipment cost"
          value={fmtMoney(data.costs.equipmentCost)}
          sub={`Daily reports ${fmtMoney(data.costs.equipmentReportCost)} · rentals on rent ${fmtMoney(data.costs.equipmentRentalCost)}`}
        />
        <Kpi
          label="Expense cost"
          value={fmtMoney(data.costs.expenseCost)}
          sub="Approved / invoiced · costable only"
        />
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi
          label="Projected final cost"
          value={fmtMoney(data.projectedCost)}
          sub={
            data.projectedCost == null
              ? `Enter a job budget to forecast${data.straightLineCost != null ? ` · straight line from cost to date ${fmtMoney(data.straightLineCost)} (reference only)` : ""}`
              : `${
                  data.forecastBasis === "straight_line_overrun"
                    ? "Trending over budget (cost to date ÷ % complete)"
                    : data.forecastBasis === "actual_over_budget"
                      ? "Cost to date already exceeds budget"
                      : "Budget · no underrun projected"
                } · variance ${fmtMoney(data.budget - data.projectedCost)}${
                  data.straightLineCost == null
                    ? ` · straight line n/a under ${data.straightLineMinPct}% complete`
                    : ""
                }`
          }
          tone={
            data.projectedCost == null
              ? "gray"
              : data.projectedCost > data.budget
                ? "red"
                : "green"
          }
        />
        <Kpi
          label="Projected margin"
          value={fmtMoney(data.projectedMargin)}
          sub={
            data.projectedMargin == null
              ? "Requires a final cost estimate"
              : `${fmtPct(data.projectedMarginPct, 1)} of revised contract`
          }
          tone={
            data.projectedMargin == null
              ? "gray"
              : data.projectedMargin < 0
                ? "red"
                : "green"
          }
        />
        <Kpi
          label="Cost per erected ton"
          value={fmtMoney(data.costPerTon)}
          sub={
            data.production.status === "no_records"
              ? "No approved posted production"
              : data.production.status === "incomplete_weight"
                ? `${fmtTons(data.production.knownTons)} known subtotal · missing piece weights`
                : `${fmtTons(data.actualErectedTons)} recorded · approved posted production`
          }
        />
        <Kpi
          label="Labor hours per ton"
          value={
            data.laborHoursPerTon == null
              ? "—"
              : `${fmtNum(data.laborHoursPerTon, 2)} h/t`
          }
          sub="Recorded crew hours / approved posted tons"
        />
      </div>
      <Panel
        title="Forecast basis and remaining cost"
        bodyClassName="p-3 text-sm space-y-2"
      >
        <p>
          Estimated remaining cost:{" "}
          <span className="num">{fmtMoney(data.remainingCost)}</span>.{" "}
          {data.remainingCost == null
            ? "A final cost estimate is required."
            : data.remainingCost < 0
              ? "The forecast is below costs already recorded; review the budget."
              : "Final cost estimate less recorded actual costs."}
        </p>
        <p>
          Final cost = the job budget, raised to cost to date if that is higher,
          or to the straight line (cost to date ÷ % complete) once the job is at
          least {data.straightLineMinPct}% complete and trending over. It never
          projects an underrun. No budget, no forecast. Remaining commitments
          are not modeled.
        </p>
        <p>
          Commitments: unavailable. Actuals include submitted / approved /
          invoiced labor, approved / invoiced costable expenses, and equipment
          on approved daily reports. Recorded tonnage covers posted reports
          only; unreported work and unverified weight completeness are excluded.
        </p>
      </Panel>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi
          label="Earned revenue"
          value={fmtMoney(data.earnedRevenue)}
          sub={
            data.contractType === "lump_sum"
              ? "Revised contract × job % complete"
              : "Billable work + approved change orders"
          }
        />
        <Kpi
          label="Billed to date"
          value={fmtMoney(data.billedToDate)}
          sub="Invoiced time / expenses + billed COs"
        />
        <Kpi
          label="Retainage held"
          value={fmtMoney(data.retainageHeld)}
          sub={`${fmtPct(data.retainagePct, 1)} of billed value`}
        />
        <Kpi
          label="Backcharge exposure"
          value={fmtMoney(data.changeOrders.bcOutstanding)}
          sub={`${fmtMoney(data.changeOrders.bcRecovered)} recovered`}
          tone={data.changeOrders.bcOutstanding > 0 ? "amber" : "gray"}
        />
      </div>
      <Panel title="Earned value analysis" bodyClassName="p-3">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Kpi
            label="PV · planned value"
            value={fmtMoney(eva.pv)}
            sub="Baseline value scheduled to date"
          />
          <Kpi
            label="EV · earned value"
            value={fmtMoney(eva.ev)}
            sub="Budgeted value of completed work"
          />
          <Kpi
            label="AC · actual cost"
            value={fmtMoney(eva.ac)}
            sub="Posted job actuals"
          />
          <Kpi
            label="EAC · estimate at completion"
            value={fmtMoney(eva.eac)}
            sub="Same as projected final cost"
            tone={eva.eac != null && eva.eac > data.budget ? "red" : "gray"}
          />
          <Kpi
            label="CPI · cost performance"
            value={fmtNum(eva.cpi, 2)}
            sub={
              <>
                EV / AC · below 1 = cost overrun
                <CpiCheck suspect={eva.cpiSuspect} />
              </>
            }
            tone={eva.cpiSuspect ? "amber" : ratioTone(eva.cpi)}
          />
          <Kpi
            label="SPI · schedule performance"
            value={fmtNum(eva.spi, 2)}
            sub="EV / PV · below 1 = behind plan"
            tone={ratioTone(eva.spi)}
          />
          <Kpi
            label="SV · schedule variance"
            value={fmtMoney(eva.sv)}
            sub="EV − PV"
            tone={eva.sv < 0 ? "red" : "green"}
          />
          <Kpi
            label="CV · cost variance"
            value={fmtMoney(eva.cv)}
            sub="EV − AC"
            tone={eva.cv < 0 ? "red" : "green"}
          />
        </div>
        <p className="mt-3 text-xs text-muted-foreground">
          Active-baseline values. CPI / SPI below 0.95 are red; below 1.00 are
          amber. A dash means no valid denominator. Labor actuals include
          submitted, approved and invoiced time; saved / rejected entries are
          excluded.
        </p>
      </Panel>
      <div className="grid items-start gap-4 xl:grid-cols-3">
        <Panel title="Labor by time code">
          <div className="overflow-x-auto">
            <table className="ks-table">
              <thead>
                <tr>
                  <th>Time code</th>
                  <th className="right">Hours</th>
                  <th className="right">Cost</th>
                  <th className="right">Bill value</th>
                </tr>
              </thead>
              <tbody>
                {data.byTimeCode.map(row => (
                  <tr key={row.code}>
                    <td>{row.code}</td>
                    <td className="right num">{fmtHours(row.hours)}</td>
                    <td className="right num">{fmtMoney(row.cost)}</td>
                    <td className="right num">{fmtMoney(row.bill)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!data.byTimeCode.length && (
            <EmptyState
              title="No posted labor."
              body="Submit timesheets or approve daily reports to post crew hours."
            />
          )}
        </Panel>
        <Panel title="Expenses by code">
          <table className="ks-table">
            <thead>
              <tr>
                <th>Expense code</th>
                <th className="right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {data.byExpenseCode.map(row => (
                <tr key={row.code}>
                  <td>{row.code}</td>
                  <td className="right num">{fmtMoney(row.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!data.byExpenseCode.length && (
            <EmptyState
              title="No approved expenses."
              body="Approve job expenses to include them here."
            />
          )}
          <p className="border-t border-[var(--ks-rule)] px-3 py-2 text-xs text-muted-foreground">
            Gross approved / invoiced amounts, including non-costable expenses.
          </p>
        </Panel>
        <Panel title="Equipment cost">
          <div className="overflow-x-auto">
            <table className="ks-table">
              <thead>
                <tr>
                  <th>Unit</th>
                  <th className="right">Operating</th>
                  <th className="right">Standby</th>
                  <th className="right">Cost</th>
                </tr>
              </thead>
              <tbody>
                {data.byEquipment.map(row => (
                  <tr key={row.name}>
                    <td>{row.name}</td>
                    <td className="right num">{fmtHours(row.operating)}</td>
                    <td className="right num">{fmtHours(row.standby)}</td>
                    <td className="right num">{fmtMoney(row.cost)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!data.byEquipment.length && (
            <EmptyState
              title="No approved equipment use."
              body="Approve daily reports with crane or equipment hours."
            />
          )}
        </Panel>
      </div>
      <Panel title="Equipment rentals on rent">
        {(data.rentals.unpriced.length > 0 ||
          data.rentals.unbookedUsage.length > 0) && (
          <div
            role="alert"
            className="m-3 border border-[var(--ks-red)] p-3 text-sm"
          >
            {data.rentals.unpriced.length > 0 && (
              <p>
                <strong>Not priced:</strong> {data.rentals.unpriced.join("; ")}.
                Set the rate in Settings → Equipment.
              </p>
            )}
            {data.rentals.unbookedUsage.map(u => (
              <p key={u.equipmentName}>
                <strong>{u.equipmentName}</strong> was used on {u.dates.length}{" "}
                approved daily report day(s) ({u.dates.slice(0, 4).join(", ")}
                {u.dates.length > 4 ? "…" : ""}) with no on-rent booking, so
                those days are not costed. Add a booking in the equipment
                calendar.
              </p>
            ))}
          </div>
        )}
        <div className="overflow-x-auto">
          <table className="ks-table">
            <thead>
              <tr>
                <th>Equipment</th>
                <th>On rent</th>
                <th>Status</th>
                <th className="right">Days to date</th>
                <th>Charged as</th>
                <th className="right">Cost to date</th>
                <th className="right">Booked term</th>
              </tr>
            </thead>
            <tbody>
              {data.rentals.lines.map(l => (
                <tr key={l.bookingId}>
                  <td>{l.equipmentName}</td>
                  <td className="num">
                    {l.startDate} → {l.endDate}
                  </td>
                  <td>{l.status}</td>
                  <td className="right num">{l.daysToDate}</td>
                  <td>
                    {l.problem ? (
                      <span className="text-[var(--ks-red)]">{l.problem}</span>
                    ) : (
                      l.breakdownToDate
                    )}
                  </td>
                  <td className="right num">
                    {l.costToDate == null ? "—" : fmtMoney(l.costToDate)}
                  </td>
                  <td className="right num">
                    {l.termCost == null ? "—" : fmtMoney(l.termCost)}
                  </td>
                </tr>
              ))}
            </tbody>
            {data.rentals.lines.length > 0 && (
              <tfoot>
                <tr>
                  <td colSpan={5}>
                    Total · remaining booked{" "}
                    {fmtMoney(
                      Math.max(
                        0,
                        data.rentals.termCost - data.rentals.costToDate
                      )
                    )}
                  </td>
                  <td className="right num">
                    {fmtMoney(data.rentals.costToDate)}
                  </td>
                  <td className="right num">
                    {fmtMoney(data.rentals.termCost)}
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
        {!data.rentals.lines.length && (
          <EmptyState
            title="No rentals on rent."
            body="Equipment priced by the day, week or month is costed from its confirmed / on-site / released bookings in the equipment calendar."
          />
        )}
      </Panel>
      <Panel title="Monthly labor cost" bodyClassName="p-4">
        {!data.monthlyLabor.length ? (
          <EmptyState
            title="No monthly labor actuals."
            body="Posted crew time will populate this chart."
          />
        ) : (
          <div className="h-64" role="img" aria-label="Labor cost by month">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={data.monthlyLabor}
                margin={{ top: 8, right: 16, bottom: 4, left: 8 }}
              >
                <CartesianGrid vertical={false} stroke="var(--ks-rule)" />
                <XAxis
                  dataKey="month"
                  tick={{ fontSize: 12, fontFamily: "IBM Plex Mono" }}
                />
                <YAxis
                  tickFormatter={value =>
                    fmtMoney(Number(value), { compact: true })
                  }
                  tick={{ fontSize: 12 }}
                  width={80}
                />
                <Tooltip
                  cursor={{ fill: "var(--ks-gray-soft)" }}
                  labelStyle={{ color: "var(--ks-ink)" }}
                  itemStyle={{ color: "var(--ks-ink-2)" }}
                  formatter={value => [
                    fmtMoney(Number(value), { cents: true }),
                    "Labor cost",
                  ]}
                  contentStyle={{
                    border: "1px solid var(--ks-rule)",
                    borderRadius: 3,
                    fontSize: 12,
                    background: "var(--popover)",
                    color: "var(--popover-foreground)",
                  }}
                />
                <Bar
                  dataKey="cost"
                  fill="var(--chart-2)"
                  maxBarSize={64}
                  isAnimationActive={false}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </Panel>
      <FinancialTransactions projectId={projectId} />
    </div>
  );
}
