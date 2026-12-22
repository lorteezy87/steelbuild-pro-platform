/** The right-hand panel: the look of the tool in use, or everything about the markups selected. */
import { Switch } from "@/components/ui/switch";
import { fmtDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  MARK_STATUSES,
  MARK_STATUS_NAMES,
  type MarkStatus,
} from "@shared/marks";
import { Copy, Trash2, X } from "lucide-react";
import type { ReactNode } from "react";
import {
  KIND_NAMES,
  MARK_COLORS,
  MEASURES,
  STATUS_COLORS,
  lookOf,
  measureText,
  toPage,
  toolDef,
  type Mark,
  type MarkStyle,
  type Tool,
} from "./marks";
import { STAMPS, type StampDef } from "./stamps";
import { shownColor, type MarkEditing } from "./useMarkEditing";
import type { Markups } from "./useMarkups";
import type { ToolStyle } from "./useToolStyles";

const NO_LINE = ["highlight", "stamp", "text", "note", "count"];
const FILLS = ["rect", "ellipse", "polygon", "cloud", "cloudnote", "area"];
const SIZED = ["text", "callout", "cloudnote"];
const NOTE_PLACE: Record<string, string> = {
  text: "Text",
  callout: "Text",
  cloudnote: "Text",
  stamp: "Stamp text",
};

const field =
  "h-8 w-full rounded-[3px] border border-[var(--ks-rule)] bg-[var(--ks-paper)] px-2 text-[12px] outline-none focus:border-[var(--ks-accent)]";

function Section({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div
      role="group"
      aria-label={label}
      className="flex flex-col gap-1.5 border-b border-[var(--ks-rule)] px-3 py-2.5"
    >
      <span className="text-xs font-semibold text-[var(--ks-ink-2)]">
        {label}
      </span>
      {children}
    </div>
  );
}

function Colors({
  value,
  onChange,
  what,
}: {
  value: string;
  onChange: (hex: string) => void;
  what: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {MARK_COLORS.map(c => {
        const on = value.toUpperCase() === c.hex;
        return (
          <button
            key={c.hex}
            type="button"
            aria-label={`${c.label} ${what}`}
            title={c.label}
            aria-pressed={on}
            onClick={() => onChange(c.hex)}
            className={cn(
              "size-[20px] rounded-full border-2",
              on
                ? "border-[var(--ks-ink)]"
                : "border-[var(--ks-paper)] hover:border-[var(--ks-rule)]"
            )}
            style={{ background: c.hex }}
          />
        );
      })}
      <input
        type="color"
        aria-label={`Other ${what}`}
        title="Other color"
        value={value.toLowerCase()}
        onChange={e => onChange(e.target.value.toUpperCase())}
        className="ml-auto h-[22px] w-[26px] cursor-pointer rounded-[3px] border border-[var(--ks-rule)] bg-transparent p-0"
      />
    </div>
  );
}

function Percent({
  label,
  value,
  onChange,
  min = 10,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min?: number;
}) {
  return (
    <div className="flex items-center gap-2">
      <input
        type="range"
        aria-label={label}
        min={min}
        max={100}
        step={5}
        value={Math.round(value * 100)}
        onChange={e => onChange(Number(e.target.value) / 100)}
        className="min-w-0 flex-1 accent-[var(--ks-accent)]"
      />
      <span className="num w-9 text-right text-xs text-[var(--ks-ink-2)]">
        {Math.round(value * 100)}%
      </span>
    </div>
  );
}

/** Colour, line, fill, text size and opacity, showing only what the kinds given can use. */
function StyleControls({
  kinds,
  value,
  onChange,
}: {
  kinds: string[];
  value: ToolStyle;
  onChange: (c: { color?: string; style?: MarkStyle }, key: string) => void;
}) {
  const all = (list: string[]) => kinds.every(k => list.includes(k));
  const look = lookOf(kinds[0], value.color, value.style);
  const highlight = all(["highlight"]);
  const style = (s: MarkStyle, key: string) => onChange({ style: s }, key);
  return (
    <>
      <Section label="Color">
        <Colors
          what="color"
          value={highlight ? (look.fill ?? value.color) : value.color}
          onChange={color => onChange({ color }, "color")}
        />
      </Section>
      {!kinds.some(k => NO_LINE.includes(k)) && (
        <Section label="Line">
          <div className="grid grid-cols-2 gap-2">
            <select
              aria-label="Line width"
              className={field}
              value={String(look.w)}
              onChange={e => style({ w: Number(e.target.value) }, "w")}
            >
              {[...new Set([0.5, 1, 1.5, look.w, 2.24, 3, 4, 6, 8, 12])]
                .sort((a, b) => a - b)
                .map(w => (
                  <option key={w} value={w}>
                    {w === 2.24 ? "Standard" : `${w} px`}
                  </option>
                ))}
            </select>
            <select
              aria-label="Line style"
              className={field}
              value={look.dash}
              onChange={e =>
                style({ dash: e.target.value as MarkStyle["dash"] }, "dash")
              }
            >
              <option value="solid">Solid</option>
              <option value="dashed">Dashed</option>
              <option value="dotted">Dotted</option>
            </select>
          </div>
        </Section>
      )}
      {all(FILLS) && (
        <Section label="Fill">
          <label className="flex items-center justify-between text-[12px]">
            Filled
            <Switch
              checked={!!look.fill}
              onCheckedChange={on =>
                style({ fill: on ? value.color : null }, "fill")
              }
            />
          </label>
          {look.fill && (
            <>
              <Colors
                what="fill"
                value={look.fill}
                onChange={fill => style({ fill }, "fill")}
              />
              <Percent
                label="Fill opacity"
                min={5}
                value={look.fillOpacity}
                onChange={fillOpacity => style({ fillOpacity }, "fillOpacity")}
              />
            </>
          )}
        </Section>
      )}
      {all(SIZED) && (
        <Section label="Text size">
          <select
            aria-label="Text size"
            className={field}
            value={String(look.size)}
            onChange={e => style({ size: Number(e.target.value) }, "size")}
          >
            {[...new Set([0.6, 0.8, 1, 1.5, 2, 3, 5, look.size])]
              .sort((a, b) => a - b)
              .map(s => (
                <option key={s} value={s}>
                  {s === 1 ? "Standard" : `${s}×`}
                </option>
              ))}
          </select>
        </Section>
      )}
      <Section label="Opacity">
        {highlight ? (
          <Percent
            label="Opacity"
            min={5}
            value={look.fillOpacity}
            onChange={fillOpacity => style({ fillOpacity }, "opacity")}
          />
        ) : (
          <Percent
            label="Opacity"
            value={look.opacity}
            onChange={opacity => style({ opacity }, "opacity")}
          />
        )}
      </Section>
    </>
  );
}

export function StatusSelect({
  value,
  onChange,
  disabled,
  className,
}: {
  /** null when the markups selected differ */
  value: MarkStatus | null;
  onChange: (s: MarkStatus) => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <span className={cn("relative flex items-center", className)}>
      <span
        aria-hidden
        className="pointer-events-none absolute left-2 size-2 rounded-full border border-[var(--ks-ink-2)]"
        style={
          value && STATUS_COLORS[value]
            ? {
                background: STATUS_COLORS[value],
                borderColor: STATUS_COLORS[value],
              }
            : undefined
        }
      />
      <select
        aria-label="Review status"
        disabled={disabled}
        value={value ?? ""}
        onChange={e => onChange(e.target.value as MarkStatus)}
        className={cn(field, "pl-6")}
      >
        {value == null && <option value="">Mixed</option>}
        {MARK_STATUSES.map(s => (
          <option key={s} value={s}>
            {MARK_STATUS_NAMES[s]}
          </option>
        ))}
      </select>
    </span>
  );
}

const bigButton =
  "inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-[3px] border border-[var(--ks-rule)] text-[12px] font-semibold hover:bg-[var(--ks-gray-soft)] disabled:opacity-40";

function Selected({
  marks,
  editing,
  W,
  H,
  fpu,
  userName,
}: {
  marks: Markups;
  editing: MarkEditing;
  W: number;
  H: number;
  fpu: number | null;
  userName: (id: number | null) => string;
}) {
  const { picked } = marks,
    [m] = picked,
    mine = picked.filter(marks.mayEdit);
  const one = picked.length === 1 ? m : null;
  const status = picked.every(x => x.status === m.status) ? m.status : null;
  return (
    <>
      {one && MEASURES.includes(one.kind) && (
        <div className="num border-b border-[var(--ks-rule)] px-3 py-2.5 text-[15px] font-semibold">
          {measureText(one.kind, toPage(one.points, W, H), fpu)}
        </div>
      )}
      <Section label="Review status">
        <StatusSelect
          value={status}
          disabled={!marks.canMark}
          onChange={s => editing.review(picked, s)}
        />
        {one?.statusBy != null && one.statusAt && (
          <span className="text-xs text-[var(--ks-ink-2)]">
            {MARK_STATUS_NAMES[one.status]} by {userName(one.statusBy)} ·{" "}
            {fmtDateTime(one.statusAt)}
          </span>
        )}
      </Section>
      {one && (
        <Section label={NOTE_PLACE[one.kind] ?? "Note"}>
          {mine.length ? (
            <textarea
              key={`${one.id}|${one.note ?? ""}`}
              aria-label={NOTE_PLACE[one.kind] ?? "Note"}
              defaultValue={one.note ?? ""}
              placeholder="Add a note"
              maxLength={500}
              rows={3}
              onBlur={e => {
                const text = e.currentTarget.value.trimEnd();
                if (text !== (one.note ?? "") && (text || one.kind !== "text"))
                  editing.setNote(one, text);
              }}
              className={cn(field, "h-auto resize-y py-1.5 leading-snug")}
            />
          ) : (
            <span className="whitespace-pre-wrap text-[12px] leading-snug">
              {one.note || "No note."}
            </span>
          )}
        </Section>
      )}
      {mine.length > 0 && (
        <StyleControls
          kinds={mine.map(x => x.kind)}
          value={{ color: shownColor(mine[0]), style: mine[0].style }}
          onChange={(c, key) => editing.restyle(mine, c, key)}
        />
      )}
      {marks.canMark && (
        <div className="flex gap-2 px-3 py-2.5">
          <button
            type="button"
            onClick={editing.duplicate}
            className={bigButton}
          >
            <Copy className="size-3.5" /> Duplicate
          </button>
          <button
            type="button"
            disabled={!mine.length}
            onClick={() => marks.remove(picked)}
            className={cn(bigButton, "text-[var(--ks-red-strong)]")}
          >
            <Trash2 className="size-3.5" /> Delete
          </button>
        </div>
      )}
      {one && (
        <p className="px-3 pb-3 text-xs leading-snug text-[var(--ks-ink-2)]">
          {userName(one.createdBy)} · {fmtDateTime(one.createdAt)} · Rev{" "}
          {one.rev}
          {!mine.length &&
            marks.canMark &&
            ". Only its author or an editor can change it. Anyone who can mark up can set its status."}
        </p>
      )}
    </>
  );
}

export function markTitle(picked: Mark[]) {
  const [m] = picked;
  return picked.length > 1
    ? `${picked.length} markups`
    : `${m.label ? m.label + " · " : ""}${KIND_NAMES[m.kind] ?? "Markup"}`;
}

export function PropertiesPanel({
  tool,
  marks,
  editing,
  styleFor,
  setStyleFor,
  keepOn,
  setKeepOn,
  W,
  H,
  fpu,
  userName,
  narrow,
  onClose,
}: {
  tool: Tool;
  marks: Markups;
  editing: MarkEditing;
  styleFor: (kind: string) => ToolStyle;
  setStyleFor: (
    kind: NonNullable<ReturnType<typeof toolDef>>["id"],
    s: ToolStyle
  ) => void;
  keepOn: boolean;
  setKeepOn: (on: boolean) => void;
  W: number;
  H: number;
  fpu: number | null;
  userName: (id: number | null) => string;
  narrow: boolean;
  onClose: () => void;
}) {
  const def = toolDef(tool),
    drawing = marks.canMark && def?.gesture && def.id !== "cal" ? def : null;
  const { picked } = marks;
  const title = picked.length
    ? markTitle(picked)
    : drawing
      ? drawing.id === "stamp"
        ? "Stamps"
        : `New ${drawing.label.toLowerCase()}`
      : "Properties";
  return (
    <aside
      aria-label="Properties"
      className={cn(
        "z-[4] flex flex-none flex-col bg-[var(--ks-paper)] text-[var(--ks-ink)]",
        narrow
          ? "absolute inset-x-0 bottom-0 max-h-[55%] border-t border-[var(--ks-rule)] shadow-[0_-6px_24px_rgba(0,0,0,0.35)]"
          : "w-[236px] border-l border-[var(--ks-rule)]"
      )}
    >
      <div className="flex items-center gap-2 border-b border-[var(--ks-rule)] px-3 py-2">
        <h2 className="num min-w-0 flex-1 truncate text-[13px] font-semibold">
          {title}
        </h2>
        <button
          type="button"
          aria-label="Hide properties"
          title="Hide properties"
          onClick={onClose}
          className="grid size-6 place-items-center rounded-[3px] text-[var(--ks-ink-2)] hover:bg-[var(--ks-gray-soft)]"
        >
          <X className="size-4" />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {picked.length ? (
          <Selected
            marks={marks}
            editing={editing}
            W={W}
            H={H}
            fpu={fpu}
            userName={userName}
          />
        ) : drawing?.id === "stamp" ? (
          <StampPicker stamp={editing.stamp} onPick={editing.setStamp} />
        ) : drawing ? (
          <>
            <StyleControls
              kinds={[drawing.id]}
              value={styleFor(drawing.id)}
              onChange={c => {
                const now = styleFor(drawing.id);
                const style = { ...now.style, ...c.style };
                if (c.color && drawing.id === "highlight") style.fill = c.color;
                setStyleFor(drawing.id, {
                  color: c.color ?? now.color,
                  style: Object.keys(style).length ? style : null,
                });
              }}
            />
            {!drawing.stays && (
              <label className="flex items-center justify-between gap-3 px-3 py-2.5 text-[12px]">
                Keep the tool on after drawing
                <Switch checked={keepOn} onCheckedChange={setKeepOn} />
              </label>
            )}
          </>
        ) : (
          <p className="px-3 py-3 text-[12px] leading-relaxed text-[var(--ks-ink-2)]">
            {marks.canMark
              ? "Nothing selected. Click a markup, or drag a box around several, to change them."
              : marks.loaded
                ? "View only. Markups need drawing upload access on this job."
                : "Loading markups…"}
          </p>
        )}
      </div>
    </aside>
  );
}

function StampPicker({
  stamp,
  onPick,
}: {
  stamp: StampDef;
  onPick: (s: StampDef) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5 p-3">
      {STAMPS.map(s => (
        <button
          key={s.id}
          type="button"
          aria-pressed={stamp.id === s.id}
          onClick={() => onPick(s)}
          className={cn(
            "rounded-[4px] border-2 bg-[var(--ks-drawing-paper)] px-2 py-1.5 text-xs font-semibold leading-tight",
            stamp.id === s.id
              ? "outline-2 outline-offset-1 outline-[var(--ks-accent)]"
              : "opacity-85 hover:opacity-100"
          )}
          style={{ color: s.color, borderColor: s.color }}
        >
          {s.text}
        </button>
      ))}
      <p className="pt-1 text-xs leading-snug text-[var(--ks-ink-2)]">
        Click the sheet to place it. It carries your name and today's date. It
        doesn't change the sheet's approval status in the register.
      </p>
    </div>
  );
}
