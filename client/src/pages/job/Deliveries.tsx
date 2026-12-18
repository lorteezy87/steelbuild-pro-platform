import { t } from "@/lib/i18n";
import { Fragment, useEffect, useState } from "react";
import { CardTable } from "@/components/ks/CardTable";
import { Link, useLocation } from "wouter";
import { toast } from "sonner";
import { Plus, Truck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SimpleSelect } from "@/components/ks/Controls";
import {
  EmptyState,
  ErrorState,
  Kpi,
  Loading,
  PageHeader,
  Panel,
} from "@/components/ks/Layout";
import { DeliveryRiskBadge, Pill } from "@/components/ks/Status";
import { ReceiveLoad } from "@/features/deliveries/ReceiveLoad";
import { DeliveryDrawer } from "@/features/deliveries/DeliveryDrawer";
import { errMsg, fmtDateShort, fmtNum, fmtTons } from "@/lib/format";
import { useRefData } from "@/lib/ref";
import { trpc } from "@/lib/trpc";
import { DELIVERY_STATUSES } from "@shared/domain";
import { useJob, useJobInvalidate } from "./JobContext";
import { sortRows, VIEW_COLUMNS } from "@shared/views";
import { useSavedViews } from "@/features/views/useSavedViews";
import { SavedViewsBar } from "@/features/views/SavedViewsBar";
import {
  groupedOrder,
  ViewCells,
  ViewGroupHeader,
} from "@/features/views/ViewTable";

export default function Deliveries() {
  const { projectId, params, can } = useJob();
  const { today } = useRefData();
  const [, navigate] = useLocation();
  const utils = trpc.useUtils();
  const invalidateJob = useJobInvalidate();
  const query = trpc.deliveries.list.useQuery({ projectId });
  const routeLoad =
    params.a && /^\d+$/.test(params.a) ? Number(params.a) : null;
  const [selected, setSelected] = useState<number | "new" | null>(routeLoad);
  useEffect(() => {
    setSelected(routeLoad);
  }, [routeLoad]);
  const [sequence, setSequence] = useState("all");
  const [risk, setRisk] = useState("all");
  const [search, setSearch] = useState("");
  const view = useSavedViews("deliveries", {
    filters: { sequence, risk, search },
    explicitOpener: !!routeLoad,
    apply: c => {
      setSequence((c.filters.sequence as string) ?? "all");
      setRisk(c.filters.risk as string);
      setSearch(c.filters.search as string);
    },
  });
  const columnIds = VIEW_COLUMNS.deliveries.map(c => c.id);
  const [notice, setNotice] = useState<{ id: number; label: string } | null>(
    null
  );
  const refresh = () => {
    void utils.deliveries.list.invalidate({ projectId });
    void invalidateJob(projectId);
    void utils.wf.summary.invalidate({ projectId });
  };
  const update = trpc.deliveries.upsert.useMutation({
    onSuccess: () => {
      refresh();
      toast.success(t("Load updated."));
    },
    onError: e => toast.error(errMsg(e)),
  });
  const [receiving, setReceiving] = useState<number | null>(null);
  const undoReceive = trpc.deliveries.undoReceive.useMutation({
    onSuccess: () => {
      refresh();
      toast.success(t("Receipt undone. The load is back to not received."));
    },
    onError: e => toast.error(errMsg(e)),
  });
  const delay = trpc.deliveries.createDelayNotice.useMutation({
    onSuccess: result => {
      setNotice(result);
      refresh();
      void utils.wf.list.invalidate();
      toast.success(`${result.label} created.`, {
        action: {
          label: t("Open notice"),
          onClick: () => navigate(`/jobs/${projectId}/logs/delay/${result.id}`),
        },
      });
    },
    onError: e => toast.error(errMsg(e)),
  });
  const loads = query.data ?? [];
  const received = loads.filter(
    d =>
      !!d.receivedDate ||
      ["received", "received_short", "damaged"].includes(d.status)
  );
  const sequences = Array.from(
    new Map(
      loads.filter(d => d.sequence).map(d => [d.sequence!.id, d.sequence!])
    ).values()
  );
  const value = (d: (typeof loads)[number], field: string) =>
    field === "sequence"
      ? d.sequence?.name
      : field === "status"
        ? (DELIVERY_STATUSES[d.status as keyof typeof DELIVERY_STATUSES] ??
          d.status)
        : (d as unknown as Record<string, unknown>)[field];
  const rows = groupedOrder(
    sortRows(
      loads.filter(
        d =>
          (sequence === "all" ||
            (sequence === "none"
              ? !d.sequenceTaskId
              : String(d.sequenceTaskId) === sequence)) &&
          (risk === "all" || d.risk === risk) &&
          `${d.loadNumber} ${d.fabricatorName ?? ""} ${d.ticketNumber ?? ""} ${d.shortageNotes ?? ""}`
            .toLowerCase()
            .includes(search.toLowerCase())
      ),
      view.config.sort,
      value
    ),
    view.config,
    value
  );
  return (
    <>
      <PageHeader
        title={t("Fabricator deliveries")}
        subtitle={t(
          "Track loads against the erection sequence need dates. Fabrication by others."
        )}
        actions={
          can("delivery.edit") && (
            <Button size="sm" onClick={() => setSelected("new")}>
              <Plus className="size-4" /> {t("New load")}
            </Button>
          )
        }
      />
      <div className="space-y-4 p-5">
        {notice && (
          <div className="flex items-center gap-3 border border-[var(--ks-rule)] bg-[var(--ks-paper)] px-3 py-2">
            {t("Delay notice created.")}
            <Link
              className="font-medium text-[var(--ks-accent-ink)] underline"
              href={`/jobs/${projectId}/logs/delay/${notice.id}`}
            >
              {notice.label} → Open notice
            </Link>
            <button
              className="ml-auto text-xs"
              onClick={() => setNotice(null)}
              aria-label={t("Dismiss notice link")}
            >
              {t("Dismiss")}
            </button>
          </div>
        )}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Kpi
            label={t("Loads late")}
            value={loads.filter(d => d.risk === "late").length}
            tone="red"
          />
          <Kpi
            label={t("At risk")}
            value={loads.filter(d => d.risk === "at_risk").length}
            tone="amber"
          />
          <Kpi
            label={t("Loads received")}
            value={received.length}
            sub={t("{n} loads planned", { n: loads.length })}
            tone="green"
          />
          <Kpi
            label={t("Tons received / planned")}
            value={`${fmtNum(
              received.reduce((s, d) => s + d.tons, 0),
              1
            )} / ${fmtNum(
              loads.reduce((s, d) => s + d.tons, 0),
              1
            )}`}
            sub={t("Load tonnage; shortages are noted separately.")}
          />
        </div>
        <Panel
          title={t("Load register")}
          actions={<span className="num text-xs">{rows.length} loads</span>}
        >
          <div className="flex flex-wrap gap-2 border-b border-[var(--ks-rule)] p-3">
            <div className="w-64">
              <SimpleSelect
                value={sequence}
                onChange={v => setSequence(v ?? "all")}
                options={[
                  { value: "all", label: t("All sequences") },
                  { value: "none", label: t("Unassigned sequence") },
                  ...sequences.map(s => ({
                    value: String(s.id),
                    label: s.name,
                  })),
                ]}
              />
            </div>
            <div className="w-40">
              <SimpleSelect
                value={risk}
                onChange={v => setRisk(v ?? "all")}
                options={{
                  all: t("All risk"),
                  late: t("Late"),
                  at_risk: t("At risk"),
                  received: t("Received"),
                  ok: "OK",
                }}
              />
            </div>
            <Input
              aria-label={t("Search loads")}
              placeholder={t("Load, fabricator, ticket, notes…")}
              className="max-w-xs bg-[var(--ks-paper)]"
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
            <SavedViewsBar view={view} />
          </div>
          {query.isLoading ? (
            <Loading />
          ) : query.error ? (
            <ErrorState error={query.error} />
          ) : !rows.length ? (
            <EmptyState
              icon={<Truck className="size-6" />}
              title={
                loads.length
                  ? t("No matching loads.")
                  : t("No loads scheduled.")
              }
              body={
                loads.length
                  ? t("Clear the filters to show all loads.")
                  : t(
                      "Add the fabricator's loads and tie each one to an erection sequence."
                    )
              }
            />
          ) : (
            <div className="overflow-x-auto">
              <CardTable className="whitespace-nowrap">
                <thead>
                  <tr>
                    <ViewCells
                      ids={columnIds}
                      columns={view.config.columns}
                      view={view}
                      sortable
                    >
                      {[
                        "Load #",
                        "Sequence",
                        "Fabricator",
                        "Need on site",
                        "Promised",
                        "Shipped",
                        "Received",
                        "Tons",
                        "Pieces",
                        "Ticket #",
                        "Status",
                        "Risk",
                        "Notes",
                      ].map(h => (
                        <th key={h}>{t(h)}</th>
                      ))}
                    </ViewCells>
                    <th>{t("Actions")}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((d, rowIndex) => (
                    <Fragment key={d.id}>
                      <ViewGroupHeader
                        rows={rows}
                        index={rowIndex}
                        groupBy={view.config.groupBy}
                        get={value}
                        colSpan={view.config.columns.length + 1}
                      />
                      <tr
                        key={d.id}
                        className={
                          selected === d.id ? "is-selected" : "cursor-pointer"
                        }
                        onClick={() => setSelected(d.id)}
                      >
                        <ViewCells
                          ids={columnIds}
                          columns={view.config.columns}
                        >
                          <td
                            className={`num font-medium ${d.risk === "late" ? "hazard" : ""}`}
                          >
                            <button
                              className="text-[var(--ks-accent-ink)]"
                              onClick={() => setSelected(d.id)}
                            >
                              {d.loadNumber}
                            </button>
                          </td>
                          <td>{d.sequence?.name ?? "—"}</td>
                          <td>{d.fabricatorName ?? "—"}</td>
                          {[
                            d.needDate,
                            d.promisedDate,
                            d.shippedDate,
                            d.receivedDate,
                          ].map((date, i) => (
                            <td key={i} className="num">
                              {fmtDateShort(date)}
                            </td>
                          ))}
                          <td className="right num">{fmtTons(d.tons)}</td>
                          <td className="right num">{fmtNum(d.pieces)}</td>
                          <td className="num">{d.ticketNumber ?? "—"}</td>
                          <td>
                            <Pill
                              tone={
                                d.status === "received_short" ||
                                d.status === "damaged"
                                  ? "amber"
                                  : "gray"
                              }
                            >
                              {t(
                                DELIVERY_STATUSES[
                                  d.status as keyof typeof DELIVERY_STATUSES
                                ] ?? d.status
                              )}
                            </Pill>
                          </td>
                          <td>
                            <DeliveryRiskBadge value={d.risk} />
                          </td>
                          <td
                            className="max-w-48 truncate"
                            title={d.shortageNotes ?? d.description ?? ""}
                          >
                            {d.shortageNotes || d.description || "—"}
                          </td>
                        </ViewCells>
                        <td onClick={e => e.stopPropagation()}>
                          <div className="flex gap-1">
                            {can("delivery.edit") &&
                              d.status === "scheduled" && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={update.isPending}
                                  onClick={() =>
                                    update.mutate({
                                      id: d.id,
                                      projectId,
                                      loadNumber: d.loadNumber,
                                      shippedDate: today,
                                      status: "shipped",
                                    })
                                  }
                                >
                                  {t("Mark shipped")}
                                </Button>
                              )}
                            {can("delivery.edit") &&
                              ["scheduled", "shipped"].includes(d.status) && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={update.isPending}
                                  onClick={() => setReceiving(d.id)}
                                >
                                  {t("Receive…")}
                                </Button>
                              )}
                            {can("log.create") &&
                              ["late", "at_risk"].includes(d.risk) && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={delay.isPending}
                                  onClick={() =>
                                    delay.mutate({ deliveryId: d.id })
                                  }
                                >
                                  {t("Create delay notice")}
                                </Button>
                              )}
                          </div>
                        </td>
                      </tr>
                    </Fragment>
                  ))}
                </tbody>
              </CardTable>
            </div>
          )}
        </Panel>
      </div>
      {receiving !== null && loads.some(d => d.id === receiving) && (
        <ReceiveLoad
          projectId={projectId}
          load={loads.find(d => d.id === receiving)!}
          onClose={() => setReceiving(null)}
          onReceived={r => {
            const id = receiving;
            setReceiving(null);
            refresh();
            if (r.issue) void utils.wf.list.invalidate();
            toast.success(
              `Load received: ${r.summary}.${r.issue ? ` ${r.issue.label} opened for the fabricator.` : ""}`,
              {
                duration: 10_000,
                action: {
                  label: t("Undo"),
                  onClick: () => undoReceive.mutate({ id, projectId }),
                },
              }
            );
          }}
        />
      )}
      {selected !== null &&
        (selected === "new" || loads.some(d => d.id === selected)) && (
          <DeliveryDrawer
            key={selected}
            projectId={projectId}
            load={loads.find(d => d.id === selected) ?? null}
            editable={can("delivery.edit")}
            onClose={() => {
              setSelected(null);
              if (routeLoad) navigate(`/jobs/${projectId}/deliveries`);
            }}
            onChanged={refresh}
          />
        )}
      {routeLoad &&
        !query.isLoading &&
        !query.error &&
        !loads.some(d => d.id === routeLoad) && (
          <ErrorState error={{ message: t("Load not found on this job.") }} />
        )}
    </>
  );
}
