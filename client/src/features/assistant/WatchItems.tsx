import { errMsg } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { Eye } from "lucide-react";
import { toast } from "sonner";

/**
 * Open watch items for the job, shown on the job header for accounts with the assistant turned on.
 * Renders nothing when there are none (or the assistant is off), so the header does not move for other users.
 */
export function WatchItems({ projectId }: { projectId: number }) {
  const status = trpc.assistant.status.useQuery(undefined, {
    staleTime: 60_000,
  });
  const enabled = !!status.data?.enabled;
  const list = trpc.assistant.memory.watchForJob.useQuery(
    { projectId },
    { enabled, staleTime: 30_000 }
  );
  const utils = trpc.useUtils();
  const resolve = trpc.assistant.memory.resolve.useMutation({
    onSuccess: () => {
      void utils.assistant.memory.watchForJob.invalidate({ projectId });
      void utils.assistant.memory.invalidate();
    },
    onError: e => void toast.error(errMsg(e)),
  });
  if (!enabled || !list.data?.length) return null;
  return (
    <section
      aria-label="Watch items"
      className="mb-3 rounded border border-[var(--ks-amber,var(--ks-rule))] bg-[var(--ks-surface)] p-2 text-sm"
    >
      <h2 className="mb-1 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-[var(--ks-muted)]">
        <Eye className="size-3.5" /> Watch items ({list.data.length})
      </h2>
      <ul className="space-y-1">
        {list.data.map(w => (
          <li
            key={w.id}
            className="flex flex-wrap items-center gap-x-3 gap-y-1"
          >
            <span className="min-w-0 flex-1">{w.body}</span>
            {w.dueDate && (
              <span
                className={
                  w.overdue
                    ? "num text-xs text-[var(--ks-red-strong)]"
                    : "num text-xs text-[var(--ks-muted)]"
                }
              >
                {w.overdue ? "due " : "remind "}
                {w.dueDate}
              </span>
            )}
            <button
              type="button"
              className="min-h-8 rounded border border-[var(--ks-rule)] px-2 text-xs"
              disabled={resolve.isPending}
              onClick={() => resolve.mutate({ id: w.id })}
            >
              Mark done
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
