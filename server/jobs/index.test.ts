import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  recompute: vi.fn(),
  set: vi.fn(),
  get: vi.fn(),
  sla: vi.fn(),
  webhook: vi.fn(),
  controller: undefined as AbortController | undefined,
}));
vi.mock("../services/assistant/chatJobs", () => ({
  purgeAssistantJobs: vi.fn(async () => {}),
}));
vi.mock("../services/assistant/memory", () => ({
  memoryMaintenance: async () => ({ removed: 0, notified: 0 }),
}));
vi.mock("../services/databaseLock", () => ({
  withDatabaseLock: async (_scope: string, work: Function) => {
    m.controller = new AbortController();
    return work(m.controller.signal);
  },
}));
vi.mock("../bootstrap", () => ({
  ensureBootstrap: vi.fn(),
  getSetting: m.get,
  setSetting: m.set,
}));
vi.mock("../services/recompute", () => ({ recomputeAll: m.recompute }));
vi.mock("../services/calendars", () => ({
  orgToday: async () => "2026-11-09",
}));
vi.mock("../services/wf", () => ({ sweepSla: m.sla }));
vi.mock("../webhooks/dispatcher", () => ({ retryDueDeliveries: m.webhook }));
vi.mock("../services/reportSchedules", () => ({ runReportSchedules: vi.fn() }));
vi.mock("../services/dailyPostingRecovery", () => ({
  drainDailyPostingRecomputes: vi.fn(),
}));
vi.mock("../services/digest", () => ({ runNotificationDigests: vi.fn() }));
vi.mock("../services/agents", () => ({ runAgents: vi.fn() }));
import { tick } from "./index";
beforeEach(() => {
  vi.clearAllMocks();
  m.get.mockResolvedValue(null);
});
it("writes daily marker only after successful recomputation", async () => {
  m.recompute.mockImplementation(async () => {
    expect(m.set).not.toHaveBeenCalled();
    return 2;
  });
  await tick();
  expect(m.set).toHaveBeenCalledWith(
    "last_daily_reforecast",
    "2026-11-09|eac2+driver1"
  );
});
it("leaves a failed day eligible for retry", async () => {
  m.recompute
    .mockRejectedValueOnce(new Error("fixture failure"))
    .mockResolvedValueOnce(2);
  await tick();
  expect(m.set).not.toHaveBeenCalled();
  await tick();
  expect(m.recompute).toHaveBeenCalledTimes(2);
  expect(m.set).toHaveBeenCalledOnce();
});
it("re-forecasts once when the forecast rule changes", async () => {
  m.get.mockResolvedValue("2026-11-09");
  await tick();
  expect(m.recompute).toHaveBeenCalledOnce();
});
it("skips a completed day", async () => {
  m.get.mockResolvedValue("2026-11-09|eac2+driver1");
  await tick();
  expect(m.recompute).not.toHaveBeenCalled();
});
it("stops scheduling later steps after the coordination connection is lost", async () => {
  m.sla.mockImplementationOnce(async () =>
    m.controller!.abort(Error("fixture lost lock"))
  );
  await tick();
  expect(m.webhook).not.toHaveBeenCalled();
  expect(m.recompute).not.toHaveBeenCalled();
  expect(m.set).not.toHaveBeenCalled();
});
it("does not advance the daily marker after loss during recomputation", async () => {
  m.recompute.mockImplementationOnce(async () => {
    m.controller!.abort(Error("fixture lost lock"));
    return 2;
  });
  await tick();
  expect(m.set).not.toHaveBeenCalled();
});
