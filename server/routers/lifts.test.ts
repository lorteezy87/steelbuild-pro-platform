// Lift plan router: issue validation bound to the exact row version, draft-only delete, stale saves (fully mocked DB).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { defaultLiftPlanData } from "../../shared/lift";
const h = vi.hoisted(() => ({
  live: null as any,
  onAccess: (() => {}) as () => void,
  predicates: [] as any[],
}));
vi.mock("../bootstrap/index", () => ({ ensureBootstrap: async () => {} }));
vi.mock("../security/guard", () => ({
  requireJobModule: async () => h.onAccess(),
  hasJobModuleAccess: () => true,
  sec: async () => ({}),
  visibleProjects: async () => [],
}));
vi.mock("../db", () => ({
  db: async () => ({
    select: () => ({
      from: () => ({
        where: () => ({ limit: async () => [structuredClone(h.live)] }),
      }),
    }),
    update: () => ({
      set: (patch: any) => ({
        where: async (sql: any) => {
          const q = new MySqlDialect().sqlToQuery(sql);
          h.predicates.push(q);
          const [id, version, status] = q.params;
          if (
            h.live &&
            h.live.id === id &&
            h.live.version === version &&
            h.live.status === status
          ) {
            Object.assign(h.live, patch);
            return [{ affectedRows: 1 }];
          }
          return [{ affectedRows: 0 }];
        },
      }),
    }),
    delete: () => ({
      where: async (sql: any) => {
        const q = new MySqlDialect().sqlToQuery(sql);
        h.predicates.push(q);
        const [id, version, ...statuses] = q.params;
        if (
          h.live &&
          h.live.id === id &&
          h.live.version === version &&
          statuses.includes(h.live.status)
        ) {
          h.live = null;
          return [{ affectedRows: 1 }];
        }
        return [{ affectedRows: 0 }];
      },
    }),
  }),
}));
import { liftsRouter } from "./lifts";
function data() {
  const p = defaultLiftPlanData();
  p.obstacles = [];
  p.crew.liftDirector = "Director";
  Object.assign(p.crane, {
    boomLength: 100,
    maxBoomAngle: 90,
    boomFootOffset: 0,
    boomFootHeight: 0,
    deductionsLb: 0,
  });
  p.crane.chart = {
    name: "Actual",
    source: "Manufacturer",
    configuration: "360",
    demo: false,
    boomLengths: [100],
    radii: [10, 30, 50, 80],
    capacities: [[10000], [10000], [10000], [10000]],
    notes: "",
  };
  Object.assign(p.lifts[0], {
    pick: { x: 30, y: 0 },
    set: { x: 30, y: 0 },
    setElevation: 0,
    rigging: [],
  });
  return p;
}
const caller = () =>
  liftsRouter.createCaller({
    user: { id: 9, isActive: true, accessType: "full" },
    req: {},
  } as any);
beforeEach(() => {
  h.live = {
    id: 1,
    projectId: 123,
    name: "Plan",
    version: 1,
    status: "draft",
    data: data(),
    issuedBy: null,
    issuedAt: null,
  };
  h.onAccess = () => {};
  h.predicates = [];
});
describe("server row version and remove restrictions", () => {
  it("does not issue a concurrent new version after evaluating the stale version", async () => {
    h.onAccess = () => {
      h.live.version = 2;
      h.live.data.lifts[0].loadLb = 100000;
    };
    const result = caller().setStatus({
      id: 1,
      expectedVersion: 2,
      status: "issued",
    });
    await expect(result).rejects.toMatchObject({ code: "CONFLICT" });
  });
  it("keeps voided plans because the acceptance clause is draft-only deletion", async () => {
    h.live.status = "void";
    const result = caller().remove({ id: 1, expectedVersion: 1 });
    await expect(result).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
  it("rejects a stale ordinary save version", async () => {
    h.live.version = 2;
    await expect(
      caller().save({
        id: 1,
        expectedVersion: 1,
        name: "Old edit",
        data: data(),
      })
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });
});
