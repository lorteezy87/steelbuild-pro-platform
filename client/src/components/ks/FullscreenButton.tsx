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
