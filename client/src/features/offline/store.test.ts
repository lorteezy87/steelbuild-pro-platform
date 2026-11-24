import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  enrollVault,
  unlockVault,
  getRecord,
  putRecord,
  saveDraft,
  type OfflineDraft,
} from "./store";
import { syncDraft, type FieldApi } from "./sync";

vi.stubGlobal("location", { origin: "https://field.test" });
let nextUser = 100;
const make = (): OfflineDraft => ({
  id: crypto.randomUUID(),
  storageVersion: 0,
  operationId: crypto.randomUUID(),
  status: "pending",
  photos: [],
  updatedAt: "",
  payload: {
    projectId: 1,
    reportDate: "2026-11-09",
    foremanId: 1,
    weather: "",
    temperature: "",
    workPerformed: "Durable work",
    safetyNotes: "",
    delayNotes: "",
    crew: [
      { userId: 1, jobRoleId: null, taskId: null, stHours: 8, otHours: 0 },
    ],
    equipment: [],
    progress: [{ taskId: 3, tons: 0, pieces: 2, note: null }],
  },
});
describe("encrypted field vault and durable outbox", () => {
  it("stops before photos when the active account vault changes during save", async () => {
    const v = await enrollVault(nextUser++, "test-password");
    const d = await saveDraft(v, {
      ...make(),
      photos: [
        {
          operationId: crypto.randomUUID(),
          fileName: "photo.png",
          mimeType: "image/png",
          base64: "aGVsbG8=",
          sha256: "a".repeat(64),
        },
      ],
    });
    const photo = vi.fn();
    const api: FieldApi = {
      me: async () => ({ id: v.userId }),
      save: async () => {
        await enrollVault(nextUser++, "other-password");
        return { id: 8, revision: 1 };
      },
      photo,
      get: async () => ({}),
      capture: async () => ({}),
    };
    const result = await syncDraft(v, d.id, api);
    expect(result?.errorCode).toBe("UNAUTHORIZED");
    expect(result?.savedReceipt).toEqual({ id: 8, revision: 1 });
    expect(photo).not.toHaveBeenCalled();
  });
  it("requires the account passphrase after reopening and isolates accounts", async () => {
    const v = await enrollVault(nextUser++, "eight-plus-password");
    await putRecord(v, "job:1", { secret: "job name" });
    await expect(unlockVault(v.userId, "wrong-passphrase")).rejects.toThrow(
      "Cannot unlock"
    );
    const reopened = await unlockVault(v.userId, "eight-plus-password");
    expect(await getRecord(reopened, "job:1")).toEqual({ secret: "job name" });
    const other = await enrollVault(nextUser++, "other-password");
    expect(await getRecord(other, "job:1")).toBeUndefined();
  });
  it("detects concurrent tabs rather than silently overwriting a draft", async () => {
    const v = await enrollVault(nextUser++, "test-password");
    const d = await saveDraft(v, make());
    await saveDraft(v, { ...d, error: "first tab" });
    await expect(saveDraft(v, { ...d, error: "second tab" })).rejects.toThrow(
      "another tab"
    );
  });
  it("reuses the exact UUID and payload after a lost response, then resumes photos", async () => {
    const v = await enrollVault(nextUser++, "test-password");
    const d = await saveDraft(v, {
      ...make(),
      photos: [
        {
          operationId: crypto.randomUUID(),
          fileName: "photo.png",
          mimeType: "image/png",
          base64: "aGVsbG8=",
          sha256: "a".repeat(64),
        },
      ],
    });
    const save = vi
      .fn()
      .mockRejectedValueOnce(new Error("response lost"))
      .mockResolvedValue({ id: 8, revision: 1 });
    const photo = vi
      .fn()
      .mockRejectedValueOnce(new Error("photo response lost"))
      .mockResolvedValue({ id: 44 });
    const api: FieldApi = {
      me: async () => ({ id: v.userId }),
      save,
      photo,
      get: async () => ({}),
      capture: async () => ({}),
    };
    expect((await syncDraft(v, d.id, api))?.status).toBe("failed");
    expect((await syncDraft(v, d.id, api))?.savedReceipt).toEqual({
      id: 8,
      revision: 1,
    });
    expect((await syncDraft(v, d.id, api))?.status).toBe("synced");
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[0]).toEqual(save.mock.calls[1]);
    expect(photo.mock.calls[0]).toEqual(photo.mock.calls[1]);
  });
  it("retains conflict payload and server view and refuses automatic replay", async () => {
    const v = await enrollVault(nextUser++, "test-password");
    const d = await saveDraft(v, {
      ...make(),
      reportId: 8,
      expectedRevision: 1,
    });
    const save = vi.fn().mockRejectedValue(
      Object.assign(new Error("revision changed"), {
        data: { code: "CONFLICT" },
      })
    );
    const api: FieldApi = {
      me: async () => ({ id: v.userId }),
      save,
      photo: async () => ({ id: 1 }),
      get: async () => ({ report: { revision: 2 } }),
      capture: async () => ({}),
    };
    const conflict = await syncDraft(v, d.id, api);
    expect(conflict?.status).toBe("conflict");
    expect(conflict?.payload).toEqual(d.payload);
    expect(conflict?.serverSnapshot).toEqual({ report: { revision: 2 } });
    await syncDraft(v, d.id, api);
    expect(save).toHaveBeenCalledTimes(1);
  });
  it("does not send another account's work after login changes", async () => {
    const v = await enrollVault(nextUser++, "test-password");
    const d = await saveDraft(v, make());
    const save = vi.fn();
    const result = await syncDraft(v, d.id, {
      me: async () => ({ id: v.userId + 1 }),
      save,
      photo: async () => ({ id: 1 }),
      get: async () => ({}),
      capture: async () => ({}),
    });
    expect(result?.status).toBe("failed");
    expect(result?.errorCode).toBe("UNAUTHORIZED");
    expect(save).not.toHaveBeenCalled();
  });
});
