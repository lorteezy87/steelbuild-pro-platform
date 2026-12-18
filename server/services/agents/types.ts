import type { AgentFinding } from "../../../shared/agents";
import type { JobMute, Thresholds } from "../../../shared/agentRules";
import type { Db } from "../../db";

/** What a check gets: the database, the company's today and the active jobs. */
export type AgentContext = {
  d: Db;
  today: string;
  jobs: {
    id: number;
    code: string | null;
    name: string;
    managerId: number | null;
    deadline: string | null;
    projectedFinish: string | null;
  }[];
  /** The thresholds in force: the defaults with the company's changes over them. */
  t: Thresholds;
  /** Rules switched off for the company, as `agent:rule`. Their findings are dropped. */
  off: Set<string>;
  /** Agents and rules muted on single jobs. */
  mutes: JobMute[];
};
export type AgentCheck = (c: AgentContext) => Promise<AgentFinding[]>;

export const jobLabel = (j: { code: string | null; name: string }) =>
  j.code ? `${j.code} ${j.name}` : j.name;

export const listNames = (names: string[], max = 3) =>
  names.length <= max
    ? names.join(", ")
    : `${names.slice(0, max).join(", ")} and ${names.length - max} more`;

export const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;
