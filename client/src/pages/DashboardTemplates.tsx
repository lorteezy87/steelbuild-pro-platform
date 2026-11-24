import { useState } from "react";
import { Link, useLocation } from "wouter";
import { ArrowLeft, LayoutTemplate, Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { useRefData } from "@/lib/ref";
import { errMsg } from "@/lib/format";
import {
  PageHeader,
  Panel,
  Field,
  Loading,
  ErrorState,
  EmptyState,
} from "@/components/ks/Layout";
import { ConfirmButton, RecordDrawer } from "@/components/ks/Controls";
import { Pill } from "@/components/ks/Status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  WIDGET_COLUMNS,
  widgetTitle,
} from "@/features/dashboards/WidgetContent";
import { dashboardSelectClass } from "@/features/dashboards/DashboardFilters";
import type { DashboardWidget } from "../../../drizzle/schema";

type Selection = {
  key?: string;
  companyId?: number;
  name: string;
  requiresJob?: boolean;
  reportCount?: number;
  reportWidgetCount?: number;
  unavailableWidgetCount?: number;
};
function TemplatePreview({ widgets }: { widgets: DashboardWidget[] }) {
  return (
    <div
      className="grid grid-cols-12 gap-1.5 bg-[var(--ks-bone)] p-3"
      aria-label="Widget layout preview"
    >
      {widgets.map((w, i) => (
        <div
          key={w.id ?? i}
          style={{ gridColumn: `span ${WIDGET_COLUMNS[w.size]}` }}
          className="flex min-h-12 items-center overflow-hidden border border-[var(--ks-rule)] bg-[var(--ks-paper)] px-2 py-1 text-[10px] leading-tight text-[var(--ks-muted)]"
          title={widgetTitle({ ...w, report: null })}
        >
          <span className="line-clamp-2">
            {widgetTitle({ ...w, report: null })}
          </span>
        </div>
      ))}
    </div>
  );
}
export default function DashboardTemplates() {
  const utils = trpc.useUtils();
  const [, navigate] = useLocation();
  const { isAdmin } = useRefData();
  const q = trpc.boards.templates.useQuery();
  const pickers = trpc.boards.pickers.useQuery();
  const [selection, setSelection] = useState<Selection | null>(null);
  const [name, setName] = useState("");
  const [projectId, setProjectId] = useState("");
  const [category, setCategory] = useState("all");
  const [rename, setRename] = useState<{ id: number; name: string } | null>(
    null
  );
  const create = trpc.boards.createFromTemplate.useMutation({
    onSuccess: async r => {
      await utils.boards.list.invalidate();
      toast.success(r.message);
      navigate(`/dashboards/${r.id}`);
    },
    onError: e => toast.error(errMsg(e)),
  });
  const renameMutation = trpc.boards.renameCompanyTemplate.useMutation({
    onSuccess: async () => {
      setRename(null);
      await utils.boards.templates.invalidate();
      toast.success("Template renamed");
    },
    onError: e => toast.error(errMsg(e)),
  });
  const remove = trpc.boards.removeCompanyTemplate.useMutation({
    onSuccess: async () => {
      await utils.boards.templates.invalidate();
      toast.success("Company template deleted");
    },
    onError: e => toast.error(errMsg(e)),
  });
  const choose = (t: Selection) => {
    setSelection(t);
    setName(t.name);
    setProjectId("");
  };
  const builtins = (q.data?.builtin ?? []).filter(
    t => category === "all" || t.category === category
  );
  const company = (q.data?.company ?? []).filter(
    t => category === "all" || (t.category ?? "Company") === category
  );
  const categories = [
    ...new Set([
      ...(q.data?.builtin ?? []).map(t => t.category),
      ...(q.data?.company ?? []).map(t => t.category ?? "Company"),
    ]),
  ];
  return (
    <div>
      <PageHeader
        eyebrow="Reporting / template library"
        title="Dashboard templates"
        subtitle="Start with a proven steel control room. Every copy is yours, private and fully editable."
        actions={
          <Link href="/dashboards">
            <Button size="sm" variant="outline">
              <ArrowLeft className="size-4" />
              Dashboards
            </Button>
          </Link>
        }
      />
      <div className="space-y-5 p-4 md:p-5">
        <Field label="Category">
          <select
            className={dashboardSelectClass}
            value={category}
            onChange={e => setCategory(e.target.value)}
          >
            <option value="all">All categories</option>
            {categories.map(c => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </Field>
        {q.isLoading ? (
          <Loading />
        ) : q.error ? (
          <ErrorState error={q.error} />
        ) : (
          <>
            <h2 className="ks-section-title">Built-in templates</h2>
            <div className="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
              {builtins.map(t => (
                <Panel
                  key={t.key}
                  title={t.name}
                  actions={<Pill>v{t.version}</Pill>}
                >
                  <TemplatePreview widgets={t.widgets} />
                  <div className="space-y-3 p-4">
                    <div className="text-xs text-[var(--ks-muted)]">
                      {t.category} · {t.widgets.length} widgets
                      {t.requiresJob ? " · Choose one job" : ""}
                    </div>
                    <p className="min-h-12 text-sm">{t.description}</p>
                    <Button className="min-h-12" onClick={() => choose(t)}>
                      <LayoutTemplate className="size-4" />
                      Use template
                    </Button>
                  </div>
                </Panel>
              ))}
            </div>
            <h2 className="ks-section-title">Company templates</h2>
            {company.length ? (
              <div className="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
                {company.map(t => (
                  <Panel
                    key={t.id}
                    title={t.name}
                    actions={
                      isAdmin ? (
                        <>
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label={`Rename ${t.name}`}
                            onClick={() =>
                              setRename({ id: t.id, name: t.name })
                            }
                          >
                            <Pencil className="size-4" />
                          </Button>
                          <ConfirmButton
                            title={`Delete ${t.name}?`}
                            body="Dashboards already created from this template will not change."
                            destructive
                            confirmLabel="Delete"
                            disabled={remove.isPending}
                            onConfirm={() => remove.mutate({ id: t.id })}
                          >
                            <Trash2 className="size-4" />
                          </ConfirmButton>
                        </>
                      ) : (
                        <Pill>Company</Pill>
                      )
                    }
                  >
                    <TemplatePreview widgets={t.widgets} />
                    <div className="space-y-3 p-4">
                      <div className="text-xs text-[var(--ks-muted)]">
                        {t.category ?? "Company"} · {t.widgets.length} widgets
                      </div>
                      <p className="text-sm">
                        {t.description ?? "A company-defined operational view."}
                      </p>
                      <Button
                        className="min-h-12"
                        onClick={() =>
                          choose({
                            companyId: t.id,
                            name: t.name,
                            reportCount: t.reportCount,
                            reportWidgetCount: t.reportWidgetCount,
                            unavailableWidgetCount: t.unavailableWidgetCount,
                          })
                        }
                      >
                        Use template
                      </Button>
                    </div>
                  </Panel>
                ))}
              </div>
            ) : (
              <Panel>
                <EmptyState
                  title="No company templates in this category"
                  body={
                    isAdmin
                      ? "Open a dashboard and choose Save as company template to add one."
                      : "Your administrators can publish company templates here."
                  }
                />
              </Panel>
            )}
          </>
        )}
      </div>
      <RecordDrawer
        open={!!selection}
        onOpenChange={open => {
          if (!open) setSelection(null);
        }}
        title="Create your private dashboard"
        eyebrow="Dashboard / template copy"
        width={500}
        footer={
          <Button
            disabled={
              !name.trim() ||
              create.isPending ||
              (!!selection?.requiresJob && !projectId)
            }
            onClick={() => {
              if (!selection) return;
              create.mutate({
                key: selection.key,
                companyId: selection.companyId,
                name: name.trim(),
                projectId: projectId ? Number(projectId) : undefined,
              });
            }}
          >
            {create.isPending ? "Creating…" : "Create private copy"}
          </Button>
        }
      >
        <div className="space-y-4">
          <Field label="Dashboard name">
            <Input
              value={name}
              maxLength={200}
              onChange={e => setName(e.target.value)}
            />
          </Field>
          <Field
            label={selection?.requiresJob ? "Job (required)" : "Job (optional)"}
          >
            <select
              className={`${dashboardSelectClass} w-full`}
              value={projectId}
              onChange={e => setProjectId(e.target.value)}
            >
              <option value="">
                {selection?.requiresJob
                  ? "Choose one visible job"
                  : "Use template defaults"}
              </option>
              {(pickers.data?.jobs ?? []).map(j => (
                <option key={j.id} value={j.id}>
                  {j.code ? `${j.code} · ` : ""}
                  {j.name}
                </option>
              ))}
            </select>
          </Field>
          {selection?.reportCount ? (
            <p className="text-sm text-[var(--ks-muted)]">
              {pickers.data?.canCreateReports
                ? `${selection.reportCount} private saved reports will also be created, owned by you. Saved-report widgets and report-backed KPIs will use your new copies, not the template author's reports.`
                : selection.companyId
                  ? "You do not have report creation access. Report-dependent widgets will be replaced with explanatory notes. Built-in widgets, built-in KPIs and notes will be kept."
                  : "You do not have report creation access. This copy will use built-in widgets, built-in KPIs and note fallbacks instead of saved reports."}
            </p>
          ) : null}
          {selection?.companyId && !!selection.unavailableWidgetCount && (
            <p className="text-sm text-[var(--ks-muted)]">
              {selection.unavailableWidgetCount} report-dependent widgets have
              no saved report definition in this older or incomplete template
              and will be replaced with explanatory notes. Ask an administrator
              to save a new template to include those reports.
            </p>
          )}
          <p className="text-sm text-[var(--ks-muted)]">
            Nothing is shared until you change your dashboard's visibility.
            Future template updates do not overwrite your copy.
          </p>
        </div>
      </RecordDrawer>
      <RecordDrawer
        open={!!rename}
        onOpenChange={open => {
          if (!open) setRename(null);
        }}
        title="Rename company template"
        width={480}
        footer={
          <Button
            disabled={!rename?.name.trim() || renameMutation.isPending}
            onClick={() => {
              if (rename) renameMutation.mutate(rename);
            }}
          >
            Save name
          </Button>
        }
      >
        <Field label="Name">
          <Input
            value={rename?.name ?? ""}
            maxLength={200}
            onChange={e =>
              setRename(r => (r ? { ...r, name: e.target.value } : null))
            }
          />
        </Field>
      </RecordDrawer>
    </div>
  );
}
