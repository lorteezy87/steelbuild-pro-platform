import { t } from "@/lib/i18n";
import { useState } from "react";
import { useLocation } from "wouter";
import { HardHat, Plus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CardTable } from "@/components/ks/CardTable";
import { SimpleSelect } from "@/components/ks/Controls";
import {
  EmptyState,
  ErrorState,
  Loading,
  PageHeader,
  Panel,
} from "@/components/ks/Layout";
import { Pill } from "@/components/ks/Status";
import { SafetyFormEditor } from "@/features/safety/SafetyFormEditor";
import { fmtDate } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import type { SafetyFormKind } from "@shared/safety";
import { useJob } from "./JobContext";

/**
 * Page pattern: List / Index. The job's JHAs and toolbox talks, newest first; a form opens in a slide-over
 * (/jobs/:id/safety/:formId, or new-jha / new-toolbox).
 */
export default function Safety() {
  const { projectId, params } = useJob();
  const [, navigate] = useLocation();
  const q = trpc.safety.forms.list.useQuery({ projectId });
  const [kind, setKind] = useState<"all" | SafetyFormKind>("all");
  const [search, setSearch] = useState("");
  const base = `/jobs/${projectId}/safety`;
  const id = params.a && /^\d+$/.test(params.a) ? Number(params.a) : null;
  const newKind =
    params.a === "new-jha"
      ? "jha"
      : params.a === "new-toolbox"
        ? "toolbox"
        : null;
  const needle = search.trim().toLowerCase();
  const rows = (q.data?.forms ?? []).filter(
    f =>
      (kind === "all" || f.kind === kind) &&
      (!needle ||
        `${f.title} ${f.taskName ?? ""} ${f.leaderName ?? ""}`
          .toLowerCase()
          .includes(needle))
  );
  const canWrite = q.data?.canWrite ?? false;
  return (
    <>
      <PageHeader
        title={t("Safety: JHAs and toolbox talks")}
        subtitle={t(
          "Plan the day's hazards and controls, hold the toolbox talk, and sign the crew in on your phone."
        )}
        actions={
          canWrite && (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => navigate(`${base}/new-jha`)}>
                <Plus className="size-4" />
                {t("New JHA")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => navigate(`${base}/new-toolbox`)}
              >
                <Plus className="size-4" />
                {t("New toolbox talk")}
              </Button>
            </div>
          )
        }
      />
      <div className="space-y-4 p-5">
        <Panel
          title={t("Safety forms")}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <label className="relative flex items-center">
                <Search
                  aria-hidden
                  className="absolute left-2 size-4 text-[var(--ks-muted)]"
                />
                <span className="sr-only sm:not-sr-only sm:mr-2 sm:text-[13px]">
                  {t("Search")}
                </span>
                <Input
                  className="h-9 w-48 pl-8 sm:pl-2"
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                />
              </label>
              <div className="w-44">
                <SimpleSelect
                  value={kind}
                  onChange={v => setKind(v ?? "all")}
                  options={{
                    all: t("All forms"),
                    jha: t("JHAs"),
                    toolbox: t("Toolbox talks"),
                  }}
                />
              </div>
            </div>
          }
        >
          {q.isLoading ? (
            <Loading />
          ) : q.error ? (
            <ErrorState error={q.error} />
          ) : !rows.length ? (
            <EmptyState
              icon={<HardHat className="size-6" />}
              title={
                q.data?.forms.length
                  ? t("Nothing matches.")
                  : t("No safety forms yet.")
              }
              body={
                q.data?.forms.length
                  ? t("Clear the search or pick All forms.")
                  : t(
                      "Start today's JHA from a steel erection template, or pick a toolbox talk topic."
                    )
              }
            />
          ) : (
            <div className="overflow-x-auto">
              <CardTable>
                <thead>
                  <tr>
                    <th>{t("Date")}</th>
                    <th>{t("Form")}</th>
                    <th>{t("Work or topic")}</th>
                    <th>{t("Sequence")}</th>
                    <th>{t("Status")}</th>
                    <th className="right">{t("Signed in")}</th>
                    <th>{t("Led by")}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(f => (
                    <tr
                      key={f.id}
                      className={id === f.id ? "is-selected" : "cursor-pointer"}
                      onClick={() => navigate(`${base}/${f.id}`)}
                    >
                      <td className="num">
                        <button
                          className="font-medium text-[var(--ks-accent-ink)]"
                          onClick={() => navigate(`${base}/${f.id}`)}
                        >
                          {fmtDate(f.formDate)}
                        </button>
                      </td>
                      <td>{f.kind === "jha" ? t("JHA") : t("Toolbox talk")}</td>
                      <td>{f.title}</td>
                      <td>{f.taskName ?? "—"}</td>
                      <td>
                        <Pill tone={f.status === "done" ? "green" : "amber"}>
                          {f.status === "done" ? t("Done") : t("Draft")}
                        </Pill>
                      </td>
                      <td className="right num">{f.signed}</td>
                      <td>{f.leaderName ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </CardTable>
            </div>
          )}
        </Panel>
      </div>
      {q.data && (id || (newKind && canWrite)) && (
        <SafetyFormEditor
          key={id ?? newKind}
          projectId={projectId}
          formId={id}
          newKind={newKind}
          today={q.data.today}
          onClose={() => navigate(base)}
          onSaved={fid => navigate(`${base}/${fid}`)}
        />
      )}
      {params.a && !id && !newKind && (
        <ErrorState error={{ message: t("That safety form was not found.") }} />
      )}
    </>
  );
}
