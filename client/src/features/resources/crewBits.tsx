import { cn } from "@/lib/utils";
import { User, Users } from "lucide-react";

/** A crew always reads as a crew: group icon on a tinted chip. People are plain text with a person icon. */
export function CrewChip({
  name,
  className,
}: {
  name: string;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex max-w-48 items-center gap-1 rounded-full bg-[var(--ks-accent-soft)] px-2 py-0.5 text-[11.5px] font-medium text-[var(--ks-accent-ink)]",
        className
      )}
      title={`Crew: ${name}`}
    >
      <Users className="size-3 shrink-0" aria-hidden />
      <span className="truncate">{name}</span>
    </span>
  );
}

export type ViaInfo = {
  direct: boolean;
  crews: { id: number; name: string }[];
};

/** How a person is on a task: directly, through one or more crews, or both. */
export function ViaLabel({ via }: { via: ViaInfo }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {via.direct && (
        <span
          className="inline-flex items-center gap-1 rounded-full border border-[var(--ks-rule)] px-2 py-0.5 text-[11.5px] text-[var(--ks-ink-2)]"
          title="Assigned to this task by name"
        >
          <User className="size-3" aria-hidden />
          Direct
        </span>
      )}
      {via.crews.map(c => (
        <CrewChip key={c.id} name={c.name} />
      ))}
    </span>
  );
}
