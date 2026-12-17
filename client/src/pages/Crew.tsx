import { Loading, PageHeader, TabStrip } from "@/components/ks/Layout";
import { Certifications } from "@/features/crew/Certifications";
import { CrewHistory } from "@/features/crew/CrewHistory";
import { CrewHours } from "@/features/crew/CrewHours";
import { CrewRoster } from "@/features/crew/CrewRoster";
import { ManpowerBoard } from "@/features/crew/ManpowerBoard";
import { useRefData } from "@/lib/ref";
import { useLocation } from "wouter";

const TABS = [
  { key: "hours", label: "Enter hours", path: "/crew" },
  { key: "roster", label: "Weekly roster", path: "/crew/roster" },
  {
    key: "lookahead",
    label: "3-week manpower look-ahead",
    path: "/crew/lookahead",
  },
  { key: "history", label: "Hours history", path: "/crew/history" },
  { key: "certs", label: "Certifications", path: "/crew/certs" },
] as const;

/**
 * Crew hours and manpower, in one place: enter the week's hours by job, see every change ever made
 * to them, and plan the next three weeks of headcount against who is in the register.
 */
export default function Crew({ params }: { params: { tab?: string } }) {
  const [, navigate] = useLocation();
  const { ref } = useRefData();
  const tabs = TABS.filter(t =>
    t.key === "lookahead"
      ? ref?.me.plansManpower
      : t.key === "certs"
        ? ref?.me.keepsCerts
        : ref?.me.entersCrewHours
  );
  const requested = TABS.find(t => t.key === params.tab)?.key ?? "hours";
  const active = tabs.some(t => t.key === requested)
    ? requested
    : (tabs[0]?.key ?? null);
  if (!ref) return <Loading />;
  if (!active)
    return (
      <>
        <PageHeader eyebrow="Crew" title="Crew hours & manpower" />
        <div className="p-6">
          <div className="ks-panel px-6 py-10 text-center text-sm">
            Crew hours are entered by a job's project manager or someone who may
            approve time on it, and manpower is planned by project managers. You
            do not have either on any job. Your own hours go on the Timesheet.
          </div>
        </div>
      </>
    );
  return (
    <>
      <PageHeader
        eyebrow="Crew"
        title="Crew hours & manpower"
        subtitle={
          active === "hours"
            ? "Enter each worker's regular and overtime hours by job for the week. Saved hours count toward job cost."
            : active === "roster"
              ? "Everyone in the register: hours each day across all jobs, and the total for the week."
              : active === "lookahead"
                ? "People available from the register against what each job needs, day by day for three weeks."
                : active === "certs"
                  ? "Each hand's training cards and when they expire. Expired cards also show at JHA and toolbox talk sign-in."
                  : "Every hour added, changed or removed, with who did it and when."
        }
        className="border-b-0 pb-3"
      />
      <TabStrip
        className="bg-[var(--ks-paper)] px-6"
        tabs={tabs.map(t => ({ key: t.key, label: t.label }))}
        active={active}
        onSelect={key => navigate(TABS.find(t => t.key === key)!.path)}
      />
      {active === "hours" ? (
        <CrewHours />
      ) : active === "roster" ? (
        <CrewRoster />
      ) : active === "lookahead" ? (
        <ManpowerBoard />
      ) : active === "certs" ? (
        <Certifications />
      ) : (
        <CrewHistory />
      )}
    </>
  );
}
