/**
 * Database connections at worst case. Each company has its own pool in every app process, so the
 * number of connections MySQL may be asked for grows with companies x processes. Read-only maths;
 * the operator's `capacity` command feeds it the live numbers.
 */
export type CapacityInput = {
  companies: number;
  /** App processes (Railway replicas). */
  replicas: number;
  /** Connections each company's pool may open in one process (TENANT_POOL_CONNECTIONS). */
  perCompany: number;
  /** Connections the control-database pool may open in one process. */
  controlPerProcess: number;
  /** Kept free for migrations, backups, the operator's console and monitoring. */
  reserve: number;
  /** MySQL's max_connections. */
  maxConnections: number;
};

export type Capacity = {
  worstCase: number;
  headroom: number;
  /** Companies that fit at worst case with the reserve kept free. */
  maxCompanies: number;
  /** Share of max_connections the worst case would use, 0 to 1+. */
  load: number;
  level: "ok" | "watch" | "over";
};

/** The control database's pool size in each process (server/control/store.ts). */
export const CONTROL_POOL_CONNECTIONS = 4;
/** Kept free for migrations, backups, the operator's console and monitoring. */
export const CONNECTION_RESERVE = 10;

/** Above this share of max_connections at worst case, plan the next step before adding companies. */
export const WATCH_AT = 0.7;

export function connectionCapacity(input: CapacityInput): Capacity {
  const perProcess =
    input.companies * input.perCompany + input.controlPerProcess;
  const worstCase = input.replicas * perProcess + input.reserve;
  const free =
    input.maxConnections -
    input.reserve -
    input.replicas * input.controlPerProcess;
  const maxCompanies = Math.max(
    0,
    Math.floor(free / Math.max(1, input.replicas * input.perCompany))
  );
  const load =
    input.maxConnections > 0 ? worstCase / input.maxConnections : Infinity;
  return {
    worstCase,
    headroom: input.maxConnections - worstCase,
    maxCompanies,
    load,
    level: load > 1 ? "over" : load >= WATCH_AT ? "watch" : "ok",
  };
}

/** TENANT_POOL_CONNECTIONS: 1 to 20, default 5. Anything else is refused at startup. */
export function tenantPoolConnections(env: NodeJS.ProcessEnv = process.env) {
  const raw = env.TENANT_POOL_CONNECTIONS?.trim();
  if (!raw) return 5;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 20)
    throw new Error(
      "TENANT_POOL_CONNECTIONS must be a whole number from 1 to 20"
    );
  return n;
}
