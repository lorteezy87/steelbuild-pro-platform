import { expect, it, vi } from "vitest";
import {
  assertProjectionSourcesUnchanged,
  projectionPatch,
  persistTaskProjection,
} from "./recomputePersistence";
const before = {
  id: 1,
  plannedTons: 10,
  erectedTons: 1,
  plannedPieces: 10,
  erectedPieces: 1,
  budgetCost: 100,
  percentComplete: 10,
};
it("never writes stale source quantities back to a leaf after another approval", async () => {
  const where = vi.fn().mockResolvedValue([{ affectedRows: 1 }]);
  const set = vi.fn((_patch: unknown) => ({ where }));
  await persistTaskProjection(
    { update: () => ({ set }) } as any,
    before,
    { ...before, percentComplete: 20 },
    false
  );
  expect(set.mock.calls[0][0]).not.toHaveProperty("erectedTons");
  expect(set.mock.calls[0][0]).not.toHaveProperty("erectedPieces");
  expect(set.mock.calls[0][0]).not.toHaveProperty("plannedTons");
  expect(set.mock.calls[0][0]).not.toHaveProperty("budgetCost");
});
it("rejects a lost compare-and-swap so the recovery caller cannot acknowledge it", async () => {
  const d = {
    update: () => ({
      set: () => ({ where: async () => [{ affectedRows: 0 }] }),
    }),
  };
  await expect(
    persistTaskProjection(
      d as any,
      before,
      { ...before, percentComplete: 20 },
      false
    )
  ).rejects.toThrow("retry recomputation");
});
it("retains derived summary quantities", () =>
  expect(projectionPatch({ erectedTons: 3, erectedPieces: 4 }, true)).toEqual({
    erectedTons: 3,
    erectedPieces: 4,
  }));

it("detects source changes after an earlier projection write", () => {
  expect(() =>
    assertProjectionSourcesUnchanged([before], [{ ...before, erectedTons: 2 }])
  ).toThrow("retry recomputation");
  expect(() =>
    assertProjectionSourcesUnchanged([before], [before])
  ).not.toThrow();
});
