import LookaheadWorkspace from "@/features/lookahead/LookaheadWorkspace";
import { useJob } from "./JobContext";
export default function JobLookahead() {
  const { projectId } = useJob();
  return <LookaheadWorkspace projectId={projectId} />;
}
