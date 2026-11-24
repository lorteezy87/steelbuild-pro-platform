import { describe, expect, it } from "vitest";
import { viewerKeyAction } from "./shortcuts";
import {
  isInFullscreenPanel,
  parseHotkey,
  shouldExitFullscreen,
} from "@/hooks/useFullscreen";

const key = (value: string, extra: Partial<KeyboardEvent> = {}) => ({
  key: value,
  defaultPrevented: false,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...extra,
});

describe("viewer/fullscreen Escape ownership", () => {
  it.each([false, true])(
    "defers canvas Escape in fullscreen (native=%s), keeping selection untouched",
    native => {
      const event = key("Escape");
      expect(viewerKeyAction(event, true)).toBeNull();
      expect(shouldExitFullscreen(event, true, native, false)).toBe(!native);
    }
  );
  it("clears selection only outside fullscreen", () => {
    expect(viewerKeyAction(key("Escape"), false)).toBe("clear");
    expect(shouldExitFullscreen(key("Escape"), false, false, false)).toBe(
      false
    );
  });
  it("lets dialogs/menus and default-prevented editor cancellation win before fullscreen exit", () => {
    expect(shouldExitFullscreen(key("Escape"), true, false, true)).toBe(false);
    expect(
      shouldExitFullscreen(
        key("Escape", { defaultPrevented: true }),
        true,
        false,
        false
      )
    ).toBe(false);
    expect(
      viewerKeyAction(key("Escape", { defaultPrevented: true }), false)
    ).toBeNull();
    expect(shouldExitFullscreen(key("Enter"), true, false, false)).toBe(false);
  });
  it("uses the active containing panel, not another fullscreen panel on the page", () => {
    const selectors: string[] = [];
    const target = (inside: boolean) =>
      ({
        closest: (selector: string) => {
          selectors.push(selector);
          return inside ? {} : null;
        },
      }) as unknown as Element;
    expect(isInFullscreenPanel(target(true))).toBe(true);
    expect(isInFullscreenPanel(target(false))).toBe(false);
    expect(selectors).toEqual([".ks-fs", ".ks-fs"]);
  });
  it("keeps plain F as Fit and leaves Shift+F to the shared hook", () => {
    for (const fullscreen of [false, true]) {
      expect(viewerKeyAction(key("f"), fullscreen)).toBe("fit");
      expect(
        viewerKeyAction(key("F", { shiftKey: true }), fullscreen)
      ).toBeNull();
    }
    expect(parseHotkey("shift+f")).toEqual({ key: "f", shift: true });
    expect(parseHotkey("f")).toEqual({ key: "f", shift: false });
  });
  it.each(["ctrlKey", "altKey", "metaKey"] as const)(
    "does not steal browser shortcuts with %s",
    modifier => {
      expect(viewerKeyAction(key("f", { [modifier]: true }), false)).toBeNull();
    }
  );
  it.each([
    ["t", "top"],
    ["a", "3d"],
    ["+", "zoomIn"],
    ["=", "zoomIn"],
    ["-", "zoomOut"],
    ["_", "zoomOut"],
    ["q", null],
  ] as const)("preserves %s action", (value, action) => {
    expect(viewerKeyAction(key(value), false)).toBe(action);
  });
});
