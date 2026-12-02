import { useState } from "react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Loading, ErrorState } from "@/components/ks/Layout";
import { ConfirmButton } from "@/components/ks/Controls";

export default function Invitations() {
  const q = trpc.onboarding.invitations.list.useQuery();
  const jobs = trpc.projects.list.useQuery({});
  const mail = trpc.prefs.emailStatus.useQuery();
  const utils = trpc.useUtils();
  const [email, setEmail] = useState("");
  const [roleKey, setRole] = useState<"foreman" | "reviewer">("foreman");
  const [projectId, setProject] = useState("");
  const [link, setLink] = useState("");
  const [confirmed, setConfirmed] = useState<Record<number, boolean>>({});
  const refresh = async () => {
    await Promise.all([
      utils.onboarding.invitations.list.invalidate(),
      utils.onboarding.status.invalidate(),
      utils.admin.users.list.invalidate(),
    ]);
  };
  const create = trpc.onboarding.invitations.create.useMutation({
    onSuccess: async result => {
      setLink(new URL(result.joinPath, window.location.origin).href);
      setEmail("");
      await refresh();
      toast.success(
        result.emailed
          ? "Invitation emailed. The link is also shown below."
          : "Invitation link created"
      );
    },
    onError: e => toast.error(e.message),
  });
  const approve = trpc.onboarding.invitations.approve.useMutation({
    onSuccess: async () => {
      await refresh();
      toast.success("Access approved. Ask your teammate to sign in again.");
    },
    onError: e => toast.error(e.message),
  });
  const revoke = trpc.onboarding.invitations.revoke.useMutation({
    onSuccess: refresh,
    onError: e => toast.error(e.message),
  });
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorState error={q.error} />;
  return (
    <div className="space-y-5">
      <p className="text-sm text-muted-foreground">
        Invite a foreman or reviewer to one job.{" "}
        {mail.data?.available
          ? "The link is emailed to them and shown here to copy."
          : "Share the link yourself; no email is sent."}{" "}
        After they sign in, confirm their identity here before granting access.
      </p>
      <form
        className="grid items-end gap-3 sm:grid-cols-2"
        onSubmit={e => {
          e.preventDefault();
          setLink("");
          create.mutate({
            email: email.trim(),
            roleKey,
            projectId: Number(projectId),
          });
        }}
      >
        <label className="text-sm font-medium">
          Teammate email
          <Input
            required
            type="email"
            value={email}
            onChange={e => setEmail(e.target.value)}
            className="mt-1"
          />
        </label>
        <label className="text-sm font-medium">
          Invitation role
          <select
            value={roleKey}
            onChange={e => setRole(e.target.value as typeof roleKey)}
            className="mt-1 block h-9 w-full rounded-md border bg-background px-3"
          >
            <option value="foreman">Foreman — create daily reports</option>
            <option value="reviewer">Reviewer — approve daily reports</option>
          </select>
        </label>
        <label className="text-sm font-medium">
          Invitation job
          <select
            required
            value={projectId}
            onChange={e => setProject(e.target.value)}
            className="mt-1 block h-9 w-full rounded-md border bg-background px-3"
          >
            <option value="">Choose a job</option>
            {jobs.data?.map(job => (
              <option key={job.id} value={job.id}>
                {job.code} · {job.name}
              </option>
            ))}
          </select>
        </label>
        <Button
          type="submit"
          disabled={create.isPending || !projectId || !email.trim()}
        >
          {create.isPending ? "Creating…" : "Create invitation link"}
        </Button>
      </form>
      {jobs.error && <ErrorState error={jobs.error} />}
      {!jobs.isLoading && !jobs.error && !jobs.data?.length && (
        <p className="text-sm text-muted-foreground">
          Create your first job before inviting teammates.
        </p>
      )}
      {link && (
        <div className="space-y-2 rounded-md border p-3" role="status">
          <p className="text-sm font-medium">Invitation ready to share</p>
          <Input
            aria-label="Invitation link"
            value={link}
            readOnly
            onFocus={e => e.target.select()}
          />
          <Button
            variant="outline"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(link);
                toast.success("Invitation link copied");
              } catch {
                toast.error("Select the invitation link and copy it manually.");
              }
            }}
          >
            Copy invitation link
          </Button>
          <p className="text-xs text-muted-foreground">
            Copy this link now. It is only shown once. Share it privately with
            your teammate.
          </p>
        </div>
      )}
      <div className="space-y-3">
        <h3 className="text-sm font-semibold">
          Invitations and access requests
        </h3>
        {!q.data?.length && (
          <p className="text-sm text-muted-foreground">No invitations yet.</p>
        )}
        {q.data?.map(invite => (
          <article key={invite.id} className="space-y-3 rounded-md border p-3">
            <div className="flex flex-wrap justify-between gap-2">
              <span className="font-medium">{invite.email}</span>
              <span className="text-sm capitalize">{invite.status}</span>
            </div>
            <p className="text-sm text-muted-foreground">
              {invite.roleKey} ·{" "}
              {jobs.data?.find(job => job.id === invite.projectId)?.name ??
                `Job ${invite.projectId}`}{" "}
              · Expires {new Date(invite.expiresAt).toLocaleDateString()}
            </p>
            {invite.status === "claimed" && invite.claimedOpenId && (
              <div className="space-y-3">
                <p className="text-sm">
                  Signed in as{" "}
                  <strong>{invite.claimedName || "Unnamed account"}</strong> (
                  {invite.claimedEmail || "No email supplied"}).
                </p>
                <p className="break-all text-xs text-muted-foreground">
                  Account identifier: {invite.claimedOpenId}
                </p>
                <p className="text-sm">
                  Contact your teammate directly to confirm this account belongs
                  to them. The displayed email alone does not verify their
                  identity.
                </p>
                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={!!confirmed[invite.id]}
                    onChange={e =>
                      setConfirmed({
                        ...confirmed,
                        [invite.id]: e.target.checked,
                      })
                    }
                    className="mt-1"
                  />
                  I confirmed this account belongs to {invite.email}
                </label>
                <Button
                  disabled={!confirmed[invite.id] || approve.isPending}
                  onClick={() =>
                    approve.mutate({
                      id: invite.id,
                      confirmedOpenId: invite.claimedOpenId!,
                    })
                  }
                >
                  Approve access for {invite.email}
                </Button>
              </div>
            )}
            {(invite.status === "pending" || invite.status === "claimed") && (
              <ConfirmButton
                title="Revoke invitation?"
                body="This link will stop working and this invitation will no longer grant access."
                destructive
                disabled={revoke.isPending}
                onConfirm={() => revoke.mutate({ id: invite.id })}
              >
                Revoke invitation for {invite.email}
              </ConfirmButton>
            )}
          </article>
        ))}
      </div>
    </div>
  );
}
