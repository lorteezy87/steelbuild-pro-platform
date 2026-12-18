import { ConfirmButton, UserSelect } from "@/components/ks/Controls";
import { EmptyState, ErrorState, Loading, Panel } from "@/components/ks/Layout";
import { Pill } from "@/components/ks/Status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { errMsg, fmtDate, fmtNum } from "@/lib/format";
import { useRefData, type RouterOutputs } from "@/lib/ref";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { Check, Pencil, Plus, Star, Trash2, Users, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

type Workload = RouterOutputs["resources"]["workload"];
type Crew = RouterOutputs["crews"]["list"][number];

/** Crews tab: make crews, fill them, pick a lead, and see each member's load week by week. */
export function CrewManager({ data }: { data: Workload | undefined }) {
  const list = trpc.crews.list.useQuery();
  const [name, setName] = useState("");
  const refresh = useCrewRefresh();
  const create = trpc.crews.create.useMutation({
    onSuccess: async () => {
      toast.success(`Crew "${name.trim()}" created. Add its members below.`);
      setName("");
      await refresh();
    },
    onError: e => toast.error(errMsg(e)),
  });
  const submit = () => name.trim() && create.mutate({ name: name.trim() });
  return (
    <div className="space-y-4">
      <Panel
        title="Crews"
        actions={
          <span className="text-xs text-muted-foreground">
            Assign a crew to a task from the task&apos;s assign picker. Every
            member carries the crew&apos;s allocation.
          </span>
        }
        bodyClassName="p-3"
      >
        <form
          className="flex max-w-md gap-2"
          onSubmit={e => {
            e.preventDefault();
            submit();
          }}
        >
          <Input
            aria-label="New crew name"
            placeholder="New crew, e.g. Raising gang 1"
            value={name}
            maxLength={128}
            onChange={e => setName(e.target.value)}
          />
          <Button type="submit" disabled={!name.trim() || create.isPending}>
            <Plus className="size-3.5" />
            Create crew
          </Button>
        </form>
      </Panel>
      {list.isLoading ? (
        <Loading />
      ) : list.error ? (
        <ErrorState error={list.error} />
      ) : !list.data?.length ? (
        <EmptyState
          icon={<Users className="size-5" />}
          title="No crews yet."
          body="Create a crew, add its people, then assign the crew to tasks as one unit."
        />
      ) : (
        list.data.map(crew => (
          <CrewCard key={crew.id} crew={crew} data={data} />
        ))
      )}
    </div>
  );
}

function useCrewRefresh() {
  const utils = trpc.useUtils();
  return () =>
    Promise.all([
      utils.crews.list.invalidate(),
      utils.ref.all.invalidate(),
      utils.resources.workload.invalidate(),
    ]);
}

function CrewCard({ crew, data }: { crew: Crew; data: Workload | undefined }) {
  const { userName, user, jobRoleName } = useRefData();
  const refresh = useCrewRefresh();
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState(crew.name);
  const [adding, setAdding] = useState<number | null>(null);
  const onError = (e: unknown) => toast.error(errMsg(e));
  const rename = trpc.crews.rename.useMutation({
    onSuccess: async () => {
      setRenaming(false);
      await refresh();
    },
    onError,
  });
  const remove = trpc.crews.remove.useMutation({
    onSuccess: async res => {
      toast.success(
        res.removedTaskLines
          ? `Crew deleted and taken off ${res.removedTaskLines} task${res.removedTaskLines === 1 ? "" : "s"}.`
          : "Crew deleted."
      );
      await refresh();
    },
    onError,
  });
  const addMembers = trpc.crews.addMembers.useMutation({
    onSuccess: async () => {
      setAdding(null);
      await refresh();
    },
    onError,
  });
  const removeMember = trpc.crews.removeMember.useMutation({
    onSuccess: refresh,
    onError,
  });
  const setLead = trpc.crews.setLead.useMutation({
    onSuccess: refresh,
    onError,
  });
  const busy =
    rename.isPending ||
    remove.isPending ||
    addMembers.isPending ||
    removeMember.isPending ||
    setLead.isPending;
  const weeks = data?.weeks ?? [];
  const loadOf = (userId: number) =>
    data?.people.find(p => p.userId === userId);
  const members = [...crew.memberIds].sort(
    (a, b) =>
      Number(b === crew.leadUserId) - Number(a === crew.leadUserId) ||
      userName(a).localeCompare(userName(b))
  );
  const overCount = members.filter(id => loadOf(id)?.conflicts.length).length;

  const title = renaming ? (
    <form
      className="flex items-center gap-1"
      onSubmit={e => {
        e.preventDefault();
        if (draft.trim()) rename.mutate({ id: crew.id, name: draft.trim() });
      }}
    >
      <Input
        aria-label="Crew name"
        className="h-7 w-56"
        value={draft}
        maxLength={128}
        autoFocus
        onChange={e => setDraft(e.target.value)}
      />
      <Button
        type="submit"
        size="icon"
        variant="ghost"
        aria-label="Save name"
        disabled={!draft.trim() || busy}
      >
        <Check className="size-3.5" />
      </Button>
      <Button
        type="button"
        size="icon"
        variant="ghost"
        aria-label="Cancel rename"
        onClick={() => {
          setDraft(crew.name);
          setRenaming(false);
        }}
      >
        <X className="size-3.5" />
      </Button>
    </form>
  ) : (
    <span className="flex items-center gap-2">
      <Users className="size-4 text-[var(--ks-accent-ink)]" aria-hidden />
      {crew.name}
      <span className="text-xs font-normal text-muted-foreground">
        {crew.memberIds.length}{" "}
        {crew.memberIds.length === 1 ? "person" : "people"}
        {crew.leadUserId ? ` · lead ${userName(crew.leadUserId)}` : ""} · on{" "}
        {crew.taskLines} task{crew.taskLines === 1 ? "" : "s"}
      </span>
      {overCount > 0 && (
        <Pill tone="red" dot>
          {overCount} over
        </Pill>
      )}
    </span>
  );

  return (
    <Panel
      title={title}
      actions={
        !renaming && (
          <div className="flex items-center gap-1">
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => {
                setDraft(crew.name);
                setRenaming(true);
              }}
            >
              <Pencil className="size-3.5" />
              Rename
            </Button>
            <ConfirmButton
              title={`Delete ${crew.name}?`}
              body={
                crew.taskLines
                  ? `The crew comes off the ${crew.taskLines} task${crew.taskLines === 1 ? "" : "s"} it is assigned to. Its people stay in the register and on any task they hold by name.`
                  : "Its people stay in the register."
              }
              confirmLabel="Delete crew"
              destructive
              variant="ghost"
              size="sm"
              disabled={busy}
              onConfirm={() => remove.mutate({ id: crew.id })}
            >
              <Trash2 className="size-3.5" />
              Delete
            </ConfirmButton>
          </div>
        )
      }
      bodyClassName="p-0"
    >
      <div className="overflow-x-auto">
        <table className="ks-table">
          <thead>
            <tr>
              <th className="min-w-56">Member</th>
              <th className="w-20">Lead</th>
              {weeks.map(w => (
                <th key={w} className="right min-w-24">
                  Week of <span className="num">{fmtDate(w)}</span>
                </th>
              ))}
              <th className="w-10" aria-label="Remove" />
            </tr>
          </thead>
          <tbody>
            {!members.length && (
              <tr>
                <td
                  colSpan={weeks.length + 3}
                  className="text-xs text-muted-foreground"
                >
                  No members yet. Add people below; the crew can&apos;t carry
                  work until it has some.
                </td>
              </tr>
            )}
            {members.map(userId => {
              const load = loadOf(userId);
              const isLead = crew.leadUserId === userId;
              return (
                <tr key={userId}>
                  <td>
                    <div className="font-medium">{userName(userId)}</div>
                    <div className="text-xs text-muted-foreground">
                      {jobRoleName(user(userId)?.jobRoleId ?? null)}
                    </div>
                  </td>
                  <td>
                    <button
                      type="button"
                      className={cn(
                        "flex items-center gap-1 rounded px-1.5 py-0.5 text-xs",
                        isLead
                          ? "font-semibold text-[var(--ks-accent-ink)]"
                          : "text-muted-foreground hover:bg-[var(--ks-gray-soft)]"
                      )}
                      aria-pressed={isLead}
                      aria-label={
                        isLead
                          ? `${userName(userId)} is crew lead. Clear lead`
                          : `Make ${userName(userId)} crew lead`
                      }
                      disabled={busy}
                      onClick={() =>
                        setLead.mutate({
                          id: crew.id,
                          userId: isLead ? null : userId,
                        })
                      }
                    >
                      <Star
                        className={cn("size-3.5", isLead && "fill-current")}
                        aria-hidden
                      />
                      {isLead ? "Lead" : "Set"}
                    </button>
                  </td>
                  {weeks.map((_, i) => {
                    if (!load)
                      return (
                        <td
                          key={i}
                          className="right text-xs text-muted-foreground"
                        >
                          —
                        </td>
                      );
                    const over = load.overloaded[i];
                    return (
                      <td
                        key={i}
                        className={cn(
                          "right num text-xs",
                          over
                            ? "hazard bg-[var(--ks-red-soft)] text-[var(--ks-red-strong)]"
                            : load.allocated[i] > 0
                              ? ""
                              : "text-muted-foreground"
                        )}
                        title={
                          over
                            ? "Over their hours on at least one day this week. See Over-allocated people on the People tab."
                            : undefined
                        }
                      >
                        {fmtNum(load.allocated[i], 1)} /{" "}
                        {fmtNum(load.capacity[i], 1)} h{over && <div>Over</div>}
                      </td>
                    );
                  })}
                  <td>
                    <ConfirmButton
                      title={`Take ${userName(userId)} off ${crew.name}?`}
                      body={
                        isLead
                          ? "They are the crew lead; the crew will have no lead."
                          : "They stop carrying this crew's tasks."
                      }
                      confirmLabel="Remove"
                      variant="ghost"
                      size="icon"
                      disabled={busy}
                      onConfirm={() =>
                        removeMember.mutate({ id: crew.id, userId })
                      }
                    >
                      <X className="size-3.5" />
                    </ConfirmButton>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="flex max-w-md items-center gap-2 border-t border-[var(--ks-rule)] p-3">
        <div className="flex-1">
          <UserSelect
            value={adding}
            onChange={setAdding}
            includePassive
            placeholder="Add a person to this crew"
            filter={u => !crew.memberIds.includes(u.id)}
          />
        </div>
        <Button
          size="sm"
          variant="outline"
          disabled={!adding || busy}
          onClick={() =>
            adding && addMembers.mutate({ id: crew.id, userIds: [adding] })
          }
        >
          <Plus className="size-3.5" />
          Add
        </Button>
      </div>
    </Panel>
  );
}
