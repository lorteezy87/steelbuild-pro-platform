import { PageHeader } from "@/components/ks/Layout";
import { NotesLog } from "@/features/notes/NotesLog";
import { trpc } from "@/lib/trpc";

export default function NotesPage() {
  const jobs = trpc.projects.list.useQuery({});
  const list = (
    (jobs.data ?? []) as { id: number; code: string; name: string }[]
  ).map(j => ({ id: j.id, code: j.code, name: j.name }));
  return (
    <div className="min-h-full text-[var(--ks-ink)]">
      <PageHeader
        eyebrow="Notebook"
        title="Notes"
        subtitle="Your running notes: general ones and the ones you keep on each job. Dated, newest on top, private to you."
      />
      <div className="p-4 sm:p-6">
        <NotesLog jobs={list} />
      </div>
    </div>
  );
}
