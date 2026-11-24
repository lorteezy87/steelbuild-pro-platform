import Invitations from "@/features/onboarding/Invitations";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RecordDrawer, ConfirmButton } from "@/components/ks/Controls";
import { Panel, Loading, ErrorState, EmptyState } from "@/components/ks/Layout";
import { Pill } from "@/components/ks/Status";
import { ACCESS_TYPES } from "@shared/domain";
import { trpc } from "@/lib/trpc";
import { useRefData, type RouterOutputs } from "@/lib/ref";
import { errMsg, fmtMoney } from "@/lib/format";
import {
  DraftFields,
  SaveBar,
  text,
  nullableText,
  nullableNumber,
  flag,
  toDraft,
  type Draft,
  type EditorField,
} from "./Editor";
type Person = RouterOutputs["admin"]["users"]["list"][number];
const empty: Draft = {
  name: "",
  email: "",
  accessType: "team_member",
  isAdmin: false,
  title: "",
  phone: "",
  supervisorId: null,
  jobRoleId: null,
  costRate: null,
  billRate: null,
  calendarId: null,
  isActive: true,
};
export default function Users() {
  const localMode = !!window.__MANUS_CONFIG__?.localMode;
  const [localPassword, setLocalPassword] = useState("");
  const q = trpc.admin.users.list.useQuery();
  const { ref, userName, jobRoleName } = useRefData();
  const utils = trpc.useUtils();
  const [selected, setSelected] = useState<Person | null | undefined>();
  const [draft, setDraft] = useState<Draft>(empty);
  const [search, setSearch] = useState("");
  const success = async () => {
    await Promise.all([
      utils.admin.users.list.invalidate(),
      utils.ref.all.invalidate(),
    ]);
    toast.success("Person saved");
    setSelected(undefined);
  };
  const create = trpc.admin.users.create.useMutation({
    onSuccess: success,
    onError: e => toast.error(errMsg(e)),
  });
  const update = trpc.admin.users.update.useMutation({
    onSuccess: success,
    onError: e => toast.error(errMsg(e)),
  });
  const open = (p: Person | null) => {
    setLocalPassword("");
    setSelected(p);
    setDraft(
      p
        ? { ...empty, ...toDraft(p), isAdmin: p.role === "admin" }
        : { ...empty }
    );
  };
  const fields: EditorField[] = [
    { key: "name", label: "Name", required: true },
    {
      key: "email",
      label: "Email",
      type: "email",
      help: localMode
        ? "Local sign-in uses this email and the password set below. Passive people cannot sign in."
        : "Contact email only. Use an invitation and confirm the signed-in identity to grant workspace access. Passive people cannot sign in.",
    },
    {
      key: "accessType",
      label: "Access type",
      type: "select",
      options: ACCESS_TYPES,
    },
    { key: "isAdmin", label: "Organization admin", type: "check" },
    { key: "title", label: "Title" },
    { key: "phone", label: "Phone" },
    {
      key: "jobRoleId",
      label: "Job role",
      type: "select",
      nullable: true,
      options: (ref?.jobRoles ?? []).map(r => ({
        value: String(r.id),
        label: r.name,
      })),
    },
    {
      key: "supervisorId",
      label: "Supervisor",
      type: "select",
      nullable: true,
      options: (ref?.users ?? [])
        .filter(u => u.id !== selected?.id)
        .map(u => ({ value: String(u.id), label: u.name ?? `User ${u.id}` })),
    },
    {
      key: "costRate",
      label: "Cost rate / hr",
      type: "number",
      help: "Blank inherits the job-role rate.",
    },
    {
      key: "billRate",
      label: "Bill rate / hr",
      type: "number",
      help: "Blank inherits the job-role rate.",
    },
    {
      key: "calendarId",
      label: "Work calendar",
      type: "select",
      nullable: true,
      options: (ref?.calendars ?? []).map(c => ({
        value: String(c.id),
        label: c.name,
      })),
    },
    { key: "isActive", label: "Active", type: "check" },
  ];
  const save = () => {
    const input = {
      ...(localMode && localPassword ? { localPassword } : {}),
      name: text(draft, "name").trim(),
      email: nullableText(draft, "email"),
      accessType: text(draft, "accessType"),
      isAdmin: flag(draft, "isAdmin"),
      title: nullableText(draft, "title"),
      phone: nullableText(draft, "phone"),
      supervisorId: nullableNumber(draft, "supervisorId"),
      jobRoleId: nullableNumber(draft, "jobRoleId"),
      costRate: nullableNumber(draft, "costRate"),
      billRate: nullableNumber(draft, "billRate"),
      calendarId: nullableNumber(draft, "calendarId"),
      isActive: flag(draft, "isActive"),
    };
    if (!input.name) {
      toast.error("Enter a name");
      return;
    }
    if (localPassword && localPassword.length < 12) {
      toast.error("Use at least 12 characters for the local password");
      return;
    }
    if (!selected && !input.email && input.accessType !== "passive") {
      toast.error("Enter a contact email");
      return;
    }
    if (selected) update.mutate({ ...input, id: selected.id });
    else create.mutate(input);
  };
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorState error={q.error} />;
  const rows = (q.data ?? []).filter(p =>
    `${p.name} ${p.email}`.toLowerCase().includes(search.toLowerCase())
  );
  return (
    <div className="space-y-4">
      {!localMode && (
        <Panel title="Invite teammates" bodyClassName="p-4">
          <Invitations />
        </Panel>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Input
          className="max-w-sm bg-[var(--ks-paper)]"
          placeholder="Find person by name or email"
          aria-label="Find person"
          value={search}
          onChange={e => setSearch(e.target.value)}
        />
        <Button size="sm" onClick={() => open(null)}>
          {localMode ? "Add person" : "Add staff record"}
        </Button>
      </div>
      <p className="text-muted-foreground">
        {localMode
          ? "Add staff and set a local password to enable sign-in on this computer. Leave the password blank for a resource-only record. "
          : "Manage staff records, rates and supervisors. Use the invitation panel above to grant new teammates access. "}
        Deactivate to stop sign-in without removing job history.
      </p>
      <Panel title={`${rows.length} people`}>
        <div className="overflow-x-auto">
          <table className="ks-table">
            <thead>
              <tr>
                {[
                  "Name",
                  "Email",
                  "Access",
                  "Admin",
                  "Job role",
                  "Supervisor",
                  "Cost / hr",
                  "Bill / hr",
                  "Status",
                ].map(h => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(p => (
                <tr
                  key={p.id}
                  className="cursor-pointer"
                  onClick={() => open(p)}
                >
                  <td>
                    <button className="font-medium text-left">
                      {p.name ?? "Unnamed"}
                    </button>
                    {p.pending && (
                      <span className="ml-2 text-[11px] text-muted-foreground">
                        {localMode ? "No local password" : "Not connected"}
                      </span>
                    )}
                  </td>
                  <td>{p.email ?? "—"}</td>
                  <td>
                    {ACCESS_TYPES[p.accessType as keyof typeof ACCESS_TYPES] ??
                      p.accessType}
                  </td>
                  <td>{p.role === "admin" ? "Yes" : "No"}</td>
                  <td>{jobRoleName(p.jobRoleId)}</td>
                  <td>{userName(p.supervisorId)}</td>
                  <td className="num">
                    {p.costRate == null
                      ? "Inherited"
                      : fmtMoney(p.costRate, { cents: true })}
                  </td>
                  <td className="num">
                    {p.billRate == null
                      ? "Inherited"
                      : fmtMoney(p.billRate, { cents: true })}
                  </td>
                  <td>
                    <Pill tone={p.isActive ? "green" : "gray"}>
                      {p.isActive ? "Active" : "Inactive"}
                    </Pill>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!rows.length && (
          <EmptyState
            title="No people found"
            body="Adjust the search or add a staff record."
          />
        )}
      </Panel>
      <RecordDrawer
        open={selected !== undefined}
        onOpenChange={v => {
          if (!v) setSelected(undefined);
        }}
        eyebrow="People & access"
        title={
          selected?.name ?? (localMode ? "Add person" : "Add staff record")
        }
        actions={
          selected &&
          selected.isActive && (
            <ConfirmButton
              title="Deactivate this person?"
              body="Sign-in will stop. Job records and recorded time remain."
              destructive
              disabled={selected.id === ref?.me.id || update.isPending}
              onConfirm={() =>
                update.mutate({ id: selected.id, isActive: false })
              }
            >
              Deactivate
            </ConfirmButton>
          )
        }
        footer={
          <SaveBar
            pending={create.isPending || update.isPending}
            onSave={save}
            onCancel={() => setSelected(undefined)}
          />
        }
      >
        <DraftFields fields={fields} draft={draft} onChange={setDraft} />
        {localMode && (
          <label className="mt-5 block text-sm">
            {selected
              ? "Set a new local password"
              : "Local password (optional)"}
            <Input
              type="password"
              autoComplete="new-password"
              minLength={12}
              maxLength={256}
              value={localPassword}
              onChange={e => setLocalPassword(e.target.value)}
              className="mt-2"
            />
            <span className="mt-1 block text-xs text-muted-foreground">
              At least 12 characters. Leave blank to keep the current password.
              Setting a new password signs out existing sessions.
            </span>
          </label>
        )}
      </RecordDrawer>
    </div>
  );
}
