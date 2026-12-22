/** Setting a page's scale: printed on the sheet, a standard one, typed in, or worked out from a known length. */
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { useState } from "react";
import { scalesIn, type PrintedScale } from "./callouts";
import { card } from "./chrome";

const standard = (labels: string[]) => labels.flatMap(l => scalesIn(l));
const GROUPS: { title: string; scales: PrintedScale[] }[] = [
  {
    title: "Architectural",
    scales: standard(
      [
        "1/16",
        "3/32",
        "1/8",
        "3/16",
        "1/4",
        "3/8",
        "1/2",
        "3/4",
        "1",
        "1 1/2",
        "3",
      ].map(i => `${i}" = 1'-0"`)
    ),
  },
  {
    title: "Engineering",
    scales: standard([10, 20, 30, 40, 50, 60, 100].map(ft => `1" = ${ft}'-0"`)),
  },
];
const pick =
  "num h-8 rounded-[3px] border px-2 text-left text-[12px] font-medium hover:border-[var(--ks-accent)]";

export function ScaleDialog({
  open,
  onOpenChange,
  printed,
  paper,
  fpu,
  label,
  onSet,
  onCalibrate,
  onClear,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** scales printed on the sheet */
  printed: PrintedScale[];
  /** the page has a real paper size (a PDF); a picture can only be scaled from a known length */
  paper: boolean;
  fpu: number | null;
  /** the scale in force, or null */
  label: string | null;
  onSet: (feetPerUnit: number, label: string) => void;
  onCalibrate: () => void;
  onClear: () => void;
}) {
  const [typed, setTyped] = useState("");
  const [bad, setBad] = useState(false);
  const set = (s: PrintedScale, from = "") => {
    if (!open) return; // fading out: a late click must not change the scale
    onOpenChange(false);
    onSet(s.fpu, s.label + from);
  };
  const button = (s: PrintedScale, from = "") => {
    const on = !!fpu && Math.abs(fpu / s.fpu - 1) < 1e-6;
    return (
      <button
        key={s.label}
        type="button"
        aria-pressed={on}
        onClick={() => set(s, from)}
        className={cn(
          pick,
          on
            ? "border-[var(--ks-accent)] bg-[var(--ks-accent-soft)]"
            : "border-[var(--ks-rule)]"
        )}
      >
        {s.label}
      </button>
    );
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] gap-3 overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Page scale</DialogTitle>
          <DialogDescription>
            {label
              ? `Set to ${label}. Measurements on this page use it.`
              : "Measurements on this page need a scale."}
          </DialogDescription>
        </DialogHeader>
        <button
          type="button"
          onClick={() => {
            onOpenChange(false);
            onCalibrate();
          }}
          className="h-9 rounded-[3px] bg-[var(--ks-solid)] px-3 text-[13px] font-semibold text-white"
        >
          Set scale by known length
        </button>
        <p className="text-[12px] leading-snug text-muted-foreground">
          {paper
            ? "Draw along a dimension you know. It's right even if the PDF was printed at half size; the scales below are not."
            : "This is a picture without a paper size, so its scale has to come from a dimension you know."}
        </p>
        {paper && (
          <>
            {printed.length > 0 && (
              <div className="flex flex-col gap-1.5">
                <span className="text-[12px] font-semibold">
                  Printed on this sheet
                </span>
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                  {printed.slice(0, 6).map(s => button(s, " (printed)"))}
                </div>
              </div>
            )}
            {GROUPS.map(g => (
              <div key={g.title} className="flex flex-col gap-1.5">
                <span className="text-[12px] font-semibold">{g.title}</span>
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                  {g.scales.map(s => button(s))}
                </div>
              </div>
            ))}
            <form
              className="flex flex-col gap-1.5"
              onSubmit={e => {
                e.preventDefault();
                const [s] = scalesIn(typed);
                if (s) set(s);
                else setBad(true);
              }}
            >
              <label htmlFor="sv-scale" className="text-[12px] font-semibold">
                Another scale
              </label>
              <div className="flex gap-1.5">
                <input
                  id="sv-scale"
                  value={typed}
                  aria-invalid={bad}
                  aria-describedby={bad ? "sv-scale-bad" : undefined}
                  placeholder={`e.g. 5/8" = 1'-0"`}
                  onChange={e => {
                    setTyped(e.target.value);
                    setBad(false);
                  }}
                  className="num h-8 min-w-0 flex-1 rounded-[3px] border border-[var(--ks-rule)] bg-[var(--ks-paper)] px-2 text-[12px] outline-none focus:border-[var(--ks-accent)]"
                />
                <button
                  type="submit"
                  className="h-8 rounded-[3px] border border-[var(--ks-rule)] px-3 text-[12px] font-semibold"
                >
                  Set
                </button>
              </div>
              {bad && (
                <span
                  id="sv-scale-bad"
                  role="alert"
                  className="text-[12px] text-[var(--ks-red-strong)]"
                >
                  Type it as inches = feet, e.g. 5/8" = 1'-0".
                </span>
              )}
            </form>
          </>
        )}
        {label && (
          <button
            type="button"
            onClick={() => {
              onOpenChange(false);
              onClear();
            }}
            className="self-start text-[12px] font-semibold text-[var(--ks-red-strong)] hover:underline"
          >
            Clear scale
          </button>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Asks for the real length of the line just drawn along a known dimension. */
export function KnownLengthForm({
  saving,
  onSet,
  onCancel,
}: {
  saving: boolean;
  onSet: (text: string) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState("");
  return (
    <form
      onSubmit={e => {
        e.preventDefault();
        onSet(text);
      }}
      className={cn(
        card,
        "left-1/2 top-3 flex max-w-[92vw] -translate-x-1/2 flex-wrap items-center gap-2 px-3 py-2.5"
      )}
    >
      <label htmlFor="sv-known" className="text-[12px] font-semibold">
        Real length of the line you drew
      </label>
      <input
        id="sv-known"
        autoFocus
        maxLength={40}
        value={text}
        placeholder={`e.g. 20'-0"`}
        onChange={e => setText(e.target.value)}
        onKeyDown={e => {
          if (e.key !== "Escape") return;
          e.preventDefault();
          e.stopPropagation();
          onCancel();
        }}
        className="num h-[30px] w-[140px] rounded-[3px] border border-[var(--ks-rule)] bg-[var(--ks-paper)] px-2 text-[13px] outline-none focus:border-[var(--ks-accent)]"
      />
      <button
        type="submit"
        disabled={saving}
        className="h-[30px] rounded-[3px] bg-[var(--ks-solid)] px-3 text-[12px] font-semibold text-white disabled:opacity-60"
      >
        Set scale
      </button>
      <button
        type="button"
        onClick={onCancel}
        className="h-[30px] rounded-[3px] border border-[var(--ks-rule)] px-2.5 text-[12px] font-medium"
      >
        Cancel
      </button>
    </form>
  );
}
