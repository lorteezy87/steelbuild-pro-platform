# Shared UI components

Framework: React 19 + Vite 7, wouter routing, tRPC + TanStack Query. Styling: Tailwind CSS 4 with CSS variables (`--ks-*`) in `client/src/index.css`. Primitives: shadcn/ui (Radix) in `client/src/components/ui/`, plus the app's own kit in `client/src/components/ks/` (PageHeader, Panel, Kpi, Pill, RecordDrawer, SimpleSelect, CardTable). Icons: lucide-react.

## App kit (`components/ks`)

### `client/src/components/ks/Layout.tsx`

```tsx
import { cn } from "@/lib/utils";
import { ScrollTabs } from "./ScrollTabs";
import { AlertTriangle, Loader2 } from "lucide-react";
import type { ReactNode } from "react";

/** Standard page header: small eyebrow, title, optional subtitle, actions on the right. */
export function PageHeader({
  eyebrow,
  title,
  subtitle,
  actions,
  className,
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-end justify-between gap-3 border-b border-[var(--ks-rule)] bg-[var(--ks-paper)] px-6 pb-5 pt-6",
        className
      )}
    >
      <div className="min-w-0">
        {eyebrow && <div className="label-caps mb-1">{eyebrow}</div>}
        <h1 className="ks-display truncate text-[24px] leading-tight text-[var(--ks-ink)]">
          {title}
        </h1>
        {subtitle && (
          <div className="mt-1 text-[14px] text-[var(--ks-muted)]">
            {subtitle}
          </div>
        )}
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      )}
    </div>
  );
}

/** Fact strip: label over value, hairline dividers. Pass cells as [label, value] pairs. */
export function TitleBlock({
  cells,
  className,
}: {
  cells: { label: string; value: ReactNode; wide?: boolean }[];
  className?: string;
}) {
  const cols = cells
    .map(c => (c.wide ? "minmax(220px,2.2fr)" : "minmax(110px,1fr)"))
    .join(" ");
  return (
    <div
      className={cn("title-block overflow-x-auto", className)}
      style={{ gridTemplateColumns: cols }}
    >
      {cells.map((c, i) => (
        <div key={i}>
          <div className="label-caps">{c.label}</div>
          <div className="mt-1 truncate text-[14px] font-medium text-[var(--ks-ink)]">
            {c.value}
          </div>
        </div>
      ))}
    </div>
  );
}

export function Panel({
  title,
  actions,
  children,
  className,
  bodyClassName,
}: {
  title?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={cn("ks-panel flex min-w-0 flex-col", className)}>
      {(title || actions) && (
        <header className="ks-panel-head">
          <div className="ks-section-title min-w-0 truncate">{title}</div>
          {actions && (
            <div className="flex items-center gap-1.5">{actions}</div>
          )}
        </header>
      )}
      <div className={cn("min-h-0 flex-1", bodyClassName)}>{children}</div>
    </section>
  );
}

/** KPI card: label with an optional tone dot, large tabular figure, optional sub line. */
export function Kpi({
  label,
  value,
  sub,
  tone,
  className,
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  tone?: "green" | "amber" | "red" | "orange" | "gray";
  className?: string;
}) {
  const dot =
    tone === "green"
      ? "bg-[var(--ks-green)]"
      : tone === "amber"
        ? "bg-[var(--ks-amber)]"
        : tone === "red"
          ? "bg-[var(--ks-red)]"
          : tone === "orange"
            ? "bg-[var(--ks-accent)]"
            : null;
  return (
    <div
      className={cn("ks-panel min-w-0 px-3.5 py-3 sm:px-5 sm:py-4", className)}
    >
      <div className="flex items-center gap-2 text-[12.5px] font-medium text-[var(--ks-muted)] sm:text-[13px]">
        {dot && <span className={cn("size-2 shrink-0 rounded-full", dot)} />}
        <span className="min-w-0">{label}</span>
      </div>
      <div className="num mt-1.5 break-words text-[22px] font-semibold leading-tight tracking-[-0.02em] text-[var(--ks-ink)] sm:mt-2 sm:text-[28px] sm:leading-none">
        {value}
      </div>
      {sub && (
        <div className="mt-2 text-[12.5px] text-[var(--ks-muted)]">{sub}</div>
      )}
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  body,
  action,
  className,
}: {
  icon?: ReactNode;
  title: string;
  body?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-2 px-6 py-12 text-center",
        className
      )}
    >
      {icon && <div className="text-[var(--ks-muted)]">{icon}</div>}
      <div className="ks-section-title">{title}</div>
      {body && (
        <div className="max-w-md text-[13.5px] text-[var(--ks-muted)]">
          {body}
        </div>
      )}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function Loading({
  label = "Loading…",
  className,
}: {
  label?: string;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex items-center justify-center gap-2 py-12 text-[13.5px] text-[var(--ks-ink-2)]",
        className
      )}
    >
      <Loader2 className="size-4 animate-spin text-[var(--ks-accent)]" />
      {label}
    </div>
  );
}

export function ErrorState({
  error,
  className,
}: {
  error: unknown;
  className?: string;
}) {
  const msg =
    error && typeof error === "object" && "message" in error
      ? String((error as { message: string }).message)
      : "Failed to load";
  return (
    <div
      className={cn(
        "m-6 flex items-start gap-2 rounded-lg border border-[color-mix(in_srgb,var(--ks-red-strong)_30%,white)] bg-[var(--ks-red-soft)] px-4 py-3 text-[13.5px] text-[var(--ks-red-strong)]",
        className
      )}
    >
      <AlertTriangle className="mt-0.5 size-4 shrink-0" />
      <div>{msg}</div>
    </div>
  );
}

/** Label + value row for detail drawers. */
export function Field({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("min-w-0", className)}>
      <div className="label-caps mb-1">{label}</div>
      <div className="min-w-0 text-[13.5px]">{children}</div>
    </div>
  );
}

/** Horizontal tab strip for sub-pages: medium-weight labels, 2px navy underline. */
export function TabStrip({
  tabs,
  active,
  onSelect,
  className,
}: {
  tabs: { key: string; label: ReactNode; badge?: ReactNode }[];
  active: string;
  onSelect: (key: string) => void;
  className?: string;
}) {
  return (
    <ScrollTabs
      activeKey={active}
      className={cn("border-b border-[var(--ks-rule)]", className)}
    >
      {tabs.map(t => (
        <button
          key={t.key}
          type="button"
          data-active={active === t.key}
          onClick={() => onSelect(t.key)}
          className={cn(
            "-mb-px flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2.5 text-[13.5px] font-medium transition-colors",
            active === t.key
              ? "border-[var(--ks-accent-ink)] text-[var(--ks-ink)]"
              : "border-transparent text-[var(--ks-muted)] hover:text-[var(--ks-ink)]"
          )}
        >
          {t.label}
          {t.badge}
        </button>
      ))}
    </ScrollTabs>
  );
}
```

### `client/src/components/ks/Controls.tsx`

```tsx
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useRefData } from "@/lib/ref";
import { cn } from "@/lib/utils";
import { useEffect, useRef, useState, type ReactNode } from "react";

/* ------------------------------------------------------------------ */
/* Right slide-over drawer for any record                              */
/* ------------------------------------------------------------------ */
export function RecordDrawer({
  open,
  onOpenChange,
  eyebrow,
  title,
  actions,
  children,
  width = 640,
  footer,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  eyebrow?: ReactNode;
  title: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  width?: number;
  footer?: ReactNode;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="flex w-full flex-col gap-0 border-l border-[var(--ks-rule)] bg-[var(--ks-paper)] p-0 shadow-[-12px_0_32px_rgba(16,24,40,0.10)] sm:max-w-none"
        style={{ maxWidth: `min(${width}px, 100vw)` }}
      >
        <SheetHeader className="gap-1 border-b border-[var(--ks-rule)] px-5 pb-3.5 pt-4 pr-12 text-left">
          {eyebrow && <div className="label-caps">{eyebrow}</div>}
          <SheetTitle className="text-[21px] leading-tight">{title}</SheetTitle>
          <SheetDescription className="sr-only">
            Record details
          </SheetDescription>
          {actions && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {actions}
            </div>
          )}
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {children}
        </div>
        {footer && (
          <div className="border-t border-[var(--ks-rule)] px-5 py-3">
            {footer}
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}

/* ------------------------------------------------------------------ */
/* Selects                                                             */
/* ------------------------------------------------------------------ */
const NONE = "__none";

export function SimpleSelect<T extends string>({
  value,
  onChange,
  options,
  placeholder = "Select…",
  allowNone,
  noneLabel = "— None —",
  className,
  disabled,
  size = "default",
}: {
  value: T | null | undefined;
  onChange: (v: T | null) => void;
  options: { value: T; label: ReactNode }[] | Record<T, string>;
  placeholder?: string;
  allowNone?: boolean;
  noneLabel?: string;
  className?: string;
  disabled?: boolean;
  size?: "sm" | "default";
}) {
  const opts = Array.isArray(options)
    ? options
    : (Object.entries(options) as [T, string][]).map(([v, l]) => ({
        value: v,
        label: l,
      }));
  return (
    <Select
      value={value ?? (allowNone ? NONE : undefined)}
      onValueChange={v => onChange(v === NONE ? null : (v as T))}
      disabled={disabled}
    >
      <SelectTrigger
        size={size}
        className={cn("w-full bg-[var(--ks-paper)]", className)}
      >
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {allowNone && <SelectItem value={NONE}>{noneLabel}</SelectItem>}
        {opts.map(o => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function UserSelect({
  value,
  onChange,
  allowNone = true,
  placeholder = "Select person…",
  includePassive = false,
  className,
  filter,
}: {
  value: number | null | undefined;
  onChange: (v: number | null) => void;
  allowNone?: boolean;
  placeholder?: string;
  includePassive?: boolean;
  className?: string;
  filter?: (u: {
    id: number;
    accessType: string;
    jobRoleId: number | null;
  }) => boolean;
}) {
  const { ref } = useRefData();
  const users = (ref?.users ?? []).filter(
    u =>
      u.isActive &&
      (includePassive || u.accessType !== "passive") &&
      (!filter || filter(u))
  );
  return (
    <SimpleSelect
      value={value != null ? String(value) : null}
      onChange={v => onChange(v ? Number(v) : null)}
      options={users.map(u => ({
        value: String(u.id),
        label: u.name ?? `User ${u.id}`,
      }))}
      allowNone={allowNone}
      placeholder={placeholder}
      className={className}
    />
  );
}

export function CompanySelect({
  value,
  onChange,
  type,
  allowNone = true,
  placeholder = "Select company…",
  className,
}: {
  value: number | null | undefined;
  onChange: (v: number | null) => void;
  type?: string | string[];
  allowNone?: boolean;
  placeholder?: string;
  className?: string;
}) {
  const { ref } = useRefData();
  const types = type ? (Array.isArray(type) ? type : [type]) : null;
  const cos = (ref?.companies ?? []).filter(
    c => !types || types.includes(c.type)
  );
  return (
    <SimpleSelect
      value={value != null ? String(value) : null}
      onChange={v => onChange(v ? Number(v) : null)}
      options={cos.map(c => ({ value: String(c.id), label: c.name }))}
      allowNone={allowNone}
      placeholder={placeholder}
      className={className}
    />
  );
}

/** Native date input bound to YYYY-MM-DD strings (or null). */
export function DateInput({
  value,
  onChange,
  className,
  disabled,
}: {
  value: string | null | undefined;
  onChange: (v: string | null) => void;
  className?: string;
  disabled?: boolean;
}) {
  return (
    <Input
      type="date"
      value={value ?? ""}
      disabled={disabled}
      onChange={e => onChange(e.target.value || null)}
      className={cn("num bg-[var(--ks-paper)]", className)}
    />
  );
}

/** Number input that yields numbers (or null when blank). */
/**
 * Parses what people actually type into a price or quantity box: "$1,250.50", " 117 ", "117." (mid-typing).
 * "" (or a lone "-" / ".") is null; anything else unparseable is NaN.
 */
export function parseNumberText(raw: string): number | null {
  const t = raw.replace(/[$,\s]/g, "");
  if (t === "" || t === "-" || t === "." || t === "-.") return null;
  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(t)) return Number.NaN;
  return Number(t);
}

/**
 * Text box for numbers (not type="number": Safari and Firefox report "$", commas or spaces as an empty value,
 * which made a controlled number box wipe itself while typing). Keeps what the person typed, reports the parsed
 * number, and marks the box invalid when it cannot be read.
 */
export function NumberInput({
  value,
  onChange,
  className,
  step: _step,
  min,
  placeholder,
  disabled,
}: {
  value: number | null | undefined;
  onChange: (v: number | null) => void;
  className?: string;
  step?: number | string;
  min?: number;
  placeholder?: string;
  disabled?: boolean;
}) {
  const shown = value == null || !Number.isFinite(value) ? "" : String(value);
  const [text, setText] = useState(shown);
  const reported = useRef<number | null | undefined>(value);
  // Follow value changes made elsewhere (form reset, another record), never the echo of our own typing.
  useEffect(() => {
    if (value !== reported.current) {
      reported.current = value;
      setText(shown);
    }
  }, [value, shown]);
  const parsed = parseNumberText(text);
  const invalid =
    Number.isNaN(parsed) || (parsed != null && min != null && parsed < min);
  return (
    <Input
      type="text"
      inputMode="decimal"
      autoComplete="off"
      value={text}
      placeholder={placeholder}
      disabled={disabled}
      aria-invalid={invalid || undefined}
      onChange={e => {
        const raw = e.target.value;
        setText(raw);
        const n = parseNumberText(raw);
        if (Number.isNaN(n)) return;
        reported.current = n;
        onChange(n);
      }}
      onBlur={() => {
        const n = parseNumberText(text);
        if (n != null && !Number.isNaN(n)) setText(String(n));
      }}
      className={cn(
        "num bg-[var(--ks-paper)]",
        invalid && "border-[var(--ks-red)]",
        className
      )}
    />
  );
}

/* ------------------------------------------------------------------ */
/* Confirm                                                             */
/* ------------------------------------------------------------------ */
export function ConfirmButton({
  children,
  title,
  body,
  confirmLabel = "Confirm",
  onConfirm,
  destructive,
  variant = "outline",
  size = "sm",
  disabled,
}: {
  children: ReactNode;
  title: string;
  body?: ReactNode;
  confirmLabel?: string;
  onConfirm: () => void;
  destructive?: boolean;
  variant?: "outline" | "ghost" | "destructive" | "default" | "secondary";
  size?: "sm" | "default" | "icon" | "lg";
  disabled?: boolean;
}) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button variant={variant} size={size} disabled={disabled}>
          {children}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          {body && (
            <AlertDialogDescription asChild>
              <div>{body}</div>
            </AlertDialogDescription>
          )}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={onConfirm}
            className={
              destructive
                ? "bg-destructive text-white hover:bg-destructive/90"
                : undefined
            }
          >
            {confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
```

### `client/src/components/ks/Status.tsx`

```tsx
import { cn } from "@/lib/utils";
import { COST_HEALTH, PRIORITIES, SCHEDULE_HEALTH } from "@shared/domain";

/* ------------------------------------------------------------------ */
/* Brand: the SteelBuild Pro diamond-plate badge (from steelbuild-pro  */
/* .com). The artwork sits on Foundry Black (#0B0E11), so it is shown  */
/* on that ground: the side menu, the sign-in panel, or a dark tile.   */
/* ------------------------------------------------------------------ */
export const BRAND_BADGE = "/brand/steelbuild-pro-badge-480.webp";
export const BRAND_BADGE_LG = "/brand/steelbuild-pro-badge-960.webp";
export const BRAND_ICON = "/brand/steelbuild-pro-icon-96.webp";

/** Square app icon (dark tile with the badge). */
export function BrandGlyph({
  size = 28,
  className,
}: {
  size?: number;
  className?: string;
  hole?: string;
}) {
  return (
    <img
      src={BRAND_ICON}
      width={size}
      height={size}
      alt=""
      aria-hidden
      draggable={false}
      className={cn(
        "shrink-0 rounded-md bg-[var(--ks-graphite)] object-cover",
        className
      )}
    />
  );
}

/**
 * Full logo: the diamond-plate badge. `size` sets its width.
 * Always placed on Foundry Black (`light` kept for older call sites).
 */
export function Wordmark({
  className,
  size = "md",
  width,
}: {
  className?: string;
  light?: boolean;
  tagline?: boolean;
  size?: "sm" | "md" | "lg";
  width?: number;
}) {
  const w = width ?? (size === "lg" ? 420 : size === "sm" ? 132 : 200);
  return (
    <img
      src={size === "lg" ? BRAND_BADGE_LG : BRAND_BADGE}
      width={w}
      height={Math.round((w * 317) / 480)}
      alt="SteelBuild Pro"
      draggable={false}
      className={cn("block h-auto max-w-full select-none", className)}
      style={{ width: w }}
    />
  );
}

/* ------------------------------------------------------------------ */
/* Status pills: soft tint, round dot, sentence case. Every tone's    */
/* text meets 4.5:1 on its tint.                                       */
/* ------------------------------------------------------------------ */
export type Tone =
  | "green"
  | "amber"
  | "red"
  | "blue"
  | "gray"
  | "orange"
  | "ink"
  | "hazard";

const TONE: Record<Tone, string> = {
  green:
    "bg-[var(--ks-green-soft)] text-[var(--ks-green)] ring-[color-mix(in_srgb,var(--ks-green)_22%,transparent)]",
  amber:
    "bg-[var(--ks-amber-soft)] text-[var(--ks-amber)] ring-[color-mix(in_srgb,var(--ks-amber)_24%,transparent)]",
  red: "bg-[var(--ks-red-soft)] text-[var(--ks-red-strong)] ring-[color-mix(in_srgb,var(--ks-red-strong)_22%,transparent)]",
  blue: "bg-[var(--ks-blue-soft)] text-[var(--ks-blue)] ring-[color-mix(in_srgb,var(--ks-blue)_20%,transparent)]",
  gray: "bg-[var(--ks-gray-soft)] text-[var(--ks-ink-2)] ring-[var(--ks-rule)]",
  orange:
    "bg-[var(--ks-accent-soft)] text-[var(--ks-accent-ink)] ring-[color-mix(in_srgb,var(--ks-accent-ink)_20%,transparent)]",
  ink: "bg-[var(--ks-solid)] text-white ring-[var(--ks-solid)]",
  hazard: "bg-[var(--ks-hold)] text-white ring-[var(--ks-hold)]",
};

const DOT: Record<Tone, string> = {
  green: "bg-[var(--ks-green)]",
  amber: "bg-[var(--ks-amber)]",
  red: "bg-[var(--ks-red)]",
  blue: "bg-[var(--ks-blue)]",
  gray: "bg-[var(--ks-muted)]",
  orange: "bg-[var(--ks-accent)]",
  ink: "bg-[var(--ks-solid-ink)]",
  hazard: "bg-[var(--ks-brand)]",
};

/**
 * `dot` adds a round status dot before the label. `hazard` (delayed, late,
 * over budget) switches a soft pill to the solid red exception style.
 */
export function Pill({
  tone = "gray",
  children,
  className,
  dot,
  hazard,
}: {
  tone?: Tone;
  children: React.ReactNode;
  className?: string;
  dot?: boolean;
  hazard?: boolean;
}) {
  const solidRed = hazard && tone === "red";
  return (
    <span
      className={cn(
        "inline-flex h-[22px] items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-[12px] font-medium leading-none ring-1 ring-inset",
        solidRed
          ? "bg-[var(--ks-red-fill)] text-white ring-[var(--ks-red-fill)]"
          : TONE[tone],
        className
      )}
    >
      {(dot || tone === "hazard") && (
        <span
          className={cn(
            "size-1.5 shrink-0 rounded-full",
            solidRed ? "bg-[var(--ks-solid-ink)]" : DOT[tone]
          )}
        />
      )}
      {children}
    </span>
  );
}

export const scheduleTone = (h: string | null | undefined): Tone =>
  h === "delayed"
    ? "red"
    : h === "at_risk"
      ? "amber"
      : h === "on_track"
        ? "green"
        : h === "blocked"
          ? "hazard"
          : h === "done"
            ? "blue"
            : "gray";

export const costTone = (h: string | null | undefined): Tone =>
  h === "overbudget"
    ? "red"
    : h === "at_risk"
      ? "amber"
      : h === "on_track"
        ? "green"
        : "gray";

export function ScheduleHealth({
  value,
  className,
}: {
  value: string | null | undefined;
  className?: string;
}) {
  if (!value) return <span className="text-muted-foreground">—</span>;
  const label = SCHEDULE_HEALTH[value as keyof typeof SCHEDULE_HEALTH] ?? value;
  return (
    <Pill tone={scheduleTone(value)} dot className={className}>
      {label}
    </Pill>
  );
}

export function CostHealth({
  value,
  className,
}: {
  value: string | null | undefined;
  className?: string;
}) {
  if (!value) return <span className="text-muted-foreground">—</span>;
  const label = COST_HEALTH[value as keyof typeof COST_HEALTH] ?? value;
  return (
    <Pill tone={costTone(value)} dot className={className}>
      {label}
    </Pill>
  );
}

export function PriorityBadge({ value }: { value: string | null | undefined }) {
  if (!value || value === "normal")
    return <span className="text-[12.5px] text-muted-foreground">Normal</span>;
  const tone: Tone =
    value === "critical" ? "red" : value === "high" ? "amber" : "gray";
  return (
    <Pill tone={tone}>
      {PRIORITIES[value as keyof typeof PRIORITIES] ?? value}
    </Pill>
  );
}

export function SlaBadge({ value }: { value: string | null | undefined }) {
  if (value === "delayed")
    return (
      <Pill tone="red" dot>
        Delayed
      </Pill>
    );
  if (value === "at_risk")
    return (
      <Pill tone="amber" dot>
        At risk
      </Pill>
    );
  return (
    <Pill tone="green" dot>
      On time
    </Pill>
  );
}

export function DeliveryRiskBadge({
  value,
}: {
  value: string | null | undefined;
}) {
  if (value === "late")
    return (
      <Pill tone="red" dot>
        Late
      </Pill>
    );
  if (value === "at_risk")
    return (
      <Pill tone="amber" dot>
        At risk
      </Pill>
    );
  if (value === "received")
    return (
      <Pill tone="blue" dot>
        Received
      </Pill>
    );
  return (
    <Pill tone="green" dot>
      On schedule
    </Pill>
  );
}

/**
 * Workflow state chip. The state's own color (admin-chosen hex, possibly
 * light) drives the dot and a faint tint; the label stays ink so it is
 * always readable.
 */
export function StateChip({
  name,
  color,
  category,
}: {
  name: string;
  color?: string | null;
  category?: string | null;
}) {
  const c =
    color ||
    (category === "end"
      ? "var(--ks-muted)"
      : category === "start"
        ? "var(--ks-blue)"
        : "var(--ks-accent-ink)");
  return (
    <span
      className="inline-flex h-[22px] items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-[12px] font-medium leading-none text-[var(--ks-ink)] ring-1 ring-inset"
      style={{
        background: `color-mix(in srgb, ${c} 10%, var(--ks-paper))`,
        ["--tw-ring-color" as string]: `color-mix(in srgb, ${c} 32%, var(--ks-rule))`,
      }}
    >
      <span
        className="size-1.5 shrink-0 rounded-full"
        style={{ background: c }}
      />
      {name}
    </span>
  );
}

/** Slim rounded progress bar with optional planned marker. */
export function ProgressBar({
  value,
  planned,
  className,
  tone = "orange",
}: {
  value: number;
  planned?: number | null;
  className?: string;
  tone?: "orange" | "green" | "ink";
}) {
  const v = Math.max(0, Math.min(100, value || 0));
  const fill =
    tone === "green"
      ? "bg-[var(--ks-green)]"
      : tone === "ink"
        ? "bg-[var(--ks-ink)]"
        : "bg-[var(--ks-accent)]";
  return (
    <div
      className={cn(
        "relative h-1.5 w-full overflow-hidden rounded-full bg-[var(--ks-gray-soft)]",
        className
      )}
    >
      <div
        className={cn("absolute inset-y-0 left-0 rounded-full", fill)}
        style={{ width: `${v}%` }}
      />
      {planned != null && (
        <div
          className="absolute inset-y-0 w-[2px] bg-[var(--ks-ink)]/70"
          style={{
            left: `calc(${Math.max(0, Math.min(100, planned))}% - 1px)`,
          }}
        />
      )}
    </div>
  );
}
```

### `client/src/components/ks/CardTable.tsx`

```tsx
import { cn } from "@/lib/utils";
import {
  useLayoutEffect,
  useRef,
  type ReactNode,
  type TableHTMLAttributes,
} from "react";

/** Columns that hold a sentence rather than a value take the full width of the card. */
const WIDE =
  /title|task|sequence|description|subject|notes|name|document|actions|weather/i;

/**
 * A data table that turns into a stack of cards on a phone, so a row can be read without scrolling sideways.
 * On wider screens it is the ordinary `ks-table`. Each cell is labeled from its column heading; the first column
 * becomes the card's heading. Rows that span the table (group headings, empty states) are left as they are.
 */
export function CardTable({
  className,
  children,
  ...rest
}: TableHTMLAttributes<HTMLTableElement> & { children: ReactNode }) {
  const ref = useRef<HTMLTableElement>(null);
  // Runs after every render: rows come and go with filters and paging, and labeling them is cheap.
  useLayoutEffect(() => {
    const table = ref.current;
    if (!table) return;
    const heads = [
      ...table.querySelectorAll<HTMLTableCellElement>(
        ":scope > thead > tr:last-child > th"
      ),
    ].map(th => th.textContent?.trim() ?? "");
    for (const row of table.querySelectorAll<HTMLTableRowElement>(
      ":scope > tbody > tr"
    )) {
      let column = 0;
      for (const cell of row.cells) {
        if (cell.colSpan > 1) {
          column += cell.colSpan;
          continue;
        }
        const label = heads[column++] ?? "";
        if (cell.dataset.label !== label) cell.dataset.label = label;
        const wide = WIDE.test(label) || !label;
        if (wide) cell.dataset.wide = "";
        else delete cell.dataset.wide;
      }
    }
  });
  return (
    <table ref={ref} className={cn("ks-table ks-cards", className)} {...rest}>
      {children}
    </table>
  );
}
```

### `client/src/components/ks/ScrollTabs.tsx`

```tsx
import { cn } from "@/lib/utils";
import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * A horizontally scrolling row of tabs that never hides where you are:
 * the active tab is scrolled into view, and a soft fade on either edge shows there is more to scroll to.
 */
export function ScrollTabs({
  activeKey,
  children,
  className,
  lead,
}: {
  activeKey: string;
  children: ReactNode;
  className?: string;
  lead?: ReactNode;
}) {
  const row = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState({ left: false, right: false });
  const measure = () => {
    const el = row.current;
    if (el)
      setEdge({
        left: el.scrollLeft > 4,
        right: el.scrollLeft + el.clientWidth < el.scrollWidth - 4,
      });
  };
  useEffect(() => {
    const el = row.current;
    if (!el) return;
    const active = el.querySelector<HTMLElement>("[data-active='true']");
    if (active) {
      // Centre the active tab without moving the page itself.
      const target =
        active.offsetLeft - (el.clientWidth - active.offsetWidth) / 2;
      el.scrollTo({ left: Math.max(0, target), behavior: "auto" });
    }
    measure();
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(measure);
    observer?.observe(el);
    return () => observer?.disconnect();
  }, [activeKey]);
  return (
    <div className={cn("relative flex min-w-0 items-stretch", className)}>
      {lead}
      <div className="relative min-w-0 flex-1">
        <div
          ref={row}
          onScroll={measure}
          className="flex gap-0 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {children}
        </div>
        <div
          aria-hidden
          className={cn(
            "pointer-events-none absolute inset-y-0 left-0 w-8 bg-gradient-to-r from-[var(--ks-paper)] to-transparent transition-opacity",
            edge.left ? "opacity-100" : "opacity-0"
          )}
        />
        <div
          aria-hidden
          className={cn(
            "pointer-events-none absolute inset-y-0 right-0 w-10 bg-gradient-to-l from-[var(--ks-paper)] to-transparent transition-opacity",
            edge.right ? "opacity-100" : "opacity-0"
          )}
        />
      </div>
    </div>
  );
}
```

### `client/src/components/ks/FullscreenButton.tsx`

```tsx
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Maximize2, Minimize2 } from "lucide-react";

/** Toolbar button for useFullscreen(). Shows "Exit full screen" while active. */
export function FullscreenButton({
  active,
  onToggle,
  className,
  label = true,
  hotkey = "Shift+F",
}: {
  active: boolean;
  onToggle: () => void;
  className?: string;
  label?: boolean;
  hotkey?: string | null;
}) {
  const text = active ? "Exit full screen" : "Full screen";
  return (
    <Button
      type="button"
      size="sm"
      variant={active ? "secondary" : "outline"}
      className={cn("h-8 gap-1.5", className)}
      aria-pressed={active}
      aria-label={text}
      title={hotkey ? `${text} (${active ? "Esc" : hotkey})` : text}
      onClick={onToggle}
    >
      {active ? (
        <Minimize2 className="size-3.5" />
      ) : (
        <Maximize2 className="size-3.5" />
      )}
      {label && <span className="hidden sm:inline">{text}</span>}
    </Button>
  );
}

/**
 * Floating controls shown inside a full-screen 3D viewer (the viewer box itself is the
 * full-screen element, so the page toolbar is hidden). Camera presets plus Exit.
 */
export function FullscreenViewerBar({
  active,
  onExit,
  views = [],
}: {
  active: boolean;
  onExit: () => void;
  views?: { label: string; onClick: () => void }[];
}) {
  if (!active) return null;
  return (
    <div
      role="toolbar"
      aria-label="Full screen model controls"
      className="absolute z-30 flex max-w-[calc(100%-24px)] flex-wrap items-center gap-1.5 rounded-lg border border-[var(--ks-rule)] bg-[var(--ks-paper)] p-1.5 text-[var(--ks-ink)] shadow-md"
      style={{
        top: "calc(env(safe-area-inset-top) + 12px)",
        left: "calc(env(safe-area-inset-left) + 12px)",
      }}
    >
      {views.map(v => (
        <Button
          key={v.label}
          type="button"
          size="sm"
          variant="outline"
          className="h-8"
          onClick={v.onClick}
        >
          {v.label}
        </Button>
      ))}
      <FullscreenButton active onToggle={onExit} />
    </div>
  );
}
```

## shadcn/ui primitives (`components/ui`)

### `client/src/components/ui/button.tsx`

```tsx
import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-[13.5px] font-medium transition-colors disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4 shrink-0 [&_svg]:shrink-0 outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground shadow-[0_1px_2px_rgba(16,24,40,0.08)] hover:bg-[var(--ks-accent-deep)]",
        destructive:
          "bg-destructive text-white hover:bg-destructive/90 focus-visible:ring-destructive/20 dark:focus-visible:ring-destructive/40",
        outline:
          "border border-input bg-[var(--ks-paper)] text-[var(--ks-ink)] shadow-[0_1px_2px_rgba(16,24,40,0.05)] hover:bg-[var(--ks-surface)] hover:border-[var(--ks-muted)] dark:border-input dark:hover:bg-[var(--ks-surface)]",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-secondary/80",
        ghost: "hover:bg-accent dark:hover:bg-accent/50",
        link: "text-[var(--ks-accent-ink)] underline-offset-4 hover:underline",
      },
      size: {
        default: "h-9 px-4 py-2 has-[>svg]:px-3",
        sm: "h-8 rounded-md gap-1.5 px-3 text-[13px] has-[>svg]:px-2.5",
        lg: "h-11 rounded-lg px-6 text-[14.5px] has-[>svg]:px-4",
        icon: "size-9",
        "icon-sm": "size-8",
        "icon-lg": "size-10",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
);

function Button({
  className,
  variant,
  size,
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
  }) {
  const Comp = asChild ? Slot : "button";

  return (
    <Comp
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { Button, buttonVariants };
```

### `client/src/components/ui/input.tsx`

```tsx
import { useDialogComposition } from "@/components/ui/dialog";
import { useComposition } from "@/hooks/useComposition";
import { cn } from "@/lib/utils";
import * as React from "react";

function Input({
  className,
  type,
  onKeyDown,
  onCompositionStart,
  onCompositionEnd,
  ...props
}: React.ComponentProps<"input">) {
  // Get dialog composition context if available (will be no-op if not inside Dialog)
  const dialogComposition = useDialogComposition();

  // Add composition event handlers to support input method editor (IME) for CJK languages.
  const {
    onCompositionStart: handleCompositionStart,
    onCompositionEnd: handleCompositionEnd,
    onKeyDown: handleKeyDown,
  } = useComposition<HTMLInputElement>({
    onKeyDown: e => {
      // Check if this is an Enter key that should be blocked
      const isComposing =
        (e.nativeEvent as any).isComposing ||
        dialogComposition.justEndedComposing();

      // If Enter key is pressed while composing or just after composition ended,
      // don't call the user's onKeyDown (this blocks the business logic)
      if (e.key === "Enter" && isComposing) {
        return;
      }

      // Otherwise, call the user's onKeyDown
      onKeyDown?.(e);
    },
    onCompositionStart: e => {
      dialogComposition.setComposing(true);
      onCompositionStart?.(e);
    },
    onCompositionEnd: e => {
      // Mark that composition just ended - this helps handle the Enter key that confirms input
      dialogComposition.markCompositionEnd();
      // Delay setting composing to false to handle Safari's event order
      // In Safari, compositionEnd fires before the ESC keydown event
      setTimeout(() => {
        dialogComposition.setComposing(false);
      }, 100);
      onCompositionEnd?.(e);
    },
  });

  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "file:text-foreground placeholder:text-muted-foreground selection:bg-primary selection:text-primary-foreground dark:bg-card border-input h-9 w-full min-w-0 rounded-md border bg-transparent px-3 py-1 text-base shadow-xs transition-[color,box-shadow] outline-none file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-sm file:font-medium disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 md:text-sm",
        "focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]",
        "aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive",
        className
      )}
      onCompositionStart={handleCompositionStart}
      onCompositionEnd={handleCompositionEnd}
      onKeyDown={handleKeyDown}
      {...props}
    />
  );
}

export { Input };
```

### `client/src/components/ui/textarea.tsx`

```tsx
import { useDialogComposition } from "@/components/ui/dialog";
import { useComposition } from "@/hooks/useComposition";
import { cn } from "@/lib/utils";
import * as React from "react";

function Textarea({
  className,
  onKeyDown,
  onCompositionStart,
  onCompositionEnd,
  ...props
}: React.ComponentProps<"textarea">) {
  // Get dialog composition context if available (will be no-op if not inside Dialog)
  const dialogComposition = useDialogComposition();

  // Add composition event handlers to support input method editor (IME) for CJK languages.
  const {
    onCompositionStart: handleCompositionStart,
    onCompositionEnd: handleCompositionEnd,
    onKeyDown: handleKeyDown,
  } = useComposition<HTMLTextAreaElement>({
    onKeyDown: e => {
      // Check if this is an Enter key that should be blocked
      const isComposing =
        (e.nativeEvent as any).isComposing ||
        dialogComposition.justEndedComposing();

      // If Enter key is pressed while composing or just after composition ended,
      // don't call the user's onKeyDown (this blocks the business logic)
      // Note: For textarea, Shift+Enter should still work for newlines
      if (e.key === "Enter" && !e.shiftKey && isComposing) {
        return;
      }

      // Otherwise, call the user's onKeyDown
      onKeyDown?.(e);
    },
    onCompositionStart: e => {
      dialogComposition.setComposing(true);
      onCompositionStart?.(e);
    },
    onCompositionEnd: e => {
      // Mark that composition just ended - this helps handle the Enter key that confirms input
      dialogComposition.markCompositionEnd();
      // Delay setting composing to false to handle Safari's event order
      // In Safari, compositionEnd fires before the ESC keydown event
      setTimeout(() => {
        dialogComposition.setComposing(false);
      }, 100);
      onCompositionEnd?.(e);
    },
  });

  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "border-input placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive dark:bg-card flex field-sizing-content min-h-16 w-full rounded-md border bg-transparent px-3 py-2 text-base shadow-xs transition-[color,box-shadow] outline-none focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50 md:text-sm",
        className
      )}
      onCompositionStart={handleCompositionStart}
      onCompositionEnd={handleCompositionEnd}
      onKeyDown={handleKeyDown}
      {...props}
    />
  );
}

export { Textarea };
```

### `client/src/components/ui/select.tsx`

```tsx
import * as React from "react";
import * as SelectPrimitive from "@radix-ui/react-select";
import { CheckIcon, ChevronDownIcon, ChevronUpIcon } from "lucide-react";

import { cn } from "@/lib/utils";

function Select({
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Root>) {
  return <SelectPrimitive.Root data-slot="select" {...props} />;
}

function SelectGroup({
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Group>) {
  return <SelectPrimitive.Group data-slot="select-group" {...props} />;
}

function SelectValue({
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Value>) {
  return <SelectPrimitive.Value data-slot="select-value" {...props} />;
}

function SelectTrigger({
  className,
  size = "default",
  children,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Trigger> & {
  size?: "sm" | "default";
}) {
  return (
    <SelectPrimitive.Trigger
      data-slot="select-trigger"
      data-size={size}
      className={cn(
        "border-input data-[placeholder]:text-muted-foreground [&_svg:not([class*='text-'])]:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive dark:bg-card dark:hover:bg-[var(--ks-surface)] flex w-fit items-center justify-between gap-2 rounded-md border bg-transparent px-3 py-2 text-sm whitespace-nowrap shadow-xs transition-[color,box-shadow] outline-none focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50 data-[size=default]:h-9 data-[size=sm]:h-8 *:data-[slot=select-value]:line-clamp-1 *:data-[slot=select-value]:flex *:data-[slot=select-value]:items-center *:data-[slot=select-value]:gap-2 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className
      )}
      {...props}
    >
      {children}
      <SelectPrimitive.Icon asChild>
        <ChevronDownIcon className="size-4 opacity-50" />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  );
}

function SelectContent({
  className,
  children,
  position = "popper",
  align = "center",
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Content>) {
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Content
        data-slot="select-content"
        className={cn(
          "bg-popover text-popover-foreground data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 relative z-50 max-h-(--radix-select-content-available-height) min-w-[8rem] origin-(--radix-select-content-transform-origin) overflow-x-hidden overflow-y-auto rounded-md border shadow-md",
          position === "popper" &&
            "data-[side=bottom]:translate-y-1 data-[side=left]:-translate-x-1 data-[side=right]:translate-x-1 data-[side=top]:-translate-y-1",
          className
        )}
        position={position}
        align={align}
        {...props}
      >
        <SelectScrollUpButton />
        <SelectPrimitive.Viewport
          className={cn(
            "p-1",
            position === "popper" &&
              "h-[var(--radix-select-trigger-height)] w-full min-w-[var(--radix-select-trigger-width)] scroll-my-1"
          )}
        >
          {children}
        </SelectPrimitive.Viewport>
        <SelectScrollDownButton />
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  );
}

function SelectLabel({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Label>) {
  return (
    <SelectPrimitive.Label
      data-slot="select-label"
      className={cn("text-muted-foreground px-2 py-1.5 text-xs", className)}
      {...props}
    />
  );
}

function SelectItem({
  className,
  children,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Item>) {
  return (
    <SelectPrimitive.Item
      data-slot="select-item"
      className={cn(
        "focus:bg-accent focus:text-accent-foreground [&_svg:not([class*='text-'])]:text-muted-foreground relative flex w-full cursor-default items-center gap-2 rounded-sm py-1.5 pr-8 pl-2 text-sm outline-hidden select-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 *:[span]:last:flex *:[span]:last:items-center *:[span]:last:gap-2",
        className
      )}
      {...props}
    >
      <span className="absolute right-2 flex size-3.5 items-center justify-center">
        <SelectPrimitive.ItemIndicator>
          <CheckIcon className="size-4" />
        </SelectPrimitive.ItemIndicator>
      </span>
      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
    </SelectPrimitive.Item>
  );
}

function SelectSeparator({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Separator>) {
  return (
    <SelectPrimitive.Separator
      data-slot="select-separator"
      className={cn("bg-border pointer-events-none -mx-1 my-1 h-px", className)}
      {...props}
    />
  );
}

function SelectScrollUpButton({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.ScrollUpButton>) {
  return (
    <SelectPrimitive.ScrollUpButton
      data-slot="select-scroll-up-button"
      className={cn(
        "flex cursor-default items-center justify-center py-1",
        className
      )}
      {...props}
    >
      <ChevronUpIcon className="size-4" />
    </SelectPrimitive.ScrollUpButton>
  );
}

function SelectScrollDownButton({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.ScrollDownButton>) {
  return (
    <SelectPrimitive.ScrollDownButton
      data-slot="select-scroll-down-button"
      className={cn(
        "flex cursor-default items-center justify-center py-1",
        className
      )}
      {...props}
    >
      <ChevronDownIcon className="size-4" />
    </SelectPrimitive.ScrollDownButton>
  );
}

export {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectScrollDownButton,
  SelectScrollUpButton,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
};
```

### `client/src/components/ui/sheet.tsx`

```tsx
"use client";

import * as React from "react";
import * as SheetPrimitive from "@radix-ui/react-dialog";
import { XIcon } from "lucide-react";

import { cn } from "@/lib/utils";

function Sheet({ ...props }: React.ComponentProps<typeof SheetPrimitive.Root>) {
  return <SheetPrimitive.Root data-slot="sheet" {...props} />;
}

function SheetTrigger({
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Trigger>) {
  return <SheetPrimitive.Trigger data-slot="sheet-trigger" {...props} />;
}

function SheetClose({
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Close>) {
  return <SheetPrimitive.Close data-slot="sheet-close" {...props} />;
}

function SheetPortal({
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Portal>) {
  return <SheetPrimitive.Portal data-slot="sheet-portal" {...props} />;
}

function SheetOverlay({
  className,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Overlay>) {
  return (
    <SheetPrimitive.Overlay
      data-slot="sheet-overlay"
      className={cn(
        "data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-50 bg-black/50",
        className
      )}
      {...props}
    />
  );
}

function SheetContent({
  className,
  children,
  side = "right",
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Content> & {
  side?: "top" | "right" | "bottom" | "left";
}) {
  return (
    <SheetPortal>
      <SheetOverlay />
      <SheetPrimitive.Content
        data-slot="sheet-content"
        className={cn(
          "bg-card text-card-foreground data-[state=open]:animate-in data-[state=closed]:animate-out fixed z-50 flex flex-col gap-4 shadow-lg transition ease-in-out data-[state=closed]:duration-300 data-[state=open]:duration-500",
          side === "right" &&
            "data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right inset-y-0 right-0 h-full w-3/4 border-l sm:max-w-sm",
          side === "left" &&
            "data-[state=closed]:slide-out-to-left data-[state=open]:slide-in-from-left inset-y-0 left-0 h-full w-3/4 border-r sm:max-w-sm",
          side === "top" &&
            "data-[state=closed]:slide-out-to-top data-[state=open]:slide-in-from-top inset-x-0 top-0 h-auto border-b",
          side === "bottom" &&
            "data-[state=closed]:slide-out-to-bottom data-[state=open]:slide-in-from-bottom inset-x-0 bottom-0 h-auto border-t",
          className
        )}
        {...props}
      >
        {children}
        <SheetPrimitive.Close className="ring-offset-background focus:ring-ring data-[state=open]:bg-secondary absolute top-4 right-4 rounded-xs opacity-70 transition-opacity hover:opacity-100 focus:ring-2 focus:ring-offset-2 focus:outline-hidden disabled:pointer-events-none">
          <XIcon className="size-4" />
          <span className="sr-only">Close</span>
        </SheetPrimitive.Close>
      </SheetPrimitive.Content>
    </SheetPortal>
  );
}

function SheetHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-header"
      className={cn("flex flex-col gap-1.5 p-4", className)}
      {...props}
    />
  );
}

function SheetFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-footer"
      className={cn("mt-auto flex flex-col gap-2 p-4", className)}
      {...props}
    />
  );
}

function SheetTitle({
  className,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Title>) {
  return (
    <SheetPrimitive.Title
      data-slot="sheet-title"
      className={cn(
        "text-foreground font-semibold leading-snug tracking-[-0.01em]",
        className
      )}
      {...props}
    />
  );
}

function SheetDescription({
  className,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Description>) {
  return (
    <SheetPrimitive.Description
      data-slot="sheet-description"
      className={cn("text-muted-foreground text-sm", className)}
      {...props}
    />
  );
}

export {
  Sheet,
  SheetTrigger,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetFooter,
  SheetTitle,
  SheetDescription,
};
```

### `client/src/components/ui/dialog.tsx`

```tsx
import { cn } from "@/lib/utils";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { XIcon } from "lucide-react";
import * as React from "react";

// Context to track composition state across dialog children
const DialogCompositionContext = React.createContext<{
  isComposing: () => boolean;
  setComposing: (composing: boolean) => void;
  justEndedComposing: () => boolean;
  markCompositionEnd: () => void;
}>({
  isComposing: () => false,
  setComposing: () => {},
  justEndedComposing: () => false,
  markCompositionEnd: () => {},
});

export const useDialogComposition = () =>
  React.useContext(DialogCompositionContext);

function Dialog({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Root>) {
  const composingRef = React.useRef(false);
  const justEndedRef = React.useRef(false);
  const endTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const contextValue = React.useMemo(
    () => ({
      isComposing: () => composingRef.current,
      setComposing: (composing: boolean) => {
        composingRef.current = composing;
      },
      justEndedComposing: () => justEndedRef.current,
      markCompositionEnd: () => {
        justEndedRef.current = true;
        if (endTimerRef.current) {
          clearTimeout(endTimerRef.current);
        }
        endTimerRef.current = setTimeout(() => {
          justEndedRef.current = false;
        }, 150);
      },
    }),
    []
  );

  return (
    <DialogCompositionContext.Provider value={contextValue}>
      <DialogPrimitive.Root data-slot="dialog" {...props} />
    </DialogCompositionContext.Provider>
  );
}

function DialogTrigger({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />;
}

function DialogPortal({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />;
}

function DialogClose({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />;
}

function DialogOverlay({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
  return (
    <DialogPrimitive.Overlay
      data-slot="dialog-overlay"
      className={cn(
        "data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-50 bg-black/50",
        className
      )}
      {...props}
    />
  );
}

DialogOverlay.displayName = "DialogOverlay";

function DialogContent({
  className,
  children,
  showCloseButton = true,
  onEscapeKeyDown,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  showCloseButton?: boolean;
}) {
  const { isComposing } = useDialogComposition();

  const handleEscapeKeyDown = React.useCallback(
    (e: KeyboardEvent) => {
      // Check both the native isComposing property and our context state
      // This handles Safari's timing issues with composition events
      const isCurrentlyComposing = (e as any).isComposing || isComposing();

      // If IME is composing, prevent dialog from closing
      if (isCurrentlyComposing) {
        e.preventDefault();
        return;
      }

      // Call user's onEscapeKeyDown if provided
      onEscapeKeyDown?.(e);
    },
    [isComposing, onEscapeKeyDown]
  );

  return (
    <DialogPortal data-slot="dialog-portal">
      <DialogOverlay />
      <DialogPrimitive.Content
        data-slot="dialog-content"
        className={cn(
          "bg-popover text-popover-foreground rounded-xl shadow-[0_24px_48px_rgba(16,24,40,0.18)] data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 fixed top-[50%] left-[50%] z-50 grid w-full max-w-[calc(100%-2rem)] translate-x-[-50%] translate-y-[-50%] gap-4 rounded-lg border p-6 shadow-lg duration-200 sm:max-w-lg",
          className
        )}
        onEscapeKeyDown={handleEscapeKeyDown}
        {...props}
      >
        {children}
        {showCloseButton && (
          <DialogPrimitive.Close
            data-slot="dialog-close"
            className="ring-offset-background focus:ring-ring data-[state=open]:bg-accent data-[state=open]:text-muted-foreground absolute top-4 right-4 rounded-xs opacity-70 transition-opacity hover:opacity-100 focus:ring-2 focus:ring-offset-2 focus:outline-hidden disabled:pointer-events-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"
          >
            <XIcon />
            <span className="sr-only">Close</span>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </DialogPortal>
  );
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex flex-col gap-2 text-center sm:text-left", className)}
      {...props}
    />
  );
}

function DialogFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "flex flex-col-reverse gap-2 sm:flex-row sm:justify-end",
        className
      )}
      {...props}
    />
  );
}

function DialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn(
        "text-[17px] font-semibold leading-snug tracking-[-0.01em] text-[var(--ks-ink)]",
        className
      )}
      {...props}
    />
  );
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn("text-muted-foreground text-sm", className)}
      {...props}
    />
  );
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
};
```

### `client/src/components/ui/alert-dialog.tsx`

```tsx
import * as React from "react";
import * as AlertDialogPrimitive from "@radix-ui/react-alert-dialog";

import { cn } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";

function AlertDialog({
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Root>) {
  return <AlertDialogPrimitive.Root data-slot="alert-dialog" {...props} />;
}

function AlertDialogTrigger({
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Trigger>) {
  return (
    <AlertDialogPrimitive.Trigger data-slot="alert-dialog-trigger" {...props} />
  );
}

function AlertDialogPortal({
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Portal>) {
  return (
    <AlertDialogPrimitive.Portal data-slot="alert-dialog-portal" {...props} />
  );
}

function AlertDialogOverlay({
  className,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Overlay>) {
  return (
    <AlertDialogPrimitive.Overlay
      data-slot="alert-dialog-overlay"
      className={cn(
        "data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-50 bg-black/50",
        className
      )}
      {...props}
    />
  );
}

function AlertDialogContent({
  className,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Content>) {
  return (
    <AlertDialogPortal>
      <AlertDialogOverlay />
      <AlertDialogPrimitive.Content
        data-slot="alert-dialog-content"
        className={cn(
          "bg-popover text-popover-foreground rounded-xl shadow-[0_24px_48px_rgba(16,24,40,0.18)] data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 fixed top-[50%] left-[50%] z-50 grid w-full max-w-[calc(100%-2rem)] translate-x-[-50%] translate-y-[-50%] gap-4 rounded-lg border p-6 shadow-lg duration-200 sm:max-w-lg",
          className
        )}
        {...props}
      />
    </AlertDialogPortal>
  );
}

function AlertDialogHeader({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-dialog-header"
      className={cn("flex flex-col gap-2 text-center sm:text-left", className)}
      {...props}
    />
  );
}

function AlertDialogFooter({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-dialog-footer"
      className={cn(
        "flex flex-col-reverse gap-2 sm:flex-row sm:justify-end",
        className
      )}
      {...props}
    />
  );
}

function AlertDialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Title>) {
  return (
    <AlertDialogPrimitive.Title
      data-slot="alert-dialog-title"
      className={cn(
        "text-[17px] font-semibold leading-snug tracking-[-0.01em] text-[var(--ks-ink)]",
        className
      )}
      {...props}
    />
  );
}

function AlertDialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Description>) {
  return (
    <AlertDialogPrimitive.Description
      data-slot="alert-dialog-description"
      className={cn("text-muted-foreground text-sm", className)}
      {...props}
    />
  );
}

function AlertDialogAction({
  className,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Action>) {
  return (
    <AlertDialogPrimitive.Action
      className={cn(buttonVariants(), className)}
      {...props}
    />
  );
}

function AlertDialogCancel({
  className,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Cancel>) {
  return (
    <AlertDialogPrimitive.Cancel
      className={cn(buttonVariants({ variant: "outline" }), className)}
      {...props}
    />
  );
}

export {
  AlertDialog,
  AlertDialogPortal,
  AlertDialogOverlay,
  AlertDialogTrigger,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogAction,
  AlertDialogCancel,
};
```

### `client/src/components/ui/dropdown-menu.tsx`

```tsx
import * as React from "react";
import * as DropdownMenuPrimitive from "@radix-ui/react-dropdown-menu";
import { CheckIcon, ChevronRightIcon, CircleIcon } from "lucide-react";

import { cn } from "@/lib/utils";

function DropdownMenu({
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Root>) {
  return <DropdownMenuPrimitive.Root data-slot="dropdown-menu" {...props} />;
}

function DropdownMenuPortal({
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Portal>) {
  return (
    <DropdownMenuPrimitive.Portal data-slot="dropdown-menu-portal" {...props} />
  );
}

function DropdownMenuTrigger({
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Trigger>) {
  return (
    <DropdownMenuPrimitive.Trigger
      data-slot="dropdown-menu-trigger"
      {...props}
    />
  );
}

function DropdownMenuContent({
  className,
  sideOffset = 4,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Content>) {
  return (
    <DropdownMenuPrimitive.Portal>
      <DropdownMenuPrimitive.Content
        data-slot="dropdown-menu-content"
        sideOffset={sideOffset}
        className={cn(
          "bg-popover text-popover-foreground data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 z-50 max-h-(--radix-dropdown-menu-content-available-height) min-w-[8rem] origin-(--radix-dropdown-menu-content-transform-origin) overflow-x-hidden overflow-y-auto rounded-md border p-1 shadow-md",
          className
        )}
        {...props}
      />
    </DropdownMenuPrimitive.Portal>
  );
}

function DropdownMenuGroup({
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Group>) {
  return (
    <DropdownMenuPrimitive.Group data-slot="dropdown-menu-group" {...props} />
  );
}

function DropdownMenuItem({
  className,
  inset,
  variant = "default",
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Item> & {
  inset?: boolean;
  variant?: "default" | "destructive";
}) {
  return (
    <DropdownMenuPrimitive.Item
      data-slot="dropdown-menu-item"
      data-inset={inset}
      data-variant={variant}
      className={cn(
        "focus:bg-accent focus:text-accent-foreground data-[variant=destructive]:text-[var(--ks-red-strong)] data-[variant=destructive]:focus:bg-destructive/10 dark:data-[variant=destructive]:focus:bg-destructive/20 data-[variant=destructive]:focus:text-[var(--ks-red-strong)] data-[variant=destructive]:*:[svg]:!text-[var(--ks-red-strong)] [&_svg:not([class*='text-'])]:text-muted-foreground relative flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-hidden select-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50 data-[inset]:pl-8 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className
      )}
      {...props}
    />
  );
}

function DropdownMenuCheckboxItem({
  className,
  children,
  checked,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.CheckboxItem>) {
  return (
    <DropdownMenuPrimitive.CheckboxItem
      data-slot="dropdown-menu-checkbox-item"
      className={cn(
        "focus:bg-accent focus:text-accent-foreground relative flex cursor-default items-center gap-2 rounded-sm py-1.5 pr-2 pl-8 text-sm outline-hidden select-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className
      )}
      checked={checked}
      {...props}
    >
      <span className="pointer-events-none absolute left-2 flex size-3.5 items-center justify-center">
        <DropdownMenuPrimitive.ItemIndicator>
          <CheckIcon className="size-4" />
        </DropdownMenuPrimitive.ItemIndicator>
      </span>
      {children}
    </DropdownMenuPrimitive.CheckboxItem>
  );
}

function DropdownMenuRadioGroup({
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.RadioGroup>) {
  return (
    <DropdownMenuPrimitive.RadioGroup
      data-slot="dropdown-menu-radio-group"
      {...props}
    />
  );
}

function DropdownMenuRadioItem({
  className,
  children,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.RadioItem>) {
  return (
    <DropdownMenuPrimitive.RadioItem
      data-slot="dropdown-menu-radio-item"
      className={cn(
        "focus:bg-accent focus:text-accent-foreground relative flex cursor-default items-center gap-2 rounded-sm py-1.5 pr-2 pl-8 text-sm outline-hidden select-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className
      )}
      {...props}
    >
      <span className="pointer-events-none absolute left-2 flex size-3.5 items-center justify-center">
        <DropdownMenuPrimitive.ItemIndicator>
          <CircleIcon className="size-2 fill-current" />
        </DropdownMenuPrimitive.ItemIndicator>
      </span>
      {children}
    </DropdownMenuPrimitive.RadioItem>
  );
}

function DropdownMenuLabel({
  className,
  inset,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Label> & {
  inset?: boolean;
}) {
  return (
    <DropdownMenuPrimitive.Label
      data-slot="dropdown-menu-label"
      data-inset={inset}
      className={cn(
        "px-2 py-1.5 text-sm font-medium data-[inset]:pl-8",
        className
      )}
      {...props}
    />
  );
}

function DropdownMenuSeparator({
  className,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Separator>) {
  return (
    <DropdownMenuPrimitive.Separator
      data-slot="dropdown-menu-separator"
      className={cn("bg-border -mx-1 my-1 h-px", className)}
      {...props}
    />
  );
}

function DropdownMenuShortcut({
  className,
  ...props
}: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="dropdown-menu-shortcut"
      className={cn(
        "text-muted-foreground ml-auto text-xs tracking-widest",
        className
      )}
      {...props}
    />
  );
}

function DropdownMenuSub({
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Sub>) {
  return <DropdownMenuPrimitive.Sub data-slot="dropdown-menu-sub" {...props} />;
}

function DropdownMenuSubTrigger({
  className,
  inset,
  children,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.SubTrigger> & {
  inset?: boolean;
}) {
  return (
    <DropdownMenuPrimitive.SubTrigger
      data-slot="dropdown-menu-sub-trigger"
      data-inset={inset}
      className={cn(
        "focus:bg-accent focus:text-accent-foreground data-[state=open]:bg-accent data-[state=open]:text-accent-foreground [&_svg:not([class*='text-'])]:text-muted-foreground flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-hidden select-none data-[inset]:pl-8 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className
      )}
      {...props}
    >
      {children}
      <ChevronRightIcon className="ml-auto size-4" />
    </DropdownMenuPrimitive.SubTrigger>
  );
}

function DropdownMenuSubContent({
  className,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.SubContent>) {
  return (
    <DropdownMenuPrimitive.SubContent
      data-slot="dropdown-menu-sub-content"
      className={cn(
        "bg-popover text-popover-foreground data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 z-50 min-w-[8rem] origin-(--radix-dropdown-menu-content-transform-origin) overflow-hidden rounded-md border p-1 shadow-lg",
        className
      )}
      {...props}
    />
  );
}

export {
  DropdownMenu,
  DropdownMenuPortal,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuItem,
  DropdownMenuCheckboxItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
};
```

### `client/src/components/ui/popover.tsx`

```tsx
import * as React from "react";
import * as PopoverPrimitive from "@radix-ui/react-popover";

import { cn } from "@/lib/utils";

function Popover({
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Root>) {
  return <PopoverPrimitive.Root data-slot="popover" {...props} />;
}

function PopoverTrigger({
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Trigger>) {
  return <PopoverPrimitive.Trigger data-slot="popover-trigger" {...props} />;
}

function PopoverContent({
  className,
  align = "center",
  sideOffset = 4,
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Content>) {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content
        data-slot="popover-content"
        align={align}
        sideOffset={sideOffset}
        className={cn(
          "bg-popover text-popover-foreground data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 z-50 w-72 origin-(--radix-popover-content-transform-origin) rounded-md border p-4 shadow-md outline-hidden",
          className
        )}
        {...props}
      />
    </PopoverPrimitive.Portal>
  );
}

function PopoverAnchor({
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Anchor>) {
  return <PopoverPrimitive.Anchor data-slot="popover-anchor" {...props} />;
}

export { Popover, PopoverTrigger, PopoverContent, PopoverAnchor };
```

### `client/src/components/ui/tooltip.tsx`

```tsx
import * as React from "react";
import * as TooltipPrimitive from "@radix-ui/react-tooltip";

import { cn } from "@/lib/utils";

function TooltipProvider({
  delayDuration = 0,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Provider>) {
  return (
    <TooltipPrimitive.Provider
      data-slot="tooltip-provider"
      delayDuration={delayDuration}
      {...props}
    />
  );
}

function Tooltip({
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Root>) {
  return (
    <TooltipProvider>
      <TooltipPrimitive.Root data-slot="tooltip" {...props} />
    </TooltipProvider>
  );
}

function TooltipTrigger({
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Trigger>) {
  return <TooltipPrimitive.Trigger data-slot="tooltip-trigger" {...props} />;
}

function TooltipContent({
  className,
  sideOffset = 0,
  children,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Content>) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content
        data-slot="tooltip-content"
        sideOffset={sideOffset}
        className={cn(
          "bg-[var(--ks-solid)] text-[var(--ks-solid-ink)] animate-in fade-in-0 zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 z-50 w-fit origin-(--radix-tooltip-content-transform-origin) rounded-md px-3 py-1.5 text-xs text-balance",
          className
        )}
        {...props}
      >
        {children}
        <TooltipPrimitive.Arrow className="bg-[var(--ks-solid)] fill-[var(--ks-solid)] z-50 size-2.5 translate-y-[calc(-50%_-_2px)] rotate-45 rounded-[2px]" />
      </TooltipPrimitive.Content>
    </TooltipPrimitive.Portal>
  );
}

export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider };
```

### `client/src/components/ui/tabs.tsx`

```tsx
import * as React from "react";
import * as TabsPrimitive from "@radix-ui/react-tabs";

import { cn } from "@/lib/utils";

function Tabs({
  className,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Root>) {
  return (
    <TabsPrimitive.Root
      data-slot="tabs"
      className={cn("flex flex-col gap-2", className)}
      {...props}
    />
  );
}

function TabsList({
  className,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.List>) {
  return (
    <TabsPrimitive.List
      data-slot="tabs-list"
      className={cn(
        "bg-muted text-muted-foreground inline-flex h-9 w-fit items-center justify-center rounded-lg p-[3px]",
        className
      )}
      {...props}
    />
  );
}

function TabsTrigger({
  className,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Trigger>) {
  return (
    <TabsPrimitive.Trigger
      data-slot="tabs-trigger"
      className={cn(
        "data-[state=active]:bg-background dark:data-[state=active]:text-foreground focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:outline-ring dark:data-[state=active]:border-input dark:data-[state=active]:bg-card text-foreground dark:text-muted-foreground inline-flex h-[calc(100%-1px)] flex-1 items-center justify-center gap-1.5 rounded-md border border-transparent px-2 py-1 text-sm font-medium whitespace-nowrap transition-[color,box-shadow] focus-visible:ring-[3px] focus-visible:outline-1 disabled:pointer-events-none disabled:opacity-50 data-[state=active]:shadow-sm [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className
      )}
      {...props}
    />
  );
}

function TabsContent({
  className,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Content>) {
  return (
    <TabsPrimitive.Content
      data-slot="tabs-content"
      className={cn("flex-1 outline-none", className)}
      {...props}
    />
  );
}

export { Tabs, TabsList, TabsTrigger, TabsContent };
```

### `client/src/components/ui/checkbox.tsx`

```tsx
import * as React from "react";
import * as CheckboxPrimitive from "@radix-ui/react-checkbox";
import { CheckIcon } from "lucide-react";

import { cn } from "@/lib/utils";

function Checkbox({
  className,
  ...props
}: React.ComponentProps<typeof CheckboxPrimitive.Root>) {
  return (
    <CheckboxPrimitive.Root
      data-slot="checkbox"
      className={cn(
        "peer border-input dark:bg-card data-[state=checked]:bg-primary data-[state=checked]:text-primary-foreground dark:data-[state=checked]:bg-primary data-[state=checked]:border-primary focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive size-4 shrink-0 rounded-[4px] border shadow-xs transition-shadow outline-none focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50",
        className
      )}
      {...props}
    >
      <CheckboxPrimitive.Indicator
        data-slot="checkbox-indicator"
        className="flex items-center justify-center text-current transition-none"
      >
        <CheckIcon className="size-3.5" />
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}

export { Checkbox };
```

### `client/src/components/ui/switch.tsx`

```tsx
import * as React from "react";
import * as SwitchPrimitive from "@radix-ui/react-switch";

import { cn } from "@/lib/utils";

function Switch({
  className,
  ...props
}: React.ComponentProps<typeof SwitchPrimitive.Root>) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      className={cn(
        "peer data-[state=checked]:bg-primary data-[state=unchecked]:bg-input focus-visible:border-ring focus-visible:ring-ring/50 dark:data-[state=unchecked]:bg-input/80 inline-flex h-[1.15rem] w-8 shrink-0 items-center rounded-full border border-transparent shadow-xs transition-all outline-none focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50",
        className
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className={cn(
          "bg-background dark:data-[state=unchecked]:bg-foreground dark:data-[state=checked]:bg-primary-foreground pointer-events-none block size-4 rounded-full ring-0 transition-transform data-[state=checked]:translate-x-[calc(100%-2px)] data-[state=unchecked]:translate-x-0"
        )}
      />
    </SwitchPrimitive.Root>
  );
}

export { Switch };
```

### `client/src/components/ui/badge.tsx`

```tsx
import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center justify-center rounded-md border px-2 py-0.5 text-xs font-medium w-fit whitespace-nowrap shrink-0 [&>svg]:size-3 gap-1 [&>svg]:pointer-events-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive transition-[color,box-shadow] overflow-hidden",
  {
    variants: {
      variant: {
        default:
          "border-transparent bg-primary text-primary-foreground [a&]:hover:bg-primary/90",
        secondary:
          "border-transparent bg-secondary text-secondary-foreground [a&]:hover:bg-secondary/90",
        destructive:
          "border-transparent bg-destructive text-white [a&]:hover:bg-destructive/90 focus-visible:ring-destructive/20 dark:focus-visible:ring-destructive/40",
        outline:
          "text-foreground [a&]:hover:bg-accent [a&]:hover:text-accent-foreground",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
);

function Badge({
  className,
  variant,
  asChild = false,
  ...props
}: React.ComponentProps<"span"> &
  VariantProps<typeof badgeVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : "span";

  return (
    <Comp
      data-slot="badge"
      className={cn(badgeVariants({ variant }), className)}
      {...props}
    />
  );
}

export { Badge, badgeVariants };
```

### `client/src/components/ui/label.tsx`

```tsx
import * as React from "react";
import * as LabelPrimitive from "@radix-ui/react-label";

import { cn } from "@/lib/utils";

function Label({
  className,
  ...props
}: React.ComponentProps<typeof LabelPrimitive.Root>) {
  return (
    <LabelPrimitive.Root
      data-slot="label"
      className={cn(
        "flex items-center gap-2 text-sm leading-none font-medium select-none group-data-[disabled=true]:pointer-events-none group-data-[disabled=true]:opacity-50 peer-disabled:cursor-not-allowed peer-disabled:opacity-50",
        className
      )}
      {...props}
    />
  );
}

export { Label };
```

### `client/src/components/ui/separator.tsx`

```tsx
import * as React from "react";
import * as SeparatorPrimitive from "@radix-ui/react-separator";

import { cn } from "@/lib/utils";

function Separator({
  className,
  orientation = "horizontal",
  decorative = true,
  ...props
}: React.ComponentProps<typeof SeparatorPrimitive.Root>) {
  return (
    <SeparatorPrimitive.Root
      data-slot="separator"
      decorative={decorative}
      orientation={orientation}
      className={cn(
        "bg-border shrink-0 data-[orientation=horizontal]:h-px data-[orientation=horizontal]:w-full data-[orientation=vertical]:h-full data-[orientation=vertical]:w-px",
        className
      )}
      {...props}
    />
  );
}

export { Separator };
```

### `client/src/lib/utils.ts`

```ts
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
```
