import { ConfirmButton } from "@/components/ks/Controls";
import { Panel } from "@/components/ks/Layout";
import { Button } from "@/components/ui/button";
import { errMsg } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";

/** Where to send the browser back to after Procore sign-in. Same-site paths only. */
const RETURN_KEY = "procore:return";
export function rememberReturn(path: string) {
  try {
    sessionStorage.setItem(RETURN_KEY, path);
  } catch {
    // Private mode: the person lands on Settings instead.
  }
}
export function takeReturn() {
  try {
    const path = sessionStorage.getItem(RETURN_KEY);
    sessionStorage.removeItem(RETURN_KEY);
    return path && /^\/(?!\/)/.test(path) ? path : "/settings";
  } catch {
    return "/settings";
  }
}

export function useProcoreConnect() {
  const begin = trpc.procore.begin.useMutation();
  return {
    busy: begin.isPending,
    connect: async (returnTo: string) => {
      try {
        const { url } = await begin.mutateAsync();
        rememberReturn(returnTo);
        window.location.assign(url);
      } catch (error) {
        toast.error(errMsg(error));
      }
    },
  };
}

/** Settings: this person's own Procore sign-in. Hidden until Procore is set up on the server. */
export function ProcoreConnection() {
  const status = trpc.procore.status.useQuery(undefined, { staleTime: 60_000 });
  const utils = trpc.useUtils();
  const { connect, busy } = useProcoreConnect();
  const disconnect = trpc.procore.disconnect.useMutation({
    onSuccess: async r => {
      await utils.procore.invalidate();
      toast.success(
        r.unlinkedJobs
          ? `Disconnected. ${r.unlinkedJobs} job${r.unlinkedJobs === 1 ? "" : "s"} no longer read from Procore.`
          : "Disconnected from Procore."
      );
    },
    onError: e => toast.error(errMsg(e)),
  });
  if (!status.data?.available) return null;
  const s = status.data;
  return (
    <Panel title="Procore" bodyClassName="p-4 space-y-3">
      <p className="text-sm text-muted-foreground">
        Read RFIs, submittals and drawings from the general contractor's Procore
        project into your job. You sign in with your own Procore account and see
        only the projects Procore already lets you see. Nothing is written to
        Procore.
      </p>
      {s.connected ? (
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-sm">
            Connected{s.login ? ` as ${s.login}` : ""}
            {s.sandbox ? " (Procore sandbox)" : ""}. Link a job from its Procore
            tab.
          </span>
          <ConfirmButton
            title="Disconnect from Procore?"
            body="Jobs you linked stop reading from Procore, and the RFIs, submittals and drawings copied through your sign-in are removed from SteelBuild Pro. Nothing changes in Procore."
            confirmLabel="Disconnect"
            destructive
            disabled={disconnect.isPending}
            onConfirm={() => disconnect.mutate()}
          >
            Disconnect
          </ConfirmButton>
        </div>
      ) : (
        <Button disabled={busy} onClick={() => void connect("/settings")}>
          Connect to Procore
        </Button>
      )}
    </Panel>
  );
}
