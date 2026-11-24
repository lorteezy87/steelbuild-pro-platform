import "fake-indexeddb/auto";
import { describe, expect, it, vi } from "vitest";
import {
  enrollVault,
  unlockVault,
  lockOfflineVault,
  getOfflineVault,
  putRecord,
  getRecord,
  enqueueProductionCapture,
  type CapturePayload,
  type CaptureQueue,
  type Vault,
} from "./store";
import { syncCapture, type FieldApi } from "./sync";

vi.stubGlobal("location", { origin: "https://capture-field.test" });
vi.stubGlobal("window", new EventTarget());
let userId = 2000;
const payload = (): CapturePayload => ({
  projectId: 11,
  reportId: 22,
  taskId: 33,
  workDate: "2026-11-09",
  requestId: crypto.randomUUID(),
  expectedRevision: 4,
  pieces: [
    { key: "ifc:stable-guid", fingerprint: "current-model-fingerprint" },
  ],
});
async function preparedVault() {
  const v = await enrollVault(userId++, "capture-local-passphrase");
  await putRecord(v, "job:11", { id: 11, name: "Selected job" });
  return v;
}
function api(v: Vault, capture: FieldApi["capture"]): FieldApi {
  return {
    me: async () => ({ id: v.userId }),
    capture,
    save: vi.fn(),
    photo: vi.fn(),
    get: vi.fn(),
  };
}

describe("encrypted model production capture queue", () => {
  it("persists exact capture identity and revision across lock/unlock before sending", async () => {
    const v = await preparedVault();
    const input = payload();
    const item = await enqueueProductionCapture(input);
    expect(item.status).toBe("pending");
    lockOfflineVault();
    expect(getOfflineVault()).toBeNull();
    await expect(enqueueProductionCapture(payload())).rejects.toThrow("unlock");
    const reopened = await unlockVault(v.userId, "capture-local-passphrase");
    const restored = await getRecord<CaptureQueue>(
      reopened,
      "capture:" + input.requestId
    );
    expect(restored?.payload).toEqual(input);
    expect(restored?.status).toBe("pending");
    const capture = vi.fn().mockResolvedValue({ ok: true });
    expect(
      (await syncCapture(reopened, item.id, api(reopened, capture)))?.status
    ).toBe("synced");
    expect(capture).toHaveBeenCalledTimes(1);
    expect(capture).toHaveBeenCalledWith(input);
  });

  it("retries a lost acknowledgement with the same UUID and immutable payload after restart", async () => {
    const v = await preparedVault();
    const input = payload();
    const item = await enqueueProductionCapture(input);
    const capture = vi
      .fn()
      .mockRejectedValueOnce(new Error("response lost after server commit"))
      .mockResolvedValue({ replayed: true });
    expect((await syncCapture(v, item.id, api(v, capture)))?.status).toBe(
      "failed"
    );
    lockOfflineVault();
    const reopened = await unlockVault(v.userId, "capture-local-passphrase");
    expect(
      (await syncCapture(reopened, item.id, api(reopened, capture)))?.status
    ).toBe("synced");
    expect(capture).toHaveBeenCalledTimes(2);
    expect(capture.mock.calls[0]).toEqual([input]);
    expect(capture.mock.calls[1]).toEqual([input]);
    await syncCapture(reopened, item.id, api(reopened, capture));
    expect(capture).toHaveBeenCalledTimes(2);
  });

  it("retains a stale-revision conflict and never automatically retries it", async () => {
    const v = await preparedVault();
    const input = payload();
    const item = await enqueueProductionCapture(input);
    const capture = vi
      .fn()
      .mockRejectedValue(
        Object.assign(new Error("Report revision is now 5"), {
          data: { code: "CONFLICT" },
        })
      );
    const result = await syncCapture(v, item.id, api(v, capture));
    expect(result?.status).toBe("conflict");
    expect(result?.error).toContain("revision is now 5");
    expect(result?.payload).toEqual(input);
    lockOfflineVault();
    const reopened = await unlockVault(v.userId, "capture-local-passphrase");
    expect(
      (await syncCapture(reopened, item.id, api(reopened, capture)))?.status
    ).toBe("conflict");
    expect(capture).toHaveBeenCalledTimes(1);
  });

  it("refuses capture when the authenticated account changes and retains local work", async () => {
    const v = await preparedVault();
    const input = payload();
    const item = await enqueueProductionCapture(input);
    const capture = vi.fn();
    const transport = {
      ...api(v, capture),
      me: async () => ({ id: v.userId + 1 }),
    };
    const result = await syncCapture(v, item.id, transport);
    expect(result?.status).toBe("failed");
    expect(result?.error).toContain("same account");
    expect(result?.payload).toEqual(input);
    expect(capture).not.toHaveBeenCalled();
  });

  it("refuses an old vault's capture after another vault becomes active", async () => {
    const v = await preparedVault();
    const item = await enqueueProductionCapture(payload());
    await preparedVault();
    const capture = vi.fn();
    expect((await syncCapture(v, item.id, api(v, capture)))?.status).toBe(
      "failed"
    );
    expect(capture).not.toHaveBeenCalled();
  });

  it("rejects reusing a queued UUID for different pieces or report revision", async () => {
    const v = await preparedVault();
    const input = payload();
    await enqueueProductionCapture(input);
    await expect(
      enqueueProductionCapture({ ...input, expectedRevision: 5 })
    ).rejects.toThrow("different production data");
    await expect(
      enqueueProductionCapture({
        ...input,
        pieces: [{ key: "ifc:other", fingerprint: "other" }],
      })
    ).rejects.toThrow("different production data");
    expect(
      (await getRecord<CaptureQueue>(v, "capture:" + input.requestId))?.payload
    ).toEqual(input);
  });
});
