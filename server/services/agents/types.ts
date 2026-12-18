import type { AgentFinding } from "../../../shared/agents";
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
};
export type AgentCheck = (c: AgentContext) => Promise<AgentFinding[]>;

export const jobLabel = (j: { code: string | null; name: string }) =>
  j.code ? `${j.code} ${j.name}` : j.name;

export const listNames = (names: string[], max = 3) =>
  names.length <= max
    ? names.join(", ")
    : `${names.slice(0, max).join(", ")} and ${names.length - max} more`;

export const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;
