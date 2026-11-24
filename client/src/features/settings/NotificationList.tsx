import { useState } from "react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { ErrorState, Loading, Panel } from "@/components/ks/Layout";
import { trpc } from "@/lib/trpc";
import { fmtDateTime } from "@/lib/format";
export function NotificationList() {
  const [unreadOnly, setUnreadOnly] = useState(false);
  const q = trpc.collab.notifications.useQuery({ unreadOnly, limit: 100 });
  const utils = trpc.useUtils();
  const m = trpc.collab.markRead.useMutation({
    onSuccess: () => {
      void utils.collab.notifications.invalidate();
      void utils.ref.unreadCount.invalidate();
    },
  });
  return (
    <Panel
      title="Notification list"
      actions={
        <>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setUnreadOnly(v => !v)}
          >
            {unreadOnly ? "Show all" : "Unread only"}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={m.isPending}
            onClick={() => m.mutate({})}
          >
            Mark all read
          </Button>
        </>
      }
      bodyClassName="divide-y divide-[var(--ks-rule-soft)]"
    >
      {q.isLoading ? (
        <Loading />
      ) : q.error ? (
        <ErrorState error={q.error} />
      ) : q.data?.items.length ? (
        q.data.items.map(n => (
          <article key={n.id} className="space-y-2 p-4">
            <div className="flex flex-wrap justify-between gap-2">
              <h3 className="text-sm font-semibold">
                {!n.isRead && (
                  <span className="mr-2 text-xs text-[var(--ks-accent-ink)]">
                    Unread
                  </span>
                )}
                {n.title}
              </h3>
              <time className="num text-xs text-muted-foreground">
                {fmtDateTime(n.createdAt)}
              </time>
            </div>
            {n.body && (
              <p className="whitespace-pre-line text-sm text-muted-foreground">
                {n.body}
              </p>
            )}
            <div className="flex gap-4">
              {n.link && !n.link.startsWith("/settings?notifications") && (
                <Link
                  href={n.link}
                  onClick={() => m.mutate({ ids: [n.id] })}
                  className="text-sm text-[var(--ks-accent-ink)] hover:underline"
                >
                  Open update
                </Link>
              )}
              {!n.isRead && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => m.mutate({ ids: [n.id] })}
                >
                  Mark read
                </Button>
              )}
            </div>
          </article>
        ))
      ) : (
        <p className="p-5 text-sm text-muted-foreground">You're caught up.</p>
      )}
    </Panel>
  );
}
