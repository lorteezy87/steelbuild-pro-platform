import { Layers } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuCheckboxItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { usePrefs } from "@/lib/prefs";
import { LIFT_OVERLAY_OPTIONS } from "./overlays";

export function OverlaysMenu() {
  const { prefs, update } = usePrefs();
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="outline"
          className="min-h-[48px] gap-2"
          aria-label="Lift view overlays"
        >
          <Layers className="size-4" aria-hidden="true" /> Overlays
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="max-w-[calc(100vw-24px)] border-[var(--ks-rule)] bg-[var(--ks-paper)] text-[var(--ks-ink)]"
      >
        <DropdownMenuLabel>Display only · remembered for you</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {LIFT_OVERLAY_OPTIONS.map(({ key, label }) => (
          <DropdownMenuCheckboxItem
            key={key}
            className="min-h-[48px] focus:bg-[var(--ks-accent-soft)] focus:text-[var(--ks-ink)]"
            checked={prefs.liftOverlays[key]}
            onSelect={e => e.preventDefault()}
            onCheckedChange={checked => {
              void update({ liftOverlays: { [key]: checked === true } }).catch(
                () =>
                  toast.error(
                    "Overlay preference could not be saved. Try again."
                  )
              );
            }}
          >
            {label}
          </DropdownMenuCheckboxItem>
        ))}
        <DropdownMenuSeparator />
        <p className="max-w-80 px-2 py-2 text-xs text-[var(--ks-muted)]">
          Hidden layers remain checked for safety. Print content is unchanged.
        </p>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
