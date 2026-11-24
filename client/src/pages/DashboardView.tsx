import { PRINT_TAB } from "@/lib/links";
import { useEffect, useState } from "react";
import { Link, useLocation } from "wouter";
import {
  ArrowLeft,
  Home,
  Pencil,
  Printer,
  RefreshCw,
  Save,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { useRefData, type RouterOutputs } from "@/lib/ref";
import { usePrefs } from "@/lib/prefs";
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
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Pill } from "@/components/ks/Status";
import { DASHBOARD_WIDGET_CAP } from "@shared/reports";
import {
  dashboardFiltersSchema,
  dashboardWidgetsSchema,
  type DashboardFiltersInput,
} from "@shared/dashboardWidgets";
import type { DashboardWidget } from "../../../drizzle/schema";
import {
  DashboardFilters,
  dashboardSelectClass,
} from "@/features/dashboards/DashboardFilters";
import {
  WidgetContent,
  WIDGET_SPANS,
  widgetTitle,
} from "@/features/dashboards/WidgetContent";
import {
  editWidgets,
  WidgetEditor,
  WidgetPicker,
} from "@/features/dashboards/WidgetEditor";

export default function DashboardView({
  params,
}: {
  params?: { id?: string };
}) {
  const id = Number(params?.id);
  const [filters, setFilters] = useState<DashboardFiltersInput>();
  useEffect(() => setFilters(undefined), [id]);
  const q = trpc.boards.get.useQuery(
    { id: id || 1, filters },
    {
      enabled: Number.isFinite(id) && id > 0,
      refetchOnWindowFocus: false,
      placeholderData: previous => (previous?.id === id ? previous : undefined),
    }
  );
  if (!Number.isFinite(id) || id <= 0)
    return <ErrorState error={new Error("Invalid dashboard ID")} />;
  if (!q.data && q.isLoading) return <Loading />;
  if (!q.data && q.error) return <ErrorState error={q.error} />;
  return q.data ? (
    <Dashboard
      key={id}
      dashboard={q.data}
      filters={filters ?? dashboardFiltersSchema.parse(q.data.filters ?? {})}
      setFilters={setFilters}
      refresh={() => void q.refetch()}
      fetching={q.isFetching}
      fetchError={q.error}
    />
  ) : null;
}
function Dashboard({
  dashboard: b,
  filters,
  setFilters,
  refresh,
  fetching,
  fetchError,
}: {
  dashboard: RouterOutputs["boards"]["get"];
  filters: DashboardFiltersInput;
  setFilters: (f: DashboardFiltersInput | undefined) => void;
  refresh: () => void;
  fetching: boolean;
  fetchError: unknown;
}) {
  const utils = trpc.useUtils();
  const [, navigate] = useLocation();
  const { prefs, update: updatePrefs, saving: prefsSaving } = usePrefs();
  const { isAdmin } = useRefData();
  const pickers = trpc.boards.pickers.useQuery(undefined, {
    staleTime: 60_000,
  });
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(b.name);
  const [description, setDescription] = useState(b.description ?? "");
  const [visibility, setVisibility] = useState(
    b.isShared ? (b.shareRoleIds?.length ? "roles" : "everyone") : "private"
  );
  const [roleIds, setRoleIds] = useState(b.shareRoleIds ?? []);
  const [widgets, setWidgets] = useState<DashboardWidget[]>(() =>
    editWidgets(b.widgets)
  );
  const [revision, setRevision] = useState(b.updatedAt);
  const [originalFilters, setOriginalFilters] = useState(filters);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [templateName, setTemplateName] = useState(b.name);
  const [previewDraft, setPreviewDraft] = useState({ widgets, filters });
  useEffect(() => {
    const t = setTimeout(() => setPreviewDraft({ widgets, filters }), 300);
    return () => clearTimeout(t);
  }, [widgets, filters]);
  const parsed = dashboardWidgetsSchema.safeParse(previewDraft.widgets);
  const preview = trpc.boards.preview.useQuery(
    {
      widgets: parsed.success ? parsed.data : [],
      filters: previewDraft.filters,
    },
    { enabled: editing && parsed.success, refetchOnWindowFocus: false }
  );
  const save = trpc.boards.save.useMutation({
    onSuccess: async () => {
      setEditing(false);
      setFilters(undefined);
      await Promise.all([
        utils.boards.get.invalidate(),
        utils.boards.list.invalidate(),
      ]);
      toast.success("Dashboard saved");
    },
    onError: e => toast.error(errMsg(e)),
  });
  const remove = trpc.boards.remove.useMutation({
    onSuccess: async () => {
      await utils.boards.list.invalidate();
      toast.success("Dashboard deleted");
      navigate("/dashboards");
    },
    onError: e => toast.error(errMsg(e)),
  });
  const companyTemplate = trpc.boards.saveCompanyTemplate.useMutation({
    onSuccess: async () => {
      await utils.boards.templates.invalidate();
      setTemplateOpen(false);
      toast.success("Company template saved");
    },
    onError: e => toast.error(errMsg(e)),
  });
  const startEdit = () => {
    setName(b.name);
    setDescription(b.description ?? "");
    setVisibility(
      b.isShared ? (b.shareRoleIds?.length ? "roles" : "everyone") : "private"
    );
    setRoleIds(b.shareRoleIds ?? []);
    setWidgets(editWidgets(b.widgets));
    setRevision(b.updatedAt);
    setOriginalFilters(filters);
    setEditing(true);
  };
  const saveDashboard = () => {
    const validated = dashboardWidgetsSchema.safeParse(widgets);
    if (!validated.success)
      return toast.error(validated.error.issues.map(i => i.message).join("; "));
    save.mutate({
      id: b.id,
      expectedUpdatedAt: revision,
      name: name.trim(),
      description,
      isShared: visibility !== "private",
      shareRoleIds: visibility === "roles" ? roleIds : [],
      filters,
      widgets: validated.data,
    });
  };
  const saveFilters = () => {
    const rawWidgets = dashboardWidgetsSchema.safeParse(editWidgets(b.widgets));
    if (!rawWidgets.success)
      return toast.error(
        "Edit the dashboard to repair invalid widgets before saving defaults."
      );
    save.mutate({
      id: b.id,
      expectedUpdatedAt: b.updatedAt,
      name: b.name,
      description: b.description,
      isShared: b.isShared,
      shareRoleIds: b.shareRoleIds,
      filters,
      widgets: rawWidgets.data,
    });
  };
  const isHome = prefs.home.startPage === `/dashboards/${b.id}`;
  const printUrl = `/print/dashboard/${b.id}?filters=${encodeURIComponent(JSON.stringify(filters))}`;
  return (
    <div>
      <PageHeader
        eyebrow="Reporting / dashboard"
        title={
          editing ? (
            "Edit dashboard"
          ) : (
            <span>
              {b.name}
              {isHome && (
                <span className="ml-2 align-middle">
                  <Pill>Home</Pill>
                </span>
              )}
            </span>
          )
        }
        subtitle={`${editing ? widgets.length : b.widgets.length} / ${DASHBOARD_WIDGET_CAP} widgets · ${editing ? "Unsaved changes" : b.isShared ? (b.shareRoleIds?.length ? "Shared with selected roles" : "Shared with everyone") : "Private"}`}
        actions={
          <>
            <Link href="/dashboards">
              <Button size="sm" variant="outline">
                <ArrowLeft className="size-4" />
                Dashboards
              </Button>
            </Link>
            {editing ? (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={save.isPending}
                  onClick={() => {
                    setEditing(false);
                    setFilters(originalFilters);
                  }}
                >
                  Cancel
                </Button>
                <Button
                  size="sm"
                  disabled={
                    !name.trim() ||
                    save.isPending ||
                    (visibility === "roles" && !roleIds.length)
                  }
                  onClick={saveDashboard}
                >
                  <Save className="size-4" />
                  {save.isPending ? "Saving…" : "Save dashboard"}
                </Button>
              </>
            ) : (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={refresh}
                  disabled={fetching}
                >
                  <RefreshCw className="size-4" />
                  Refresh
                </Button>
                <a href={printUrl} target={PRINT_TAB}>
                  <Button size="sm" variant="outline">
                    <Printer className="size-4" />
                    Print / PDF
                  </Button>
                </a>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={isHome || prefsSaving}
                  onClick={() => {
                    void updatePrefs({
                      home: { startPage: `/dashboards/${b.id}` },
                    })
                      .then(() =>
                        toast.success("This dashboard is now your home page")
                      )
                      .catch(e => toast.error(errMsg(e)));
                  }}
                >
                  <Home className="size-4" />
                  {isHome ? "My home" : "Set as my home"}
                </Button>
                {b.canEdit && (
                  <Button size="sm" onClick={startEdit}>
                    <Pencil className="size-4" />
                    Edit
                  </Button>
                )}
                {isAdmin && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setTemplateName(b.name);
                      setTemplateOpen(true);
                    }}
                  >
                    Save as company template
                  </Button>
                )}
              </>
            )}
            {b.canEdit && !editing && (
              <ConfirmButton
                title={`Delete ${b.name}?`}
                body="Saved reports will remain available."
                destructive
                confirmLabel="Delete"
                disabled={remove.isPending}
                onConfirm={() => remove.mutate({ id: b.id })}
              >
                <Trash2 className="size-4" />
              </ConfirmButton>
            )}
          </>
        }
      />
      <div className="space-y-4 p-4 md:p-5">
        {b.description && !editing && (
          <p className="whitespace-pre-wrap text-sm text-[var(--ks-muted)]">
            {b.description}
          </p>
        )}
        {fetchError ? <ErrorState error={fetchError} /> : null}
        {editing && (
          <Panel title="Dashboard settings" bodyClassName="space-y-4 p-4">
            <div className="grid gap-3 md:grid-cols-2">
              <Field label="Name">
                <Input
                  value={name}
                  maxLength={200}
                  onChange={e => setName(e.target.value)}
                />
              </Field>
              <Field label="Visibility">
                <select
                  className={`${dashboardSelectClass} w-full`}
                  value={visibility}
                  onChange={e => setVisibility(e.target.value)}
                >
                  <option value="private">
                    Private · only you and administrators
                  </option>
                  <option value="everyone">Shared · everyone</option>
                  <option value="roles">Shared · chosen security roles</option>
                </select>
              </Field>
            </div>
            <Field label="Description">
              <textarea
                className={`${dashboardSelectClass} min-h-20 w-full py-2`}
                value={description}
                maxLength={4000}
                onChange={e => setDescription(e.target.value)}
              />
            </Field>
            {visibility === "roles" && (
              <fieldset>
                <legend className="mb-2 text-sm font-medium">
                  Security roles (any scope)
                </legend>
                <div className="flex flex-wrap gap-3">
                  {(pickers.data?.roles ?? []).map(r => (
                    <label
                      className="flex min-h-12 items-center gap-2 text-sm"
                      key={r.id}
                    >
                      <input
                        type="checkbox"
                        checked={roleIds.includes(r.id)}
                        onChange={e =>
                          setRoleIds(
                            e.target.checked
                              ? [...roleIds, r.id]
                              : roleIds.filter(id => id !== r.id)
                          )
                        }
                      />
                      {r.key.replaceAll("_", " ")}
                    </label>
                  ))}
                </div>
                {!roleIds.length && (
                  <p
                    role="alert"
                    className="text-sm text-[var(--ks-red-strong)]"
                  >
                    Choose at least one security role.
                  </p>
                )}
              </fieldset>
            )}
            <WidgetPicker
              count={widgets.length}
              onAdd={w => setWidgets([...widgets, w])}
            />
          </Panel>
        )}
        <Panel
          title="Dashboard filters"
          actions={
            !editing && (
              <>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setFilters(undefined)}
                >
                  Reset to defaults
                </Button>
                {b.canEdit && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={save.isPending}
                    onClick={saveFilters}
                  >
                    Save as defaults
                  </Button>
                )}
              </>
            )
          }
          bodyClassName="p-4"
        >
          <DashboardFilters value={filters} onChange={setFilters} />
          {fetching && (
            <p role="status" className="mt-2 text-xs text-[var(--ks-muted)]">
              Updating widget data…
            </p>
          )}
        </Panel>
        {editing ? (
          <>
            {!parsed.success && (
              <ErrorState
                error={
                  new Error(parsed.error.issues.map(i => i.message).join("; "))
                }
              />
            )}
            {preview.error && <ErrorState error={preview.error} />}
            <WidgetEditor
              widgets={widgets}
              onChange={setWidgets}
              preview={preview.data?.widgets}
            />
          </>
        ) : (
          <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-12">
            {b.widgets.map((w, i) => (
              <Panel
                key={w.id ?? `${i}-${w.reportId}`}
                className={WIDGET_SPANS[w.size]}
                title={widgetTitle(w)}
                actions={
                  w.report ? (
                    <Link
                      href={`/reports/${w.report.id}`}
                      className="text-xs hover:underline"
                    >
                      Open report
                    </Link>
                  ) : undefined
                }
              >
                <WidgetContent widget={w} />
              </Panel>
            ))}
          </div>
        )}
        {!(editing ? widgets.length : b.widgets.length) && (
          <Panel>
            <EmptyState
              title="No widgets yet"
              body={
                b.canEdit
                  ? "Edit this dashboard to add steel widgets, KPIs, saved reports or notes."
                  : "The dashboard owner has not added widgets."
              }
              action={
                !editing && b.canEdit ? (
                  <Button onClick={startEdit}>Add widgets</Button>
                ) : undefined
              }
            />
          </Panel>
        )}
      </div>
      <RecordDrawer
        open={templateOpen}
        onOpenChange={setTemplateOpen}
        title="Save company template"
        eyebrow="Dashboard / company template"
        width={480}
        footer={
          <Button
            disabled={!templateName.trim() || companyTemplate.isPending}
            onClick={() =>
              companyTemplate.mutate({ id: b.id, name: templateName.trim() })
            }
          >
            Save template
          </Button>
        }
      >
        <Field label="Template name">
          <Input
            value={templateName}
            maxLength={200}
            onChange={e => setTemplateName(e.target.value)}
          />
        </Field>
        <p className="mt-3 text-sm text-[var(--ks-muted)]">
          The template copies saved structure and defaults, not widget results.
          Other users still need permission to see referenced reports and job
          data.
        </p>
      </RecordDrawer>
    </div>
  );
}
