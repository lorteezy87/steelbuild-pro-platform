import { useSearch } from "wouter";
import {
  PrintDocument,
  PrintSection,
  PrintSignatures,
} from "@/components/print/PrintDocument";
import { ErrorState, Loading } from "@/components/ks/Layout";
import {
  HoldsList,
  LookaheadGrid,
  LookaheadLegend,
} from "@/features/lookahead/LookaheadGrid";
import { fmtDate } from "@/lib/format";
import { usePrefs } from "@/lib/prefs";
import { trpc } from "@/lib/trpc";
import { validLookaheadDay } from "@shared/lookahead";
export default function LookaheadPrint({ id }: { id: string }) {
  const search = useSearch();
  const params = new URLSearchParams(search);
  const { prefs } = usePrefs();
  const rawFrom = params.get("from");
  const rawForeman = params.get("foreman");
  const rawJobs = params.get("jobs");
  const validId = id === "all" || /^[1-9]\d*$/.test(id);
  const validFrom = !rawFrom || validLookaheadDay(rawFrom);
  const validForeman = !rawForeman || /^[1-9]\d*$/.test(rawForeman);
  const validJobs =
    rawJobs == null || rawJobs === "" || /^[1-9]\d*(,[1-9]\d*)*$/.test(rawJobs);
  const valid = validId && validFrom && validForeman && validJobs;
  const q = trpc.lookahead.get.useQuery(
    {
      projectIds:
        id !== "all"
          ? [Number(id)]
          : rawJobs != null
            ? rawJobs.split(",").filter(Boolean).map(Number)
            : undefined,
      from: rawFrom || undefined,
      foreman: rawForeman ? Number(rawForeman) : undefined,
      weekStart: prefs.formats.weekStart,
    },
    { enabled: valid }
  );
  const data = q.data;
  return (
    <PrintDocument
      title="3-week look-ahead"
      orientation="landscape"
      ready={valid && !!data && !q.error}
      subtitle="Field huddle · erection work, deliveries and holds"
      meta={
        data
          ? [
              {
                label: "Window",
                value: `${fmtDate(data.window.from)} — ${fmtDate(data.window.to)}`,
                wide: true,
              },
              {
                label: "Foreman / crew",
                value:
                  data.people.find(p => p.id === data.foreman)?.name ??
                  "All crew",
              },
              { label: "As of", value: fmtDate(data.today) },
            ]
          : []
      }
    >
      {!valid ? (
        <ErrorState
          error={{
            message: "This print link has an invalid job, date or crew filter.",
          }}
        />
      ) : q.isLoading ? (
        <Loading label="Preparing field huddle…" />
      ) : q.error ? (
        <ErrorState error={q.error} />
      ) : (
        data && (
          <>
            <PrintSection title="Legend">
              <LookaheadLegend />
            </PrintSection>
            {!data.jobs.length && <p>No visible jobs match these filters.</p>}
            {data.jobs.map(job => (
              <div key={job.id} className="mb-6">
                <PrintSection
                  title={`${job.code ? `${job.code} · ` : ""}${job.name}`}
                >
                  <LookaheadGrid job={job} print />
                </PrintSection>
                <PrintSection title="Holds to resolve">
                  <HoldsList job={job} />
                </PrintSection>
              </div>
            ))}
            <p className="ks-print-muted text-[9px]">
              {data.filterExplanation} RFI holds require log-view permission. No
              financial information included.
            </p>
            <PrintSection title="Huddle notes / commitments">
              <div className="space-y-5 pt-1">
                {[0, 1, 2].map(n => (
                  <div key={n} className="h-4 border-b border-neutral-400" />
                ))}
              </div>
            </PrintSection>
            <PrintSignatures labels={["Foreman"]} />
          </>
        )
      )}
    </PrintDocument>
  );
}
