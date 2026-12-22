import { MapPin, Pencil } from "lucide-react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { fmtDate, fmtDateTime } from "@/lib/format";
import { FILE_TAB } from "@/lib/links";

export type JobPhoto = {
  id: number;
  name: string;
  url: string;
  location: string | null;
  ref: string | null;
  note: string | null;
  takenAt: string | Date | null;
  latitude: number | null;
  longitude: number | null;
  uploadedAt: string | Date;
  uploaderName: string | null;
  source?: {
    kind: "daily" | "log" | "delivery";
    label: string;
    link: string;
  } | null;
};

export const sourceLabel = (s: NonNullable<JobPhoto["source"]>) =>
  s.kind === "daily"
    ? `Daily report ${fmtDate(s.label)}`
    : s.kind === "delivery"
      ? `Load ${s.label}`
      : s.label;

/** Photos with what identifies them. The picture opens full size; Edit changes the details. */
export function PhotoGrid({
  photos,
  onEdit,
}: {
  photos: JobPhoto[];
  /** Left out for someone who may not change photos. */
  onEdit?: (photo: JobPhoto) => void;
}) {
  return (
    <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      {photos.map(p => (
        <li
          key={p.id}
          data-photo={p.name}
          className="flex min-w-0 flex-col overflow-hidden border border-[var(--ks-rule)] bg-[var(--ks-paper)]"
        >
          <a
            href={p.url || undefined}
            target={FILE_TAB}
            aria-label={`Open ${p.name}`}
          >
            <img
              src={p.url}
              alt={p.note || p.location || p.name}
              loading="lazy"
              className="h-40 w-full bg-[var(--ks-bone)] object-cover"
            />
          </a>
          <div className="flex flex-1 items-start gap-1 p-2">
            <div className="min-w-0 flex-1 space-y-0.5 text-xs text-muted-foreground">
              <p className="break-words text-[13.5px] font-medium text-[var(--ks-ink)]">
                {p.location || "No location yet"}
              </p>
              {p.ref && (
                <p className="break-words text-[var(--ks-ink-2)]">{p.ref}</p>
              )}
              {p.note && (
                <p className="break-words text-[var(--ks-ink-2)]">{p.note}</p>
              )}
              <p>
                {p.takenAt
                  ? `Taken ${fmtDateTime(p.takenAt)}`
                  : `Added ${fmtDateTime(p.uploadedAt)}`}
                {p.uploaderName ? ` · ${p.uploaderName}` : ""}
              </p>
              {(p.source || p.latitude != null) && (
                <p className="flex flex-wrap items-center gap-x-3">
                  {p.source && (
                    <Link
                      href={p.source.link}
                      className="text-[var(--ks-accent-ink)] hover:underline"
                    >
                      {sourceLabel(p.source)}
                    </Link>
                  )}
                  {p.latitude != null && p.longitude != null && (
                    <a
                      href={`https://www.google.com/maps?q=${p.latitude},${p.longitude}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[var(--ks-accent-ink)] hover:underline"
                    >
                      <MapPin className="size-3.5" /> Map
                    </a>
                  )}
                </p>
              )}
            </div>
            {onEdit && (
              <Button
                size="icon"
                variant="ghost"
                className="size-11 shrink-0"
                aria-label={`Edit details of ${p.name}`}
                onClick={() => onEdit(p)}
              >
                <Pencil className="size-4" />
              </Button>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}
