import { describe, expect, it } from "vitest";
import { MotionResolution, MotionWindow } from "./resolution";

describe("adaptive motion resolution", () => {
  it("switches once on start, once on settle, and caps the crisp frame at DPR 2", () => {
    const ratios: number[] = [];
    const resolution = new MotionResolution(ratio => ratios.push(ratio));
    resolution.setDeviceRatio(3);
    for (let i = 0; i < 100; i++) resolution.setMoving(true);
    for (let i = 0; i < 100; i++) resolution.setMoving(false);
    expect(ratios).toEqual([2, 1.25, 2]);
  });
  it("does not allocate a new drawing buffer at low DPR", () => {
    const ratios: number[] = [];
    const resolution = new MotionResolution(ratio => ratios.push(ratio));
    resolution.setDeviceRatio(1);
    resolution.setMoving(true);
    resolution.setMoving(false);
    expect(ratios).toEqual([1]);
  });
  it("applies DPR changes while moving without restoring full resolution prematurely", () => {
    const ratios: number[] = [];
    const resolution = new MotionResolution(ratio => ratios.push(ratio));
    resolution.setDeviceRatio(1.5);
    resolution.setMoving(true);
    resolution.setDeviceRatio(2);
    resolution.setMoving(false);
    expect(ratios).toEqual([1.5, 1.25, 2]);
  });
});

it("coalesces a wheel burst into one low-DPR interval and one final crisp frame", () => {
  const ratios: number[] = [];
  const resolution = new MotionResolution(ratio => ratios.push(ratio));
  const motion = new MotionWindow();
  resolution.setDeviceRatio(2);
  for (const [time, moving] of [
    [0, true],
    [16, false],
    [40, true],
    [56, false],
    [80, true],
    [96, false],
    [200, false],
  ] as const) {
    resolution.setMoving(motion.sample(moving, time).moving);
  }
  expect(ratios).toEqual([2, 1.25, 2]);
  expect(motion.sample(false, 201)).toEqual({
    moving: false,
    settleAfter: null,
  });
});
it("does not schedule a quiet timer for the initial static frame", () => {
  expect(new MotionWindow().sample(false, 0)).toEqual({
    moving: false,
    settleAfter: null,
  });
});
