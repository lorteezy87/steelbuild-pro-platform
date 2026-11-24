import { useMemo } from "react";
import {
  PrintDocument,
  PrintSection,
  PrintSignatures,
} from "@/components/print/PrintDocument";
import { ErrorState, Loading } from "@/components/ks/Layout";
import { trpc } from "@/lib/trpc";
import type { RouterOutputs } from "@/lib/ref";
import { fmtDateTime, fmtLength, fmtNum, fmtTons } from "@/lib/format";
import {
  craneEnvelopeRadius,
  evaluatePlan,
  netLiftWeight,
} from "@shared/liftMath";
import { PlanView } from "@/features/lift/PlanView";
import { ElevationView } from "@/features/lift/ElevationView";
import {
  ChecksList,
  DemoBanner,
  DISCLAIMER,
  LiftSummary,
} from "@/features/lift/ui";
import { useLiftModel } from "@/features/lift/model";
type Row = RouterOutputs["lifts"]["get"];
function LiftPrintDocument({ row }: { row: Row }) {
  const job = trpc.projects.get.useQuery({ id: row.projectId }),
    model = useLiftModel(row.projectId),
    plan = row.data!,
    result = useMemo(() => evaluatePlan(plan), [plan]),
    governing =
      plan.lifts.find(l => l.id === result.governingLift?.liftId) ??
      plan.lifts[0],
    t = 0.2 + (result.governingLift?.governing?.t ?? 0.5) * 0.6,
    c = plan.crane;
  return (
    <PrintDocument
      title="Crane lift plan"
      docNumber={`LP-${row.id}`}
      subtitle={`${job.data?.project.code ? `${job.data.project.code} · ` : ""}${job.data?.project.name ?? `Job ${row.projectId}`} · ${row.name}`}
      orientation="landscape"
      ready={!!job.data && !job.error && (!plan.showModel || !model.loading)}
      meta={[
        { label: "Plan", value: row.name, wide: true },
        { label: "Status", value: row.status.toUpperCase() },
        { label: "Version", value: row.version },
        { label: "Issued by", value: row.issuedByName ?? "Not issued" },
        { label: "Issued at", value: fmtDateTime(row.issuedAt) },
        {
          label: "Prepared by",
          value: plan.crew.preparedBy || row.createdByName,
        },
        { label: "Updated", value: fmtDateTime(row.updatedAt) },
      ]}
    >
      {job.error && <ErrorState error={job.error} />}
      {row.status === "draft" && (
        <div className="mb-3 border-2 border-[var(--ks-amber)] p-3 text-center text-xl font-bold tracking-wider text-[var(--ks-amber)]">
          DRAFT — not issued
        </div>
      )}
      {row.status === "void" && (
        <div className="mb-3 border-2 border-[var(--ks-red)] p-3 text-center text-xl font-bold text-[var(--ks-red)]">
          VOID — do not use
        </div>
      )}
      <DemoBanner plan={plan} />
      <PrintSection title="Crane and manufacturer chart">
        <table className="ks-print-table">
          <tbody>
            <tr>
              <th>Crane</th>
              <td>
                {c.label}
                {c.equipmentId ? ` · equipment #${c.equipmentId}` : ""}
              </td>
              <th>Chart</th>
              <td>{c.chart.name}</td>
            </tr>
            <tr>
              <th>Source</th>
              <td colSpan={3}>{c.chart.source || "Not provided"}</td>
            </tr>
            <tr>
              <th>Configuration</th>
              <td colSpan={3}>{c.chart.configuration || "Not provided"}</td>
            </tr>
            <tr>
              <th>Crane position / heading</th>
              <td>
                {fmtLength(c.position.x)}, {fmtLength(c.position.y)} /{" "}
                {fmtNum(c.heading, 1)}°
              </td>
              <th>Boom length / angle limits</th>
              <td>
                {fmtLength(c.boomLength)} / {c.minBoomAngle}°–{c.maxBoomAngle}°
              </td>
            </tr>
            <tr>
              <th>Foot height / offset</th>
              <td>
                {fmtLength(c.boomFootHeight)} / {fmtLength(c.boomFootOffset)}
              </td>
              <th>Tip-to-hook minimum</th>
              <td>{fmtLength(c.tipToHookMin)}</td>
            </tr>
            <tr>
              <th>Outrigger spread</th>
              <td>
                {fmtLength(c.outriggerSpread.length)} ×{" "}
                {fmtLength(c.outriggerSpread.width)}
              </td>
              <th>Tail swing</th>
              <td>{fmtLength(c.tailSwing)}</td>
            </tr>
            <tr>
              <th>Upper-works height above grade</th>
              <td>
                {c.upperWorksHeight == null
                  ? "Not provided — power-line checks cannot be verified"
                  : fmtLength(c.upperWorksHeight)}
              </td>
              <th>Equipment envelope radius</th>
              <td>{fmtLength(craneEnvelopeRadius(c))}</td>
            </tr>
            <tr>
              <th>Chart deductions</th>
              <td>{fmtTons(c.deductionsLb / 2000)}</td>
              <td colSpan={2}>{c.deductionNote}</td>
            </tr>
          </tbody>
        </table>
        <p className="mt-2 whitespace-pre-wrap">
          Manufacturer chart notes:{" "}
          {c.chart.notes || "Not provided — review the original chart."}
        </p>
        <p className="ks-print-muted">
          Chart rule: next larger listed radius; smaller adjacent boom rating;
          blank = not rated; never interpolate. The original manufacturer's
          chart and notes must accompany field review.
        </p>
      </PrintSection>
      <PrintSection
        title={`Lifts summary · critical at ${plan.criticalPct}% of gross chart`}
      >
        <LiftSummary plan={plan} result={result} print />
      </PrintSection>
      <PrintSection title="Lift details">
        <table className="ks-print-table">
          <thead>
            <tr>
              <th>Lift / source</th>
              <th>Pick X, Y / bottom elevation</th>
              <th>Set X, Y / bottom elevation</th>
              <th>Net load / rigging</th>
              <th>Load / rigging height</th>
              <th>Travel / swing</th>
            </tr>
          </thead>
          <tbody>
            {plan.lifts.map((l, i) => (
              <tr key={l.id}>
                <td>
                  {l.name} · {l.loadSource}
                </td>
                <td>
                  {fmtLength(l.pick.x)}, {fmtLength(l.pick.y)} /{" "}
                  {fmtLength(l.pickElevation)}
                </td>
                <td>
                  {fmtLength(l.set.x)}, {fmtLength(l.set.y)} /{" "}
                  {fmtLength(l.setElevation)}
                </td>
                <td>
                  {fmtTons(netLiftWeight(l) / 2000)} /{" "}
                  {fmtTons(l.rigging.reduce((n, r) => n + r.lb, 0) / 2000)}
                </td>
                <td>
                  {fmtLength(l.loadHeight)} / {fmtLength(l.riggingHeight)}
                </td>
                <td>
                  Bottom {fmtLength(result.lifts[i].travelHeight)}; clearance{" "}
                  {fmtLength(l.travelClearance)}; {l.swing}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {plan.lifts.map(l => (
          <div key={l.id} className="ks-print-avoid-break mt-2">
            <strong>{l.name}</strong>
            <p>
              Rigging:{" "}
              {l.rigging
                .map(r => `${r.label} (${fmtTons(r.lb / 2000)})`)
                .join("; ") || "None entered"}
            </p>
            {l.pieces.length > 0 && (
              <p>
                Model load:{" "}
                {l.pieces
                  .map(
                    p =>
                      `${p.label}: ${p.lb == null ? "UNKNOWN WEIGHT" : fmtTons(p.lb / 2000)}`
                  )
                  .join("; ")}
              </p>
            )}
            {l.notes && <p className="whitespace-pre-wrap">{l.notes}</p>}
          </div>
        ))}
      </PrintSection>
      <PrintSection title="Static plan view · north up">
        {model.error && plan.showModel && (
          <p>
            Job model overlay unavailable; only saved plan geometry is shown.
          </p>
        )}
        <PlanView
          plan={plan}
          lift={governing}
          t={t}
          staticMode
          readOnly
          model={model.pieces}
        />
      </PrintSection>
      {governing && (
        <PrintSection title={`Governing lift elevation · ${governing.name}`}>
          <ElevationView plan={plan} lift={governing} t={t} staticMode />
        </PrintSection>
      )}
      <PrintSection title="Checks · site">
        <ChecksList checks={result.checks} />
      </PrintSection>
      {plan.lifts.map((l, i) => (
        <PrintSection key={l.id} title={`Checks · ${l.name}`}>
          <ChecksList checks={result.lifts[i].checks} />
        </PrintSection>
      ))}
      <PrintSection title="Site and obstacles">
        <p>
          Wind: {plan.site.windMph ?? "Unknown"} mph; manufacturer's limit:{" "}
          {plan.site.windLimitMph ?? "Unknown"} mph. Outrigger reaction:{" "}
          {plan.site.maxOutriggerLoadLb == null
            ? "Unknown"
            : fmtTons(plan.site.maxOutriggerLoadLb / 2000)}
          ; mat: {fmtLength(plan.site.matWidthFt)} ×{" "}
          {fmtLength(plan.site.matLengthFt)}; allowable bearing:{" "}
          {plan.site.allowableBearingPsf ?? "Unknown"} psf.
        </p>
        <p className="whitespace-pre-wrap">{plan.site.groundNotes}</p>
        <table className="ks-print-table mt-2">
          <thead>
            <tr>
              <th>Obstacle / type</th>
              <th>A X, Y</th>
              <th>B X, Y</th>
              <th>Height / voltage</th>
            </tr>
          </thead>
          <tbody>
            {plan.obstacles.map(o => (
              <tr key={o.id}>
                <td>
                  {o.label} / {o.kind}
                </td>
                <td>
                  {fmtLength(o.a.x)}, {fmtLength(o.a.y)}
                </td>
                <td>
                  {fmtLength(o.b.x)}, {fmtLength(o.b.y)}
                </td>
                <td>
                  {o.kind === "zone" ? "—" : fmtLength(o.height)}
                  {o.kind === "powerline" ? ` / ${o.kv} kV AC` : ""}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </PrintSection>
      {plan.notes && (
        <PrintSection title="Plan notes">
          <p className="whitespace-pre-wrap">{plan.notes}</p>
        </PrintSection>
      )}
      <PrintSection title="Qualified crew review">
        <p>
          Director: {plan.crew.liftDirector || "Not entered"} · Operator:{" "}
          {plan.crew.operator || "Not entered"} · Signal person:{" "}
          {plan.crew.signalPerson || "Not entered"} · Rigger:{" "}
          {plan.crew.rigger || "Not entered"}
        </p>
        <PrintSignatures
          labels={[
            `Lift director · ${plan.crew.liftDirector}`,
            `Operator · ${plan.crew.operator}`,
            `Signal person · ${plan.crew.signalPerson}`,
            `Rigger · ${plan.crew.rigger}`,
          ]}
        />
      </PrintSection>
      <p className="mt-4 font-semibold">{DISCLAIMER}</p>
      <p className="ks-print-muted">
        Point load footprint and boom centerline only. Continuous clearance
        lower bounds omit physical load width, boom width/deflection, dynamic
        amplification and manufacturer-specific procedures. Verify all inputs,
        actual chart configuration, utility requirements and site conditions in
        the field.
      </p>
    </PrintDocument>
  );
}
export default function LiftPrint({ id }: { id: string }) {
  const valid = /^[1-9]\d*$/.test(id),
    q = trpc.lifts.get.useQuery({ id: Number(id) || 1 }, { enabled: valid });
  if (!valid)
    return <ErrorState error={{ message: "Invalid lift plan id." }} />;
  if (q.isLoading) return <Loading label="Preparing lift plan…" />;
  if (q.error) return <ErrorState error={q.error} />;
  if (!q.data?.data)
    return (
      <ErrorState
        error={{ message: q.data?.dataError ?? "Lift plan could not be read." }}
      />
    );
  return <LiftPrintDocument row={q.data} />;
}
