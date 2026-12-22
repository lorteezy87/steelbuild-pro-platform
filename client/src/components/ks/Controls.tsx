import { t } from "@/lib/i18n";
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
import { X } from "lucide-react";
import { Children, useEffect, useRef, useState, type ReactNode } from "react";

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
  docked,
  label,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  eyebrow?: ReactNode;
  title: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  width?: number;
  footer?: ReactNode;
  /** Fixed beside the page instead of sliding over it: see DockedRecord. */
  docked?: boolean;
  label?: string;
}) {
  if (docked)
    return (
      <DockedRecord
        open={open}
        onOpenChange={onOpenChange}
        eyebrow={eyebrow}
        title={title}
        actions={actions}
        footer={footer}
        label={label}
      >
        {children}
      </DockedRecord>
    );
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="ks-touch flex w-full flex-col gap-0 border-l border-[var(--ks-rule)] bg-[var(--ks-paper)] p-0 shadow-[-12px_0_32px_rgba(16,24,40,0.10)] sm:max-w-none"
        style={{ maxWidth: `min(${width}px, 100vw)` }}
      >
        <SheetHeader className="gap-1 border-b border-[var(--ks-rule)] px-5 pb-3.5 pt-4 pr-12 text-left">
          {eyebrow && <div className="label-caps">{eyebrow}</div>}
          <SheetTitle className="text-[21px] leading-tight">{title}</SheetTitle>
          <SheetDescription className="sr-only">
            {t("Record details")}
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

/**
 * The same record panel, fixed beside the work instead of sliding over it.
 * Sits in a flex row and takes the row's height. Forms inside stack in one column to fit the narrow width.
 */
export function DockedRecord({
  open,
  onOpenChange,
  eyebrow,
  title,
  actions,
  children,
  width = 400,
  footer,
  label = "Record details",
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  eyebrow?: ReactNode;
  title: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  width?: number;
  footer?: ReactNode;
  label?: string;
}) {
  if (!open) return null;
  return (
    <aside
      aria-label={label}
      className="flex h-full shrink-0 flex-col border border-l-0 border-[var(--ks-rule)] bg-[var(--ks-paper)]"
      style={{ width }}
    >
      <header className="relative border-b border-[var(--ks-rule)] bg-[var(--ks-surface)] px-4 pb-3 pt-3 pr-12">
        {eyebrow && <div className="label-caps">{eyebrow}</div>}
        <h3 className="text-[16px] font-semibold leading-tight text-[var(--ks-ink)]">
          {title}
        </h3>
        {actions && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {actions}
          </div>
        )}
        <Button
          variant="ghost"
          size="icon-sm"
          className="absolute right-2 top-2 [@media(pointer:coarse)]:size-11"
          aria-label={`${t("Close")} ${t(label).toLowerCase()}`}
          onClick={() => onOpenChange(false)}
        >
          <X className="size-4" />
        </Button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3 [&_[class*='sm:col-span-']]:!col-span-1 [&_[class*='sm:grid-cols-']]:!grid-cols-1">
        {children}
      </div>
      {footer && (
        <div className="border-t border-[var(--ks-rule)] px-4 py-3">
          {footer}
        </div>
      )}
    </aside>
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
  "aria-label": ariaLabel,
  "aria-labelledby": labelledBy,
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
  "aria-label"?: string;
  /** Set by Field, so the visible label names the box. */
  "aria-labelledby"?: string;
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
        aria-label={ariaLabel}
        aria-labelledby={labelledBy}
        className={cn("w-full bg-[var(--ks-paper)]", className)}
      >
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {allowNone && <SelectItem value={NONE}>{t(noneLabel)}</SelectItem>}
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
  ...aria
}: {
  value: string | null | undefined;
  onChange: (v: string | null) => void;
  className?: string;
  disabled?: boolean;
  "aria-label"?: string;
  "aria-labelledby"?: string;
}) {
  return (
    <Input
      type="date"
      {...aria}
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
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
}: {
  value: number | null | undefined;
  onChange: (v: number | null) => void;
  className?: string;
  step?: number | string;
  min?: number;
  placeholder?: string;
  disabled?: boolean;
  "aria-label"?: string;
  /** Set by Field, which ties its visible label to the box. */
  "aria-labelledby"?: string;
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
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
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
        <Button
          variant={variant}
          size={size}
          disabled={disabled}
          // An icon alone says nothing to a screen reader: the question it asks is its name.
          aria-label={
            Children.toArray(children).some(
              child => typeof child === "string" && child.trim()
            )
              ? undefined
              : title.replace(/\?$/, "")
          }
        >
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
