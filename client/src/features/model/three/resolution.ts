/** State-only policy: no resize/allocation on every damping frame. */
export class MotionResolution {
  private full = 1;
  private current = 0;
  private moving = false;
  constructor(private setRatio: (ratio: number) => void) {}
  setDeviceRatio(ratio: number) {
    this.full = Math.min(2, ratio || 1);
    this.apply();
  }
  setMoving(moving: boolean) {
    this.moving = moving;
    this.apply();
  }
  private apply() {
    const ratio = this.moving ? Math.min(this.full, 1.25) : this.full;
    if (ratio !== this.current) {
      this.current = ratio;
      this.setRatio(ratio);
    }
  }
}

/** Wheel events form one motion interval until a short quiet period has elapsed. */
export class MotionWindow {
  private lastMotion = -Infinity;
  sample(inMotion: boolean, time: number) {
    if (inMotion) this.lastMotion = time;
    const remaining = Math.max(0, 120 - (time - this.lastMotion));
    return {
      moving: inMotion || remaining > 0,
      settleAfter: !inMotion && remaining > 0 ? remaining : null,
    };
  }
}
