import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { parseDay } from "@/lib/format";
import { Plus } from "lucide-react";
import { useState, type ReactNode } from "react";

const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const dow = (day: string) => DOW[parseDay(day).getUTCDay()];
/** "12/01" */
export const monthDay = (day: string) =>
  `${day.slice(5, 7)}/${day.slice(8, 10)}`;

/** One CSV cell, safe for spreadsheets: quoted, and a leading = + - @ cannot run as a formula. */
function csvCell(value: string | number | null | undefined) {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return String(value);
  const text = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}
export function downloadCsv(
  name: string,
  rows: (string | number | null | undefined)[][]
) {
  const text = "﻿" + rows.map(r => r.map(csvCell).join(",")).join("\r\n");
  const url = URL.createObjectURL(
    new Blob([text], { type: "text/csv;charset=utf-8" })
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

/** A searchable list in a popover: type a few letters, press Enter. */
export function PickerButton({
  label,
  placeholder,
  empty,
  options,
  onPick,
  disabled,
  icon = <Plus className="size-4" />,
}: {
  label: string;
  placeholder: string;
  empty: string;
  options: { value: number; label: string; hint?: string | null }[];
  onPick: (value: number) => void;
  disabled?: boolean;
  icon?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" disabled={disabled}>
          {icon}
          {label}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-80 p-0" align="start">
        <Command>
          <CommandInput placeholder={placeholder} />
          <CommandList>
            <CommandEmpty>{empty}</CommandEmpty>
            <CommandGroup>
              {options.map(option => (
                <CommandItem
                  key={option.value}
                  value={`${option.label} ${option.hint ?? ""} ${option.value}`}
                  onSelect={() => {
                    onPick(option.value);
                    setOpen(false);
                  }}
                >
                  <span className="min-w-0 flex-1 truncate">
                    {option.label}
                  </span>
                  {option.hint && (
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {option.hint}
                    </span>
                  )}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/**
 * True when a save failed because the server could not be reached or fell over (offline, a deploy
 * in progress), not because it refused the data. Those are worth sending again unasked.
 */
export function isTransient(error: unknown): boolean {
  const data = (error as { data?: { code?: string; httpStatus?: number } })
    ?.data;
  if (!data?.code) return true;
  return (data.httpStatus ?? 0) >= 500;
}
/** How long to wait before sending a save again after the server could not be reached. */
export const RETRY_AFTER_MS = 5000;
