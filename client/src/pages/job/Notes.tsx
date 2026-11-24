import { NotesLog } from "@/features/notes/NotesLog";
import { useJob } from "./JobContext";

export default function Notes() {
  const { projectId } = useJob();
  return (
    <div className="p-4 sm:p-6">
      <NotesLog projectId={projectId} />
    </div>
  );
}
