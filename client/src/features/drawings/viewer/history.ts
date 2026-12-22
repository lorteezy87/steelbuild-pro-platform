/**
 * Markup changes that can be run backwards. A step names markups by id. The server hides a removed markup instead of
 * erasing it, so undoing an add is a remove, and undoing a remove brings the same markup back.
 */
import type { Mark } from "./marks";

export type MarkPatch = Partial<
  Pick<Mark, "points" | "color" | "note" | "style" | "status">
>;
export type Step = {
  add?: Mark[];
  update?: { id: number; before: MarkPatch; after: MarkPatch }[];
  remove?: number[];
  restore?: number[];
};
export type Entry = { step: Step; key?: string; at: number };
export type History = { past: Entry[]; future: Entry[] };

const LIMIT = 200;
/** Repeats of one action (nudging, dragging a slider) this close together undo as one. */
export const TOGETHER_MS = 1000;
export const EMPTY: History = { past: [], future: [] };

/** The step as redo repeats it: what it first added is brought back, not added again. */
const settled = ({ add = [], restore = [], ...rest }: Step): Step => ({
  ...rest,
  restore: [...restore, ...add.map(m => m.id)],
});
const invert = (s: Step): Step => ({
  update: s.update?.map(u => ({ id: u.id, before: u.after, after: u.before })),
  remove: s.restore,
  restore: s.remove,
});

/** Two updates of the same markups as one, or null when they aren't that. */
export function merge(a: Step, b: Step): Step | null {
  const only = (s: Step) =>
    s.add?.length || s.remove?.length || s.restore?.length
      ? null
      : (s.update ?? null);
  const ua = only(a),
    ub = only(b);
  if (!ua || !ub || ua.length !== ub.length) return null;
  const update = [];
  for (const u of ua) {
    const v = ub.find(x => x.id === u.id);
    if (!v) return null;
    update.push({
      id: u.id,
      before: { ...v.before, ...u.before },
      after: { ...u.after, ...v.after },
    });
  }
  return { update };
}

export function record(h: History, e: Entry): History {
  const last = h.past[h.past.length - 1];
  if (last && e.key && last.key === e.key && e.at - last.at < TOGETHER_MS) {
    const step = merge(last.step, e.step);
    if (step)
      return { past: [...h.past.slice(0, -1), { ...e, step }], future: [] };
  }
  const past = [...h.past, { ...e, step: settled(e.step) }].slice(-LIMIT);
  return { past, future: [] };
}
export function undo(h: History): { h: History; step: Step } | null {
  const e = h.past[h.past.length - 1];
  if (!e) return null;
  return {
    h: { past: h.past.slice(0, -1), future: [e, ...h.future] },
    step: invert(e.step),
  };
}
export function redo(h: History): { h: History; step: Step } | null {
  const [e, ...future] = h.future;
  return e ? { h: { past: [...h.past, e], future }, step: e.step } : null;
}

/** Newest last (on top); a markup still being saved has a negative id and goes after the saved ones. */
const order = (m: Mark) => (m.id < 0 ? 1e12 - m.id : m.id);

export type StepCtx = {
  /** turns the id a markup had before it was saved into its real one */
  idOf: (id: number) => number;
  /** removed markups as they last were */
  gone: Map<number, Mark>;
  me: number;
};
/** The markups after a step. */
export function applyStep(marks: Mark[], s: Step, ctx: StepCtx): Mark[] {
  const { idOf, gone, me } = ctx;
  const out = new Map(marks.map(m => [m.id, m]));
  for (const id of (s.restore ?? []).map(idOf)) {
    const m = gone.get(id);
    if (m && !out.has(id)) out.set(id, { ...m, id });
  }
  for (const m of s.add ?? []) if (!out.has(idOf(m.id))) out.set(m.id, m);
  for (const u of s.update ?? []) {
    const m = out.get(idOf(u.id));
    if (!m) continue;
    const { status } = u.after,
      reviewed = status !== undefined && status !== m.status;
    out.set(m.id, {
      ...m,
      ...u.after,
      ...(reviewed && {
        statusBy: status === "open" ? null : me,
        statusAt: status === "open" ? null : new Date(),
      }),
    });
  }
  for (const id of s.remove ?? []) out.delete(idOf(id));
  return [...out.values()].sort((a, b) => order(a) - order(b));
}
