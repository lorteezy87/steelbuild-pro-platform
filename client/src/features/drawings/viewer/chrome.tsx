import { cn } from "@/lib/utils";
import {
  Circle,
  Cloud,
  CloudFog,
  Hand,
  Hash,
  Hexagon,
  Highlighter,
  MapPin,
  MessageSquareText,
  MousePointer2,
  MoveUpRight,
  Pencil,
  Pentagon,
  Ruler,
  Scale,
  Slash,
  Square,
  Stamp,
  Type,
  ZoomIn,
  type LucideIcon,
} from "lucide-react";
import { type ReactNode } from "react";
import type { ToolDef } from "./tools";

/** Small pieces of the viewer's chrome: toolbar button, separator, shared styles and tool icons. */
export const TOOL_ICONS: Record<ToolDef["id"], LucideIcon> = {
  select: MousePointer2,
  hand: Hand,
  zoom: ZoomIn,
  note: MapPin,
  text: Type,
  callout: MessageSquareText,
  cloud: Cloud,
  cloudnote: CloudFog,
  rect: Square,
  ellipse: Circle,
  polygon: Hexagon,
  line: Slash,
  arrow: MoveUpRight,
  pen: Pencil,
  highlight: Highlighter,
  length: Ruler,
  area: Pentagon,
  count: Hash,
  stamp: Stamp,
  cal: Scale,
};

export function TB({
  label,
  onClick,
  pressed,
  disabled,
  children,
  className,
}: {
  label: string;
  onClick: () => void;
  pressed?: boolean;
  disabled?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed == null ? undefined : pressed}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "inline-flex h-[30px] min-w-[30px] max-md:min-w-[44px] [@media(pointer:coarse)]:min-w-[44px] items-center justify-center gap-1 rounded-[3px] border px-2 text-[12px] font-medium text-[var(--ks-solid-ink)]",
        pressed
          ? "border-[var(--ks-accent)] bg-[var(--ks-sidebar-selected)]"
          : "border-[var(--ks-graphite-3)] bg-[var(--ks-graphite-2)] hover:bg-[var(--ks-graphite-3)]",
        disabled && "cursor-default opacity-40 hover:bg-[var(--ks-graphite-2)]",
        className
      )}
    >
      {children}
    </button>
  );
}
export const Sep = () => (
  <span className="mx-1 h-[22px] w-px bg-[var(--ks-graphite-3)]" />
);
export const darkSelect =
  "h-[30px] rounded-[3px] border border-[var(--ks-graphite-3)] bg-[var(--ks-paper)] px-1.5 text-[12px] font-medium text-[var(--ks-ink)]";
export const card =
  "absolute z-[3] rounded-[4px] border border-[var(--ks-rule)] bg-[var(--ks-paper)] text-[var(--ks-ink)] shadow-[0_6px_24px_rgba(0,0,0,0.35)]";
