/**
 * A sheet's markups and every change to them. A change shows at once, is sent to the server in order in the
 * background, and can be undone. Until the server has numbered a new markup it carries a negative id; `idOf` turns
 * that into its real id, so moving or deleting a markup before its first save has returned still lands on it.
 */
import type { MarkKind } from "@shared/marks";
import { errMsg } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  EMPTY,
  applyStep,
  merge,
  record,
  redo as redoOf,
  undo as undoOf,
  type History,
  type MarkPatch,
  type Step,
} from "./history";
import { mayChange, type Mark } from "./marks";

type At = { sheetId: number; rev: number; page: number };
type Op = {
  n: number;
  at: At;
  step: Step;
  key?: string;
  /** repeats of one action wait this long for the next, so a run of nudges is one save */
  due: number;
};
export type NewMark = Pick<Mark, "points" | "color" | "note" | "style"> & {
  kind: MarkKind;
};

const WAIT_MS = 400;
/** Negative ids, unique for as long as the app is open. */
let lastTemp = 0;
const placeOf = (at: At) => `${at.sheetId}:${at.rev}:${at.page}`;

export function useMarkups({
  at,
  say,
}: {
  at: At;
  say: (msg: string) => void;
}) {
  const utils = trpc.useUtils();
  const q = trpc.drawings.marks.useQuery(
    { sheetId: at.sheetId },
    { staleTime: 15_000 }
  );
  const send = trpc.drawings.applyMarks.useMutation();
  const md = q.data;
  const canMark = !!md?.canMark,
    canEdit = !!md?.canEdit,
    me = md?.me ?? -1;

  const [ops, setOps] = useState<Op[]>([]);
  const opsRef = useRef<Op[]>([]);
  const [picks, setPicks] = useState<number[]>([]);
  const [histories, setHistories] = useState<Record<string, History>>({});
  const histRef = useRef(histories);
  const busy = useRef<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const lastOp = useRef(0);
  const [ids] = useState(() => new Map<number, number>());
  const [gone] = useState(() => new Map<number, Mark>());

  const idOf = useCallback((id: number) => ids.get(id) ?? id, [ids]);
  const ctx = useMemo(() => ({ idOf, gone, me }), [idOf, gone, me]);
  const putOps = (next: Op[]) => {
    opsRef.current = next;
    setOps(next);
  };
  const putHistory = (place: string, h: History) => {
    histRef.current = { ...histRef.current, [place]: h };
    setHistories(histRef.current);
  };

  const all = useMemo(
    () =>
      ops
        .filter(o => o.at.sheetId === at.sheetId)
        .reduce((ms, o) => applyStep(ms, o.step, ctx), md?.marks ?? []),
    [ops, at.sheetId, ctx, md?.marks]
  );
  const allRef = useRef(all);
  allRef.current = all;
  const picked = useMemo(() => {
    const on = new Set(picks.map(idOf));
    return all.filter(m => on.has(m.id));
  }, [all, picks, idOf]);
  const mayEdit = (m: Mark) => mayChange(m, me, canMark, canEdit);

  /* ---------------- saving ---------------- */

  const pumpRef = useRef<() => Promise<void>>(async () => {});
  pumpRef.current = async () => {
    const op = opsRef.current[0];
    if (busy.current != null || !op) return;
    const wait = op.due - Date.now();
    clearTimeout(timer.current);
    if (wait > 0 && opsRef.current.length === 1) {
      timer.current = setTimeout(() => void pumpRef.current(), wait);
      return;
    }
    busy.current = op.n;
    const { step } = op,
      { sheetId } = op.at;
    // a negative id left here was never saved, so there is nothing on the server to change
    const saved = (list: number[] = []) => list.map(idOf).filter(id => id > 0);
    const input = {
      sheetId,
      add: (step.add ?? []).map(m => ({
        rev: m.rev,
        page: m.page,
        kind: m.kind as MarkKind,
        points: m.points,
        color: m.color,
        note: m.note,
        style: m.style,
      })),
      update: (step.update ?? [])
        .map(u => ({ id: idOf(u.id), ...u.after }))
        .filter(u => u.id > 0),
      remove: saved(step.remove),
      restore: saved(step.restore),
    };
    try {
      const some =
        input.add.length +
        input.update.length +
        input.remove.length +
        input.restore.length;
      if (some) {
        // a refetch already on its way would answer without this change
        await utils.drawings.marks.cancel({ sheetId });
        const res = await send.mutateAsync(input);
        const added = (step.add ?? []).map((m, i) => {
          const { id, label } = res.added[i];
          ids.set(m.id, id);
          const g = gone.get(m.id);
          if (g) gone.set(id, { ...g, id, label });
          return { ...m, id, label };
        });
        utils.drawings.marks.setData({ sheetId }, old =>
          old
            ? {
                ...old,
                marks: applyStep(old.marks, { ...step, add: added }, ctx),
              }
            : old
        );
      }
    } catch (e) {
      // what led up to a refused change can no longer be replayed
      putHistory(placeOf(op.at), EMPTY);
      toast.error(errMsg(e), {
        action: {
          label: "Try again",
          onClick: () => run(op.at, step),
        },
      });
    }
    putOps(opsRef.current.filter(o => o.n !== op.n));
    busy.current = null;
    if (opsRef.current.length) void pumpRef.current();
    else void utils.drawings.marks.invalidate({ sheetId });
  };

  const run = (where: At, step: Step, key?: string) => {
    if (where.sheetId === at.sheetId)
      for (const id of (step.remove ?? []).map(idOf)) {
        const m = allRef.current.find(x => x.id === id);
        if (m) gone.set(id, m);
      }
    const due = key ? Date.now() + WAIT_MS : 0,
      last = opsRef.current[opsRef.current.length - 1];
    const one =
      key && last?.key === key && last.n !== busy.current
        ? merge(last.step, step)
        : null;
    putOps(
      one
        ? [...opsRef.current.slice(0, -1), { ...last, step: one, due }]
        : [
            ...opsRef.current,
            { n: ++lastOp.current, at: where, step, key, due },
          ]
    );
    void pumpRef.current();
  };
  const act = (step: Step, key?: string) => {
    const place = placeOf(at);
    putHistory(
      place,
      record(histRef.current[place] ?? EMPTY, { step, key, at: Date.now() })
    );
    run(at, step, key);
  };

  // closing the tab with a change still on its way would lose it
  const unsaved = ops.length > 0;
  useEffect(() => {
    if (!unsaved) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  /* ---------------- changes ---------------- */

  const add = (items: NewMark[]): number[] => {
    if (!items.length) return [];
    const now = new Date();
    const marks = items.map(
      (m): Mark => ({
        ...m,
        id: --lastTemp,
        projectId: 0,
        sheetId: at.sheetId,
        rev: at.rev,
        page: at.page,
        label: null,
        status: "open",
        statusBy: null,
        statusAt: null,
        deletedAt: null,
        createdBy: me,
        createdAt: now,
        updatedAt: now,
      })
    );
    act({ add: marks });
    return marks.map(m => m.id);
  };

  /** Changes each markup by what `change` returns for it. Someone else's keeps everything but its review status. */
  const patch = (
    marks: Mark[],
    change: (m: Mark) => MarkPatch,
    key?: string
  ) => {
    let kept = 0;
    const update = marks.flatMap(m => {
      const after = change(m),
        keys = Object.keys(after) as (keyof MarkPatch)[];
      if (keys.some(f => f !== "status") && !mayEdit(m)) {
        kept++;
        return [];
      }
      if (keys.every(f => JSON.stringify(m[f]) === JSON.stringify(after[f])))
        return [];
      const before = Object.fromEntries(keys.map(f => [f, m[f]])) as MarkPatch;
      return [{ id: m.id, before, after }];
    });
    if (kept) say(theirs(kept));
    if (update.length) act({ update }, key);
  };

  const remove = (marks: Mark[]) => {
    const mine = marks.filter(mayEdit),
      kept = marks.length - mine.length;
    if (mine.length) {
      act({ remove: mine.map(m => m.id) });
      setPicks([]);
    }
    const n = mine.length;
    say(
      [
        n
          ? `${n === 1 ? "Markup" : `${n} markups`} removed. Ctrl+Z undoes it.`
          : "",
        kept ? theirs(kept) : "",
      ]
        .filter(Boolean)
        .join(" ")
    );
  };

  const hist = histories[placeOf(at)] ?? EMPTY;
  const replay = (of: typeof undoOf) => {
    const place = placeOf(at),
      r = of(histRef.current[place] ?? EMPTY);
    if (!r) return;
    putHistory(place, r.h);
    run(at, r.step);
    // show what came back or changed
    const touched = [
      ...(r.step.restore ?? []),
      ...(r.step.update ?? []).map(u => u.id),
    ];
    setPicks(touched);
  };

  return {
    loaded: !!md,
    scales: md?.scales,
    canMark,
    me,
    all,
    picked,
    pick: setPicks,
    idOf,
    mayEdit,
    add,
    patch,
    remove,
    undo: () => replay(undoOf),
    redo: () => replay(redoOf),
    canUndo: hist.past.length > 0,
    canRedo: hist.future.length > 0,
    saving: unsaved,
  };
}
export type Markups = ReturnType<typeof useMarkups>;

const theirs = (n: number) =>
  n === 1
    ? "One markup is someone else's. Only its author or an editor can change it."
    : `${n} markups are someone else's. Only their authors or an editor can change them.`;
