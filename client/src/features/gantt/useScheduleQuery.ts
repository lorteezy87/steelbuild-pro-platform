import { trpc } from "@/lib/trpc";

/** The job's schedule; a named hook so the parts of this page can share its exact type. */
export function useScheduleQuery(projectId: number) {
  return trpc.tasks.list.useQuery({ projectId });
}
