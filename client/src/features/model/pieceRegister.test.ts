import { describe, expect, it } from "vitest";
import {
  appendWorkspaceEvent,
  type WorkspaceAction,
} from "../../../../shared/workspace";
import {
  REGISTER_LAYOUT_KEY,
  isStageDone,
  matchesErectionFilter,
  pageOf,
  readRegisterLayout,
  stageDate,
  writeRegisterLayout,
} from "./pieceRegister";

const piece = { key: "beam-1", fingerprint: "fp1", name: "B-1" };
const user = { id: 1, name: "QA" };
const stage = (
  stageName: "erected" | "bolted",
  done: boolean,
  date: string
): WorkspaceAction => ({
  kind: "stage",
  stage: stageName,
  done,
  date,
  note: "",
  documents: [],
});

describe("piece list erection helpers", () => {
  it("reports the field work date of the latest completing erection event", () => {
    let w = appendWorkspaceEvent(
      {},
      piece,
      stage("erected", true, "2026-11-03"),
      user,
      "2026-11-08T12:00:00.000Z"
    );
    w = appendWorkspaceEvent(
      w,
      piece,
      stage("bolted", true, "2026-11-04"),
      user,
      "2026-11-08T12:05:00.000Z"
    );
    expect(isStageDone(w[piece.key], piece.fingerprint, "erected")).toBe(true);
    expect(stageDate(w[piece.key], piece.fingerprint, "erected")).toBe(
      "2026-11-03"
    );
    expect(stageDate(w[piece.key], piece.fingerprint, "bolted")).toBe(
      "2026-11-04"
    );
  });

  it("treats an undone, re-erected or stale piece correctly", () => {
    let w = appendWorkspaceEvent(
      {},
      piece,
      stage("erected", true, "2026-11-03"),
      user,
      "2026-11-08T12:00:00.000Z"
    );
    w = appendWorkspaceEvent(
      w,
      piece,
      stage("erected", false, "2026-11-05"),
      user,
      "2026-11-08T13:00:00.000Z"
    );
    expect(isStageDone(w[piece.key], piece.fingerprint, "erected")).toBe(false);
    expect(stageDate(w[piece.key], piece.fingerprint, "erected")).toBeNull();
    w = appendWorkspaceEvent(
      w,
      piece,
      stage("erected", true, "2026-11-06"),
      user,
      "2026-11-08T14:00:00.000Z"
    );
    expect(stageDate(w[piece.key], piece.fingerprint, "erected")).toBe(
      "2026-11-06"
    );
    // Geometry changed since recording: the record no longer counts as erected.
    expect(isStageDone(w[piece.key], "fp2", "erected")).toBe(false);
    expect(stageDate(w[piece.key], "fp2", "erected")).toBeNull();
    expect(isStageDone(undefined, piece.fingerprint, "erected")).toBe(false);
  });

  it("filters erected and not-erected pieces and leaves other filters alone", () => {
    const w = appendWorkspaceEvent(
      {},
      piece,
      stage("erected", true, "2026-11-03"),
      user,
      "2026-11-08T12:00:00.000Z"
    );
    expect(
      matchesErectionFilter("erected", w[piece.key], piece.fingerprint)
    ).toBe(true);
    expect(
      matchesErectionFilter("not-erected", w[piece.key], piece.fingerprint)
    ).toBe(false);
    expect(matchesErectionFilter("not-erected", undefined, "x")).toBe(true);
    expect(matchesErectionFilter("erected", undefined, "x")).toBe(false);
    expect(
      matchesErectionFilter("all", w[piece.key], piece.fingerprint)
    ).toBeNull();
    expect(
      matchesErectionFilter("stale", w[piece.key], piece.fingerprint)
    ).toBeNull();
  });

  it("finds the list page that holds a piece", () => {
    const keys = Array.from({ length: 200 }, (_, i) => `k${i}`);
    expect(pageOf(keys, "k0")).toBe(0);
    expect(pageOf(keys, "k74")).toBe(0);
    expect(pageOf(keys, "k75")).toBe(1);
    expect(pageOf(keys, "k199")).toBe(2);
    expect(pageOf(keys, "missing")).toBeNull();
    expect(pageOf(keys, "k10", 5)).toBe(2);
  });

  it("remembers the list layout and falls back safely", () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    };
    expect(readRegisterLayout(storage)).toBe("below");
    writeRegisterLayout(storage, "beside");
    expect(store.get(REGISTER_LAYOUT_KEY)).toBe("beside");
    expect(readRegisterLayout(storage)).toBe("beside");
    store.set(REGISTER_LAYOUT_KEY, "junk");
    expect(readRegisterLayout(storage)).toBe("below");
    expect(readRegisterLayout(undefined)).toBe("below");
    const broken = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(readRegisterLayout(broken)).toBe("below");
    expect(() => writeRegisterLayout(broken, "beside")).not.toThrow();
  });
});
