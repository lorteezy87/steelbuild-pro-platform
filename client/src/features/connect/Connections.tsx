import { confirmAction } from "@/components/ks/confirmAction";
import { Panel } from "@/components/ks/Layout";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  rememberReturn,
  takeReturn,
} from "@/features/procore/ProcoreConnection";
import { errMsg, fmtDateTime } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { RefreshCw } from "lucide-react";
import { toast } from "sonner";

export { takeReturn };
export type ProviderKey = "microsoft" | "google";

/** What each connection is for, and what it can and cannot touch, in the person's terms. */
const ABOUT: Record<
  ProviderKey,
  { does: string; limits: string; onDisconnect: string; calendar: string }
> = {
  microsoft: {
    does: "Bring files in from OneDrive, file Outlook emails on a job, and keep a job's deliveries and milestones on your Outlook calendar.",
    limits:
      "You sign in with your own Microsoft account. SteelBuild Pro reads only the files and emails you pick. It cannot send mail or change your files, and it writes only to a calendar of its own named SteelBuild Pro.",
    onDisconnect:
      "SteelBuild Pro's calendar entries are removed from your calendar and the stored sign-in is destroyed. Documents already filed on jobs stay on those jobs. Nothing else changes in your Microsoft account.",
    calendar: "Outlook calendar",
  },
  google: {
    does: "Keep a job's deliveries and milestones on your Google Calendar.",
    limits:
      "You sign in with your own Google account. SteelBuild Pro makes one calendar of its own named SteelBuild Pro and works only in that. It cannot see your other calendars, your mail or your files.",
    onDisconnect:
      "SteelBuild Pro's calendar entries are removed from your calendar, the sign-in is ended at Google and the stored copy is destroyed. Nothing else changes in your Google account.",
    calendar: "Google Calendar",
  },
};

/** Start a sign-in at an outside service, coming back to this page afterwards. */
export function useConnect() {
  const begin = trpc.connect.begin.useMutation();
  return {
    busy: begin.isPending,
    connect: async (provider: ProviderKey, returnTo: string) => {
      try {
        const { url } = await begin.mutateAsync({ provider });
        rememberReturn(returnTo);
        window.location.assign(url);
      } catch (error) {
        toast.error(errMsg(error));
      }
    },
  };
}

/** Whether this person can use a service right now: offered by the server, and connected. */
export function useConnection(provider: ProviderKey) {
  const status = trpc.connect.status.useQuery(undefined, { staleTime: 60_000 });
  const mine = status.data?.find(s => s.key === provider);
  return {
    available: !!mine?.available,
    connected: !!mine?.connected,
    account: mine?.account ?? null,
    label: mine?.label ?? "",
  };
}

/** Settings: the outside accounts this person has connected. Services the server does not offer are not shown. */
export function Connections() {
  const status = trpc.connect.status.useQuery(undefined, { staleTime: 60_000 });
  const utils = trpc.useUtils();
  const { connect, busy } = useConnect();
  const disconnect = trpc.connect.disconnect.useMutation({
    onSuccess: async (r, input) => {
      await Promise.all([
        utils.connect.invalidate(),
        utils.microsoft.invalidate(),
      ]);
      const label =
        status.data?.find(s => s.key === input.provider)?.label ??
        "the service";
      toast.success(
        r.calendarsRemoved
          ? `Disconnected from ${label}. ${r.calendarsRemoved} job${r.calendarsRemoved === 1 ? "" : "s"} came off your calendar.`
          : `Disconnected from ${label}.`
      );
    },
    onError: e => toast.error(errMsg(e)),
  });
  const offered = (status.data ?? []).filter(s => s.available);
  if (!offered.length) return null;
  return (
    <>
      {offered.map(s => (
        <Panel key={s.key} title={s.label} bodyClassName="space-y-3 p-4">
          <p className="max-w-[75ch] text-sm text-muted-foreground">
            {ABOUT[s.key].does} {ABOUT[s.key].limits}
          </p>
          {s.connected ? (
            <>
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-sm">
                  Connected{s.account ? ` as ${s.account}` : ""}.
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={disconnect.isPending}
                  onClick={async () => {
                    if (
                      await confirmAction({
                        title: `Disconnect from ${s.label}?`,
                        body: ABOUT[s.key].onDisconnect,
                        confirmLabel: "Disconnect",
                      })
                    )
                      disconnect.mutate({ provider: s.key });
                  }}
                >
                  Disconnect
                </Button>
              </div>
              <CalendarJobs provider={s.key} />
            </>
          ) : (
            <Button
              disabled={busy}
              onClick={() => void connect(s.key, "/settings")}
            >
              Connect to {s.label}
            </Button>
          )}
        </Panel>
      ))}
    </>
  );
}

/** Which jobs this person keeps on their own calendar at that service. */
function CalendarJobs({ provider }: { provider: ProviderKey }) {
  // Both services answer the same four calls.
  const api = provider === "google" ? trpc.google : trpc.microsoft;
  const list = api.calendar.useQuery();
  const utils = trpc.useUtils();
  const done = () =>
    (provider === "google"
      ? utils.google
      : utils.microsoft
    ).calendar.invalidate();
  const set = api.calendarSet.useMutation({
    onSuccess: async (r, input) => {
      await done();
      toast.success(
        r.on
          ? `On your calendar: ${r.total} ${r.total === 1 ? "entry" : "entries"}.`
          : "Taken off your calendar."
      );
      void input;
    },
    onError: async e => {
      await done();
      toast.error(errMsg(e));
    },
  });
  const sync = api.calendarSync.useMutation({
    onSuccess: async r => {
      await done();
      toast.success(
        r.added || r.changed || r.removed
          ? `Calendar updated: ${r.added} added, ${r.changed} changed, ${r.removed} removed.`
          : "Calendar is already up to date."
      );
    },
    onError: async e => {
      await done();
      toast.error(errMsg(e));
    },
  });
  const jobs = list.data?.jobs ?? [];
  const busy = set.isPending || sync.isPending;
  return (
    <div className="border-t border-[var(--ks-rule)] pt-3">
      <h3 className="text-sm font-semibold">{ABOUT[provider].calendar}</h3>
      <p className="mb-2 max-w-[75ch] text-xs text-muted-foreground">
        Tick a job to put its open deliveries and schedule milestones on your
        calendar as all-day entries. They are kept up to date about every four
        hours, and come off when a load is received or a milestone is done.
      </p>
      {list.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading jobs…</p>
      ) : !jobs.length ? (
        <p className="text-sm text-muted-foreground">
          You have no active jobs to put on a calendar.
        </p>
      ) : (
        <ul className="divide-y divide-[var(--ks-rule-soft)]">
          {jobs.map(job => (
            <li
              key={job.id}
              data-calendar-job={job.code ?? job.name}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2"
            >
              <label className="flex min-w-0 flex-1 items-center gap-2 text-sm">
                <Checkbox
                  checked={job.on}
                  disabled={busy}
                  onCheckedChange={value =>
                    set.mutate({ projectId: job.id, on: value === true })
                  }
                />
                <span className="truncate">
                  {job.code ? `${job.code} ` : ""}
                  {job.name}
                </span>
              </label>
              {job.on && (
                <>
                  <span
                    className={`text-xs ${job.lastSyncError ? "text-[var(--ks-red-strong)]" : "text-muted-foreground"}`}
                  >
                    {job.lastSyncError
                      ? job.lastSyncError
                      : job.lastSyncAt
                        ? `Updated ${fmtDateTime(job.lastSyncAt)}`
                        : "Not updated yet"}
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    onClick={() => sync.mutate({ projectId: job.id })}
                  >
                    <RefreshCw className="size-3.5" />
                    Update now
                  </Button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
