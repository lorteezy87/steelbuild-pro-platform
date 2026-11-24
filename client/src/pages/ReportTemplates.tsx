import { useState } from "react";
import { Link, useLocation } from "wouter";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { useRefData } from "@/lib/ref";
import { errMsg } from "@/lib/format";
import {
  PageHeader,
  Panel,
  Loading,
  ErrorState,
  EmptyState,
} from "@/components/ks/Layout";
import { RecordDrawer } from "@/components/ks/Controls";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { REPORT_SOURCES, type SourceKey } from "@shared/reports";
import type { ReportTemplate } from "@shared/reportTemplates";
import { ReportResult } from "@/features/reports/ReportResult";
import {
  exportCsv,
  exportXlsx,
  normalizeConfig,
  type ReportRunParams,
} from "@/features/reports/model";
import {
  RunParameters,
  paramsFromSearch,
  reflectParams,
  runParametersReady,
} from "@/features/reports/RunParameters";
import { templateKeyFromSearch } from "@/features/reports/parameters";

function RunOnce({
  template,
  onClose,
}: {
  template: ReportTemplate;
  onClose: () => void;
}) {
  const config = normalizeConfig(template.config);
  const [params, setParams] = useState<ReportRunParams>(paramsFromSearch);
  const [applied, setApplied] = useState<ReportRunParams>(paramsFromSearch);
  const [ready, setReady] = useState(() =>
    runParametersReady(config, window.location.search)
  );
  const [exporting, setExporting] = useState(false);
  const run = trpc.reports.run.useQuery(
    { config, params: applied },
    { enabled: ready, retry: false }
  );
  return (
    <RecordDrawer
      open
      onOpenChange={open => {
        if (!open) onClose();
      }}
      title={template.name}
      eyebrow="Template / run once · not saved"
      width={1000}
      actions={
        ready &&
        run.data &&
        !run.error && (
          <>
            <Button
              size="sm"
              variant="outline"
              disabled={run.isFetching}
              onClick={() => run.data && exportCsv(run.data, template.name)}
            >
              CSV
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={exporting || run.isFetching}
              onClick={async () => {
                if (!run.data) return;
                setExporting(true);
                try {
                  await exportXlsx(run.data, template.name);
                } catch (e) {
                  toast.error(errMsg(e));
                } finally {
                  setExporting(false);
                }
              }}
            >
              Excel
            </Button>
          </>
        )
      }
    >
      <p className="mb-4 text-sm text-muted-foreground">
        {template.description}
      </p>
      {(config.params?.askJob || config.params?.askRange) && (
        <div className="mb-4 space-y-3">
          <RunParameters
            config={config}
            value={params}
            onChange={p => {
              setParams(p);
              setReady(false);
            }}
          />
          <Button
            disabled={!!params.from && !!params.to && params.from > params.to}
            onClick={() => {
              setApplied(params);
              reflectParams(params);
              setReady(true);
            }}
          >
            Run report
          </Button>
        </div>
      )}
      {!ready ? (
        <EmptyState
          title="Choose run parameters"
          body="Select your job and date range, or choose all visible jobs and all dates."
        />
      ) : run.isLoading ? (
        <Loading />
      ) : run.error ? (
        <ErrorState error={run.error} />
      ) : (
        run.data && <ReportResult result={run.data} config={config} />
      )}
    </RecordDrawer>
  );
}
export default function ReportTemplates() {
  const q = trpc.reports.templates.useQuery();
  const { canGlobal } = useRefData();
  const [, navigate] = useLocation();
  const utils = trpc.useUtils();
  const [search, setSearch] = useState("");
  const [runningKey, setRunningKey] = useState<string | null>(() =>
    templateKeyFromSearch(window.location.search)
  );
  const running = q.data?.find(t => t.key === runningKey);
  const save = trpc.reports.save.useMutation({
    onSuccess: r => {
      void utils.reports.list.invalidate();
      toast.success("Your private report copy is ready");
      navigate(`/reports/${r.id}`);
    },
    onError: e => toast.error(errMsg(e)),
  });
  const templates =
    q.data?.filter(t =>
      `${t.name} ${t.description}`.toLowerCase().includes(search.toLowerCase())
    ) ?? [];
  return (
    <div>
      <PageHeader
        eyebrow="Reporting / templates"
        title="Report templates"
        subtitle="Steel erection reports ready to run. Copies are private until you choose to share them."
        actions={
          <Link href="/reports">
            <Button variant="outline" size="sm">
              Report library
            </Button>
          </Link>
        }
      />
      <div className="space-y-4 p-5">
        <Input
          aria-label="Search report templates"
          placeholder="Find a template…"
          value={search}
          onChange={e => setSearch(e.target.value)}
          className="max-w-sm"
        />
        {q.isLoading ? (
          <Loading />
        ) : q.error ? (
          <ErrorState error={q.error} />
        ) : !templates.length ? (
          <EmptyState
            title="No matching templates"
            body="Try a different search. Templates respect your source access."
          />
        ) : (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {templates.map(t => (
              <Panel
                key={t.key}
                title={t.name}
                bodyClassName="flex flex-col gap-3 p-4"
              >
                <div className="text-xs text-muted-foreground">
                  {REPORT_SOURCES[t.config.source as SourceKey]?.label} ·
                  Version {t.version}
                </div>
                <p className="min-h-20 text-sm text-muted-foreground">
                  {t.description}
                </p>
                <div className="flex flex-wrap gap-2">
                  {canGlobal("report.create") && (
                    <Button
                      size="sm"
                      disabled={save.isPending}
                      onClick={() =>
                        save.mutate({
                          name: t.name,
                          description: t.description,
                          isShared: false,
                          config: normalizeConfig(t.config),
                        })
                      }
                    >
                      Use template
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      window.history.replaceState(
                        window.history.state,
                        "",
                        `/reports/templates?run=${encodeURIComponent(t.key)}`
                      );
                      setRunningKey(t.key);
                    }}
                  >
                    Run once
                  </Button>
                </div>
              </Panel>
            ))}
          </div>
        )}
        {!canGlobal("report.create") && (
          <p className="text-sm text-muted-foreground">
            You can run templates without saving. Creating a private copy
            requires report.create access.
          </p>
        )}
        {runningKey && !running && !q.isLoading && !q.error && (
          <EmptyState
            title="Template unavailable"
            body="This template does not exist or your source access has changed."
          />
        )}
      </div>
      {running && (
        <RunOnce
          key={running.key}
          template={running}
          onClose={() => {
            setRunningKey(null);
            window.history.replaceState(
              window.history.state,
              "",
              "/reports/templates"
            );
          }}
        />
      )}
    </div>
  );
}
