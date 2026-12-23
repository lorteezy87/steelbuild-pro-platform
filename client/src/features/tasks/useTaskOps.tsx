import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { errMsg } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import {
  planMove,
  restoreMoves,
  topLevelSelection,
  type ResourceRef,
  type StructureMove,
} from "@shared/taskOps";
import { useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";

export type OpsTask = {
  id: number;
  parentId: number | null;
  sortOrder: number;
  name: string;
  wbs: string | null;
  kind: string;
  isSummary: boolean;
  durationDays: number;
  percentComplete: number;
};
export type OpsDependency = { predecessorId: number; successorId: number };
export type AssignResource = ResourceRef & { allocationPct?: number };

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * Move / assign / shift operations shared by Sequences & Tasks, the Gantt and
 * the Board. Render `dialog` once in the consuming page.
 */
export function useTaskOps({
  projectId,
  tasks,
  dependencies,
  onChanged,
  onUndoable,
  onNest,
}: {
  projectId: number;
  tasks: OpsTask[];
  dependencies: OpsDependency[];
  onChanged: () => Promise<unknown> | void;
  /** Called after a move that can be put back, for the page's undo. */
  onUndoable?: (entry: {
    label: string;
    undo: () => Promise<unknown>;
    redo: () => Promise<unknown>;
  }) => void;
  /** Called with the row that tasks were moved under, so the page can open it. */
  onNest?: (parentId: number) => void;
}) {
  const byId = useMemo(() => new Map(tasks.map(t => [t.id, t])), [tasks]);
  const [confirm, setConfirm] = useState<{
    title: string;
    body: ReactNode;
    action: string;
    run: () => Promise<void>;
  } | null>(null);
  const bulkMove = trpc.tasks.bulkMove.useMutation();
  const bulkAssign = trpc.tasks.bulkAssign.useMutation();
  const shiftDates = trpc.tasks.shiftDates.useMutation();
  const restore = trpc.tasks.update.useMutation();
  const [moving, setMoving] = useState(false);
  const pending =
    moving ||
    bulkMove.isPending ||
    bulkAssign.isPending ||
    shiftDates.isPending;

  const label = (id: number) => {
    const t = byId.get(id);
    return t ? `"${t.name}"` : `task ${id}`;
  };

  /** Returns false when the move is a no-op or invalid (nothing sent). */
  function moveTasks(
    ids: number[],
    parentId: number | null,
    beforeId: number | null
  ): boolean {
    const plan = planMove(tasks, ids, parentId, beforeId);
    if (!plan.ok) {
      if (plan.error !== "Already in that position") toast.error(plan.error);
      return false;
    }
    moveMany([{ ids: plan.moved, parentId, beforeId }]);
    return true;
  }

  /** Make several moves in order as one step: one confirmation, one message, one undo. */
  function moveMany(moves: StructureMove[]) {
    if (!moves.length || moving) return;
    const ids = moves.flatMap(m => m.ids);
    const top = topLevelSelection(tasks, ids);
    const parents = [...new Set(moves.map(m => m.parentId))]
      .filter((id): id is number => id != null)
      .map(id => byId.get(id))
      .filter((t): t is OpsTask => !!t);
    const turned = parents.filter(
      t =>
        !tasks.some(k => k.parentId === t.id) &&
        ids.some(id => byId.get(id)?.parentId !== t.id)
    );
    const linked = turned.filter(t =>
      dependencies.some(d => d.predecessorId === t.id || d.successorId === t.id)
    );
    const links = dependencies.filter(d =>
      linked.some(t => d.predecessorId === t.id || d.successorId === t.id)
    ).length;
    const what = top.length === 1 ? label(top[0]) : plural(top.length, "task");
    const sameParent = moves.every(m =>
      m.ids.every(id => (byId.get(id)?.parentId ?? null) === m.parentId)
    );
    const where = sameParent
      ? ""
      : moves.some(m => m.parentId !== moves[0].parentId)
        ? " to their new levels"
        : parents.length
          ? ` into "${parents[0].name}"`
          : " to the top level";
    const back = restoreMoves(tasks, ids);
    const send = async (list: StructureMove[]) => {
      let removed = 0;
      for (const m of list)
        removed += (await bulkMove.mutateAsync({ projectId, ...m }))
          .removedLinks;
      return removed;
    };
    const run = async () => {
      setMoving(true);
      try {
        const removed = await send(moves);
        for (const t of parents) onNest?.(t.id);
        await onChanged();
        // Links that were removed cannot be put back by moving the rows, so that step is not offered as an undo.
        if (!removed && !turned.some(t => t.kind === "milestone"))
          onUndoable?.({
            label: `move of ${what}`,
            undo: async () => {
              await send(back);
              // As a summary the row took its dates and progress from below; give it back its own.
              for (const t of turned)
                await restore.mutateAsync({
                  id: t.id,
                  durationDays: t.durationDays,
                  percentComplete: t.percentComplete,
                });
            },
            redo: () => send(moves),
          });
        toast.success(`Moved ${what}${where}.`, {
          description: removed
            ? `${plural(removed, "dependency link")} on ${linked.map(t => `"${t.name}"`).join(", ")} removed. Summary rows roll up from their tasks.`
            : "WBS renumbered and schedule recalculated.",
        });
      } catch (error) {
        await onChanged();
        toast.error(errMsg(error));
      } finally {
        setMoving(false);
      }
    };
    if (links)
      setConfirm({
        title:
          linked.length === 1
            ? `Turn "${linked[0].name}" into a summary?`
            : `Turn ${linked.length} tasks into summaries?`,
        body: (
          <>
            Moving {what} makes{" "}
            {linked.length === 1 ? "it a summary row" : "them summary rows"}.
            Summary dates roll up from their detail tasks and can't carry logic,
            so <b>{plural(links, "dependency link")}</b> will be removed.
            Re-link the detail tasks afterward if the sequence logic still
            applies.
          </>
        ),
        action: "Move and remove links",
        run,
      });
    else void run();
  }

  async function assign(
    taskIds: number[],
    mode: "add" | "remove" | "replace",
    resources: AssignResource[],
    name?: string
  ) {
    try {
      const res = await bulkAssign.mutateAsync({
        projectId,
        taskIds,
        mode,
        resources: resources.map(r => ({
          userId: r.userId ?? null,
          jobRoleId: r.jobRoleId ?? null,
          equipmentId: r.equipmentId ?? null,
          companyId: r.companyId ?? null,
          crewId: r.crewId ?? null,
          allocationPct: r.allocationPct ?? 100,
        })),
      });
      await onChanged();
      if (!res.changed) {
        toast.message("No change — those assignments were already in place.");
        return res;
      }
      const who = name ?? plural(resources.length, "resource");
      const scope =
        res.changed === 1 && taskIds.length === 1
          ? label(taskIds[0])
          : plural(res.changed, "task");
      toast.success(
        mode === "remove"
          ? `Removed ${who} from ${scope}.`
          : mode === "replace"
            ? `Updated crew on ${scope}.`
            : `Assigned ${who} to ${scope}.`
      );
      return res;
    } catch (error) {
      toast.error(errMsg(error));
      return null;
    }
  }

  async function shift(ids: number[], workDays: number) {
    try {
      const res = await shiftDates.mutateAsync({ projectId, ids, workDays });
      await onChanged();
      const notes = [
        res.held
          ? `${plural(res.held, "task")} held by logic outside the selection${res.heldNames.length ? `: ${res.heldNames.join(", ")}` : ""}.`
          : "",
        res.skippedStarted
          ? `${plural(res.skippedStarted, "started task")} kept actual dates.`
          : "",
      ].filter(Boolean);
      const msg = `Shifted ${plural(res.shifted, "task")} ${workDays > 0 ? "+" : ""}${workDays} work day${Math.abs(workDays) === 1 ? "" : "s"}.`;
      if (res.held) toast.warning(msg, { description: notes.join(" ") });
      else
        toast.success(msg, {
          description: notes.join(" ") || "Schedule recalculated.",
        });
      return res;
    } catch (error) {
      toast.error(errMsg(error));
      return null;
    }
  }

  const dialog = (
    <AlertDialog
      open={!!confirm}
      onOpenChange={open => !open && setConfirm(null)}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{confirm?.title}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="text-[13px] leading-relaxed text-muted-foreground">
              {confirm?.body}
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              const run = confirm?.run;
              setConfirm(null);
              if (run) void run();
            }}
          >
            {confirm?.action}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  return { moveTasks, moveMany, assign, shift, pending, dialog };
}

export type TaskOps = ReturnType<typeof useTaskOps>;
