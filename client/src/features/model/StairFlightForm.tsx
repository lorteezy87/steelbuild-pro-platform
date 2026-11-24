import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  formatFeet,
  parseFeet,
  STAIR_FIELD_HELP,
  stairChecks,
  stairSheets,
  stairSteps,
  type GuideSheet,
  type StairFieldKey,
} from "@shared/stairGuide";
import type { StairFlight } from "@shared/stairs";
import { Check, FileSearch } from "lucide-react";
import { useEffect, useId, useState, type ReactNode } from "react";

type Patch = (change: Partial<StairFlight>) => void;

/** "Where to find it": the drawing view, what the callout looks like, and this job's sheets of that kind. */
function Where({ field }: { field: StairFieldKey }) {
  const help = STAIR_FIELD_HELP[field];
  return (
    <span className="mt-1 block text-[11px] leading-snug text-muted-foreground">
      <span className="block">{help.what}</span>
      <span className="mt-0.5 block">
        <FileSearch className="mr-1 inline size-3 align-[-2px]" aria-hidden />
        <b className="font-medium text-foreground/80">Find it:</b> {help.where}
        {help.looksLike && (
          <>
            {" "}
            Looks like{" "}
            <span className="whitespace-nowrap rounded bg-muted px-1 font-mono text-[10.5px] text-foreground/80">
              {help.looksLike}
            </span>
          </>
        )}
      </span>
    </span>
  );
}

/** A length typed the way the drawing prints it (10'-1", 47'-0, 8.25). Stored as decimal feet. */
function FeetField({
  field,
  value,
  onChange,
  disabled,
  allowEmpty = true,
}: {
  field: StairFieldKey;
  value: number | null;
  onChange: (feet: number | null) => void;
  disabled: boolean;
  allowEmpty?: boolean;
}) {
  const id = useId();
  const help = STAIR_FIELD_HELP[field];
  const [text, setText] = useState(() => formatFeet(value));
  // Follow changes made elsewhere (another flight selected, a drawing note applied) without fighting the typist.
  useEffect(() => {
    const typed = parseFeet(text);
    if (
      value == null
        ? text.trim() !== "" && typed != null
        : typed == null || Math.abs(typed - value) > 1e-9
    )
      setText(formatFeet(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  const parsed = parseFeet(text);
  const invalid = text.trim() !== "" && parsed == null;
  return (
    <div className="text-xs">
      <label htmlFor={id} className="font-medium text-foreground">
        {help.label}
      </label>
      <Input
        id={id}
        inputMode="text"
        autoComplete="off"
        spellCheck={false}
        placeholder={help.example ? `e.g. ${help.example}` : undefined}
        value={text}
        disabled={disabled}
        aria-invalid={invalid}
        aria-describedby={`${id}-hint`}
        className={cn("mt-1 font-mono", invalid && "border-red-500")}
        onChange={e => {
          const next = e.target.value;
          setText(next);
          const feet = parseFeet(next);
          if (next.trim() === "") {
            if (allowEmpty) onChange(null);
          } else if (feet != null) onChange(feet);
        }}
        onBlur={() => {
          if (!invalid && (value != null || allowEmpty))
            setText(formatFeet(value));
        }}
      />
      <span id={`${id}-hint`}>
        {invalid && (
          <span role="alert" className="mt-1 block text-[11px] text-red-600">
            Not a length. Type it as printed, like 10'-1" or 47'-0, or decimal
            feet like 10.5.
          </span>
        )}
        <Where field={field} />
      </span>
    </div>
  );
}

function Step({
  n,
  title,
  from,
  done,
  links,
  openSheet,
  children,
}: {
  n: number;
  title: string;
  from?: string;
  done: boolean;
  links?: GuideSheet[];
  openSheet?: (id: number) => void;
  children: ReactNode;
}) {
  return (
    <fieldset className="rounded-lg border p-3">
      <legend className="flex items-center gap-2 px-1 text-sm font-semibold">
        <span
          className={cn(
            "grid size-5 place-items-center rounded-full text-[11px]",
            done ? "bg-emerald-600 text-white" : "bg-muted text-foreground"
          )}
          aria-hidden
        >
          {done ? <Check className="size-3" /> : n}
        </span>
        {title}
        {from && (
          <span className="text-xs font-normal text-muted-foreground">
            from the {from}
          </span>
        )}
        <span className="sr-only">
          {done ? "(complete)" : "(not complete)"}
        </span>
      </legend>
      {links && links.length > 0 && openSheet && (
        <p
          className="mb-3 flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground"
          data-sheet-links
        >
          <span>Open the sheet:</span>
          {links.slice(0, 8).map(s => (
            <button
              key={s.id}
              type="button"
              title={`${s.sheet} ${s.title}`}
              className="rounded border px-1.5 py-0.5 font-mono text-[11px] text-foreground hover:bg-muted"
              onClick={() => openSheet(s.id)}
            >
              {s.sheet}
            </button>
          ))}
          {links.length > 8 && (
            <span>+{links.length - 8} more in Drawings</span>
          )}
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2">{children}</div>
    </fieldset>
  );
}

const DIRECTIONS: [number, string, string][] = [
  [0, "→", "climbs right"],
  [90, "↑", "climbs up the page"],
  [180, "←", "climbs left"],
  [-90, "↓", "climbs down the page"],
];

/** The entry form for one flight: three steps in the order the numbers are read off the drawings, each saying where to look. */
export function StairFlightForm({
  flight,
  patch,
  canEdit,
  sheets: jobSheets,
  openSheet,
}: {
  flight: StairFlight;
  patch: Patch;
  canEdit: boolean;
  sheets: GuideSheet[];
  openSheet: (id: number) => void;
}) {
  const sheets = stairSheets(jobSheets, flight.name);
  const steps = stairSteps(flight);
  const checks = stairChecks(flight);
  const disabled = !canEdit;
  const feet = (
    field: Extract<StairFieldKey, keyof StairFlight>,
    allowEmpty = true
  ) => (
    <FeetField
      key={field}
      field={field}
      value={flight[field] as number | null}
      disabled={disabled}
      allowEmpty={allowEmpty}
      onChange={v => patch({ [field]: v } as Partial<StairFlight>)}
    />
  );
  const number = (
    field: "risers" | "stringerDepth" | "stringerWidth" | "wall",
    unit: string,
    integer = false
  ) => {
    const help = STAIR_FIELD_HELP[field];
    return (
      <label key={field} className="text-xs">
        <span className="font-medium text-foreground">
          {help.label}
          {unit && ` (${unit})`}
        </span>
        <Input
          type="number"
          step={integer ? 1 : "any"}
          min={integer ? 2 : 0}
          inputMode={integer ? "numeric" : "decimal"}
          placeholder={help.example ? `e.g. ${help.example}` : undefined}
          className="mt-1 font-mono"
          value={flight[field] == null ? "" : String(flight[field])}
          disabled={disabled}
          onChange={e => {
            const v = e.target.value === "" ? null : Number(e.target.value);
            if (v != null || field === "risers")
              patch({ [field]: v } as Partial<StairFlight>);
          }}
        />
        <Where field={field} />
      </label>
    );
  };
  const next = steps.find(s => !s.done);
  return (
    <div className="space-y-3">
      <ol
        className="flex flex-wrap gap-1.5 text-xs"
        aria-label="Progress on this flight"
      >
        {steps.map((s, i) => (
          <li
            key={s.key}
            className={cn(
              "flex items-center gap-1 rounded-full border px-2 py-0.5",
              s.done
                ? "border-emerald-600/40 bg-emerald-600/10 text-emerald-800 dark:text-emerald-300"
                : "text-muted-foreground"
            )}
          >
            {s.done ? (
              <Check className="size-3" aria-hidden />
            ) : (
              <span aria-hidden>{i + 1}</span>
            )}{" "}
            {s.title}
          </li>
        ))}
      </ol>
      {next && next.missing.length > 0 && (
        <p role="status" className="text-xs text-amber-700 dark:text-amber-400">
          Next: {next.missing.join(", ")}.
        </p>
      )}

      <label className="block text-xs">
        <span className="font-medium text-foreground">
          {STAIR_FIELD_HELP.name.label}
        </span>
        <Input
          className="mt-1"
          value={flight.name}
          disabled={disabled}
          placeholder={`e.g. ${STAIR_FIELD_HELP.name.example}`}
          onChange={e => patch({ name: e.target.value })}
        />
        <Where field="name" />
      </label>
      <label className="block text-xs">
        <span className="font-medium text-foreground">
          {STAIR_FIELD_HELP.mark.label}{" "}
          <span className="font-normal text-muted-foreground">(optional)</span>
        </span>
        <Input
          className="mt-1 font-mono"
          value={flight.mark ?? ""}
          maxLength={40}
          disabled={disabled}
          placeholder={`e.g. ${STAIR_FIELD_HELP.mark.example}`}
          onChange={e => patch({ mark: e.target.value || undefined })}
        />
        <Where field="mark" />
      </label>

      <Step
        n={1}
        title="Heights"
        from="section or elevation sheet"
        done={steps[0].done}
        links={sheets.section}
        openSheet={openSheet}
      >
        {feet("bottom")}
        {feet("top")}
        {number("risers", "", true)}
      </Step>

      <Step
        n={2}
        title="Size"
        from="plan sheet"
        done={steps[1].done}
        links={sheets.plan}
        openSheet={openSheet}
      >
        {feet("run")}
        {feet("width")}
      </Step>

      {checks.length > 0 && (
        <div className="space-y-1">
          {checks.map(c => (
            <p
              key={c.text}
              role={c.tone === "warn" ? "alert" : "status"}
              className={cn(
                "rounded p-2 text-xs",
                c.tone === "warn"
                  ? "border border-amber-500 text-amber-800 dark:text-amber-300"
                  : "bg-muted"
              )}
            >
              {c.text}
            </p>
          ))}
        </div>
      )}

      <Step n={3} title="Position" from="plan sheet" done={steps[2].done}>
        <p className="text-[11px] leading-snug text-muted-foreground sm:col-span-2">
          Only matters when the job has more than one flight. Leave the first
          flight at 0, 0. For the rest, click the bottom and top of the flight
          on the drawing at left and press{" "}
          <b className="font-medium">Use position</b>, or use{" "}
          <b className="font-medium">Continue from top</b> /{" "}
          <b className="font-medium">switchback</b> below and it is filled in
          for you.
        </p>
        <div className="text-xs sm:col-span-2">
          <span className="font-medium text-foreground">
            {STAIR_FIELD_HELP.heading.label}
          </span>
          <div
            className="mt-1 flex flex-wrap items-center gap-1.5"
            role="group"
            aria-label="Direction the stair climbs"
          >
            {DIRECTIONS.map(([deg, arrow, label]) => (
              <button
                key={deg}
                type="button"
                disabled={disabled}
                aria-pressed={flight.heading === deg}
                title={`${deg}°: ${label}`}
                className={cn(
                  "grid size-8 place-items-center rounded border text-base",
                  flight.heading === deg && "bg-primary text-primary-foreground"
                )}
                onClick={() => patch({ heading: deg })}
              >
                <span aria-hidden>{arrow}</span>
                <span className="sr-only">{label}</span>
              </button>
            ))}
            <Input
              type="number"
              step="any"
              aria-label="Direction in degrees"
              className="w-24 font-mono"
              value={String(flight.heading)}
              disabled={disabled}
              onChange={e => {
                if (
                  e.target.value !== "" &&
                  Number.isFinite(Number(e.target.value))
                )
                  patch({ heading: Number(e.target.value) });
              }}
            />
            <span className="text-muted-foreground">degrees</span>
          </div>
          <Where field="heading" />
        </div>
        {feet("x", false)}
        {feet("y", false)}
      </Step>

      <details className="rounded-lg border p-3">
        <summary className="cursor-pointer text-sm font-semibold">
          Landing, stringers and rails{" "}
          <span className="text-xs font-normal text-muted-foreground">
            optional, for the picture
          </span>
        </summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {feet("landingDepth", false)}
          {feet("landingWidth", false)}
          {feet("landingOffset", false)}
          {feet("railHeight", false)}
          <label className="text-xs">
            <span className="font-medium text-foreground">Stringer type</span>
            <select
              aria-label="Stringer type"
              className="mt-1 block h-9 w-full rounded-md border bg-background px-2 text-sm"
              value={flight.stringerShape ?? "hss"}
              disabled={disabled}
              onChange={e =>
                patch({
                  stringerShape: e.target.value as "hss" | "channel" | "plate",
                })
              }
            >
              <option value="hss">HSS tube (HSS12X2X5/16)</option>
              <option value="channel">Channel (C12X20.7, MC12X10.6)</option>
              <option value="plate">Plate (PL 1/2 X 12)</option>
            </select>
            <span className="mt-1 block text-[11px] leading-snug text-muted-foreground">
              Read it from the stringer callout on the section or detail sheet.
              For a plate, depth is the plate height and wall is its thickness.
            </span>
          </label>
          {number("stringerDepth", "in")}
          {number("stringerWidth", "in")}
          {number("wall", "in")}
          <label className="text-xs">
            <span className="font-medium text-foreground">
              Tread thickness (in)
            </span>
            <Input
              type="number"
              step="any"
              className="mt-1 font-mono"
              value={flight.treadThickness ?? 2}
              disabled={disabled}
              onChange={e => patch({ treadThickness: Number(e.target.value) })}
            />
          </label>
          <label className="text-xs">
            <span className="font-medium text-foreground">
              Landing thickness (in)
            </span>
            <Input
              type="number"
              step="any"
              className="mt-1 font-mono"
              value={flight.landingThickness ?? 3}
              disabled={disabled}
              onChange={e =>
                patch({ landingThickness: Number(e.target.value) })
              }
            />
          </label>
        </div>
        <label className="mt-3 flex gap-2 text-xs">
          <input
            type="checkbox"
            checked={flight.rails}
            disabled={disabled}
            onChange={e => patch({ rails: e.target.checked })}
          />
          Show rails in the picture (illustrative only)
        </label>
      </details>
    </div>
  );
}
