import { useId } from "react";
import { PHOTO_TEXT_LIMITS } from "@shared/photoDetails";
import { Field } from "@/components/ks/Layout";
import { Input } from "@/components/ui/input";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export type PhotoWords = { location: string; ref: string; note: string };
export const NO_WORDS: PhotoWords = { location: "", ref: "", note: "" };

export function LocationInput({
  value,
  onChange,
  suggestions = [],
  placeholder,
  disabled,
  ...aria
}: {
  value: string;
  onChange: (v: string) => void;
  /** Locations already used on the job, so the same place is spelled the same way. */
  suggestions?: string[];
  placeholder?: string;
  disabled?: boolean;
  id?: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
}) {
  const t = useT();
  const list = useId();
  return (
    <>
      <Input
        {...aria}
        value={value}
        disabled={disabled}
        maxLength={PHOTO_TEXT_LIMITS.location}
        list={suggestions.length ? list : undefined}
        placeholder={placeholder || t("Level 2, grid C/4")}
        onChange={e => onChange(e.target.value)}
        className="bg-[var(--ks-paper)]"
      />
      {suggestions.length > 0 && (
        <datalist id={list}>
          {suggestions.map(s => (
            <option key={s} value={s} />
          ))}
        </datalist>
      )}
    </>
  );
}

/** Where a photo was taken, the piece or sheet it is of, and what it shows. */
export function PhotoFields({
  value,
  onChange,
  suggestions,
  locationPlaceholder,
  disabled,
  className,
}: {
  value: PhotoWords;
  onChange: (patch: Partial<PhotoWords>) => void;
  suggestions?: string[];
  locationPlaceholder?: string;
  disabled?: boolean;
  className?: string;
}) {
  const t = useT();
  return (
    <div className={cn("grid gap-3 sm:grid-cols-2", className)}>
      <Field label={t("Location")}>
        <LocationInput
          value={value.location}
          suggestions={suggestions}
          placeholder={locationPlaceholder}
          disabled={disabled}
          onChange={location => onChange({ location })}
        />
      </Field>
      <Field label={t("Piece mark or sheet")}>
        <Input
          value={value.ref}
          disabled={disabled}
          maxLength={PHOTO_TEXT_LIMITS.ref}
          placeholder={t("B214 or E-201")}
          onChange={e => onChange({ ref: e.target.value })}
          className="bg-[var(--ks-paper)]"
        />
      </Field>
      <Field label={t("What it shows")} className="sm:col-span-2">
        <Input
          value={value.note}
          disabled={disabled}
          maxLength={PHOTO_TEXT_LIMITS.note}
          placeholder={t("Bolted moment connection, before torque")}
          onChange={e => onChange({ note: e.target.value })}
          className="bg-[var(--ks-paper)]"
        />
      </Field>
    </div>
  );
}
