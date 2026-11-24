import { useState } from "react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Loading, ErrorState, Panel } from "@/components/ks/Layout";
import { useRefData } from "@/lib/ref";
import { trpc } from "@/lib/trpc";
import { errMsg } from "@/lib/format";
export function Profile() {
  const q = trpc.prefs.profile.useQuery();
  const utils = trpc.useUtils();
  const { ref, user, jobRoleName, userName } = useRefData();
  const [draft, setDraft] = useState<{ phone?: string; title?: string }>({});
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const m = trpc.prefs.updateProfile.useMutation();
  const save = async (key: "phone" | "title", value: string) => {
    if (value === (q.data?.[key] ?? "")) return;
    setSaved(false);
    try {
      await m.mutateAsync({ [key]: value });
      await q.refetch();
      void utils.ref.all.invalidate();
      setError("");
      setSaved(true);
    } catch (e) {
      setError(errMsg(e));
    }
  };
  const person = user(ref?.me.id);
  return (
    <Panel
      title="Profile"
      actions={
        <span role="status" className="text-xs text-muted-foreground">
          {m.isPending ? "Saving…" : saved ? "Saved" : ""}
        </span>
      }
      bodyClassName="space-y-4 p-5"
    >
      {q.isLoading ? (
        <Loading />
      ) : q.error ? (
        <ErrorState error={q.error} />
      ) : (
        <>
          <div className="grid gap-5 sm:grid-cols-2">
            <label className="space-y-1.5 text-sm font-medium">
              <span className="block">Phone</span>
              <Input
                type="tel"
                autoComplete="tel"
                maxLength={64}
                value={draft.phone ?? q.data?.phone ?? ""}
                onChange={e => setDraft(d => ({ ...d, phone: e.target.value }))}
                onBlur={e => void save("phone", e.target.value.trim())}
              />
            </label>
            <label className="space-y-1.5 text-sm font-medium">
              <span className="block">Title</span>
              <Input
                autoComplete="organization-title"
                maxLength={128}
                value={draft.title ?? q.data?.title ?? ""}
                onChange={e => setDraft(d => ({ ...d, title: e.target.value }))}
                onBlur={e => void save("title", e.target.value.trim())}
              />
            </label>
          </div>
          {error && (
            <p role="alert" className="text-sm text-[var(--ks-red-strong)]">
              {error}
            </p>
          )}
          <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
            {[
              ["Name", ref?.me.name],
              ["Email", ref?.me.email],
              ["Job role", jobRoleName(person?.jobRoleId)],
              ["Access type", ref?.me.accessType],
              ["Supervisor", userName(person?.supervisorId)],
            ].map(([name, value]) => (
              <div key={name ?? ""}>
                <dt className="text-xs text-muted-foreground">
                  {name} · Admin only
                </dt>
                <dd className="break-words">{value || "—"}</dd>
              </div>
            ))}
          </dl>
          <p className="text-xs text-muted-foreground">
            Phone and title save when you leave the field. Name, email, role,
            access type, rates and supervisor are managed by an admin. Personal
            contact details have no company default.
          </p>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setDraft({});
              setError("");
              setSaved(false);
            }}
          >
            Reset to saved profile
          </Button>
        </>
      )}
    </Panel>
  );
}
