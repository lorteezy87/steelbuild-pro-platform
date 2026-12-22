import { useDeferredValue, useState } from "react";
import { keepPreviousData } from "@tanstack/react-query";
import { Images, Search } from "lucide-react";
import { PHOTO_SOURCES, type PhotoSource } from "@shared/photoDetails";
import { DateInput, SimpleSelect } from "@/components/ks/Controls";
import {
  EmptyState,
  ErrorState,
  Field,
  Loading,
  Panel,
} from "@/components/ks/Layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AddPhotos } from "@/features/photos/AddPhotos";
import { PhotoDrawer } from "@/features/photos/PhotoDrawer";
import { PhotoGrid, type JobPhoto } from "@/features/photos/PhotoGrid";
import { trpc } from "@/lib/trpc";
import { useJob } from "./JobContext";

const PAGE = 24;
/** Midnight on this device, `add` days after the picked day. */
const dayStart = (day: string | null, add = 0) => {
  if (!day) return null;
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d + add);
};

/** Every photo on the job, from daily reports, log items, deliveries and this page. */
export default function Photos() {
  const { projectId, can } = useJob();
  const canUpload = can("document.upload");
  const [search, setSearch] = useState("");
  const [location, setLocation] = useState<string | null>(null);
  const [source, setSource] = useState<PhotoSource | null>(null);
  const [from, setFrom] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const [editing, setEditing] = useState<JobPhoto | null>(null);
  const q = trpc.photos.list.useQuery(
    {
      projectId,
      search: useDeferredValue(search.trim()) || undefined,
      location,
      source,
      since: dayStart(from),
      before: dayStart(to, 1),
      limit,
    },
    { placeholderData: keepPreviousData }
  );
  const locations = trpc.photos.locations.useQuery({ projectId });
  const filtered = !!(search.trim() || location || source || from || to);
  const clear = () => {
    setSearch("");
    setLocation(null);
    setSource(null);
    setFrom(null);
    setTo(null);
  };
  const photos = q.data?.photos ?? [];
  const total = q.data?.total ?? 0;
  return (
    <div className="space-y-4 p-5">
      <div>
        <h2 className="text-base font-semibold">Job photos</h2>
        <p className="text-xs text-muted-foreground">
          Every photo on this job: daily reports, log items, deliveries and
          photos added here.
        </p>
      </div>
      {canUpload && <AddPhotos projectId={projectId} />}
      <div className="grid grid-cols-2 items-end gap-3 lg:grid-cols-5">
        <Field label="Search" className="col-span-2 lg:col-span-1">
          <div className="relative">
            <Search
              aria-hidden
              className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              aria-label="Search photos"
              value={search}
              maxLength={100}
              onChange={e => setSearch(e.target.value)}
              placeholder="Piece, sheet, note"
              className="bg-[var(--ks-paper)] pl-8"
            />
          </div>
        </Field>
        <Field label="Location">
          <SimpleSelect
            aria-label="Location"
            value={location}
            onChange={setLocation}
            allowNone
            noneLabel="All locations"
            options={(locations.data ?? []).map(l => ({ value: l, label: l }))}
          />
        </Field>
        <Field label="Added from">
          <SimpleSelect
            aria-label="Added from"
            value={source}
            onChange={setSource}
            allowNone
            noneLabel="Anywhere"
            options={PHOTO_SOURCES}
          />
        </Field>
        <Field label="From">
          <DateInput aria-label="From date" value={from} onChange={setFrom} />
        </Field>
        <Field label="To">
          <DateInput aria-label="To date" value={to} onChange={setTo} />
        </Field>
      </div>
      <Panel
        title={total === 1 ? "1 photo" : `${total} photos`}
        actions={
          filtered && (
            <Button size="sm" variant="ghost" onClick={clear}>
              Clear filters
            </Button>
          )
        }
        bodyClassName="p-3"
      >
        {q.isLoading ? (
          <Loading label="Loading photos…" />
        ) : q.error ? (
          <ErrorState error={q.error} />
        ) : !photos.length ? (
          <EmptyState
            icon={<Images className="size-6" />}
            title={filtered ? "No photos match" : "No photos on this job yet"}
            body={
              filtered
                ? "Clear the filters to see every photo on the job."
                : "Photos added here or to a daily report, log item or delivery show in this list."
            }
          />
        ) : (
          <div className="space-y-3">
            <PhotoGrid
              photos={photos}
              onEdit={canUpload ? setEditing : undefined}
            />
            {photos.length < total && (
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  variant="outline"
                  className="min-h-11"
                  disabled={q.isFetching || limit >= 480}
                  onClick={() => setLimit(n => n + PAGE)}
                >
                  Show {Math.min(PAGE, total - photos.length)} more
                </Button>
                <span className="text-xs text-muted-foreground">
                  Showing {photos.length} of {total}.
                  {limit >= 480 && " Narrow the dates to see older photos."}
                </span>
              </div>
            )}
          </div>
        )}
      </Panel>
      {editing && (
        <PhotoDrawer
          key={editing.id}
          projectId={projectId}
          photo={editing}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}
