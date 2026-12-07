import { createContext, useContext, useEffect, useLayoutEffect, useRef } from "react";
import { REDUCED_MOTION_T, loopTime, type Moment } from "./timeline";

// The dashboard's clock. Every part of a dashboard copy draws itself from one moment of haelith's 19-second
// timeline (src/lib/timeline.ts). This page has several copies, so the moment comes from a source given by the
// nearest <ClockProvider>:
//   - a LoopSource plays the whole loop for ever (the hero film); it pauses while it is off screen
//   - a RevealSource plays one stretch of the loop once, when its tile scrolls into view, then holds the last frame
// With prefers-reduced-motion a loop holds the finished dashboard (REDUCED_MOTION_T) and a reveal holds its end.

type Tick = (m: Moment) => void;

export interface ClockSource {
  /** the moment drawn last */
  current(): Moment;
  subscribe(tick: Tick): () => void;
}

export const momentAt = (tt: number): Moment => ({ tt, t: loopTime(tt) });

export const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/* one requestAnimationFrame for every running source (and the page's canvases) */
const frameSubscribers = new Set<(now: number) => void>();
let frameId = 0;
const frame = (now: number) => {
  frameId = requestAnimationFrame(frame);
  frameSubscribers.forEach((f) => f(now));
};
/** calls f every frame until the returned function is called */
export function onFrame(f: (now: number) => void) {
  frameSubscribers.add(f);
  if (frameSubscribers.size === 1) frameId = requestAnimationFrame(frame);
  return () => {
    frameSubscribers.delete(f);
    if (frameSubscribers.size === 0) cancelAnimationFrame(frameId);
  };
}

abstract class BaseSource implements ClockSource {
  protected ticks = new Set<Tick>();
  protected last: Moment;
  constructor(first: Moment) {
    this.last = first;
  }
  current() {
    return this.last;
  }
  protected emit(m: Moment) {
    this.last = m;
    this.ticks.forEach((tick) => tick(m));
  }
  subscribe(tick: Tick) {
    this.ticks.add(tick);
    this.changed();
    return () => {
      this.ticks.delete(tick);
      this.changed();
    };
  }
  /** called when subscribers come or go */
  protected changed() {}
}

/** The full loop, for ever. Time only advances while it is visible, so it picks up where it paused. */
export class LoopSource extends BaseSource {
  private visible = false;
  private stop: (() => void) | null = null;
  private tt = 0;
  private prev = 0;
  constructor() {
    super(momentAt(0));
  }
  setVisible(v: boolean) {
    this.visible = v;
    this.changed();
  }
  protected changed() {
    const run = this.ticks.size > 0 && this.visible;
    if (run && reducedMotion()) {
      this.emit(momentAt(REDUCED_MOTION_T));
      return;
    }
    if (run && !this.stop) {
      this.prev = performance.now();
      this.stop = onFrame((now) => {
        // a frame's timestamp can be a hair earlier than the last one: never step backwards
        this.tt += Math.max(0, now - this.prev) / 1000;
        this.prev = now;
        this.emit(momentAt(this.tt));
      });
    } else if (!run && this.stop) {
      this.stop();
      this.stop = null;
    }
  }
}

/** One stretch of the loop, [from, to] seconds, played once each time play() is called, `speed` times as fast as
 *  the loop. */
export class RevealSource extends BaseSource {
  private stop: (() => void) | null = null;
  constructor(
    private readonly from: number,
    private readonly to: number,
    private readonly speed = 1,
  ) {
    super(momentAt(from));
  }
  play() {
    this.stop?.();
    this.stop = null;
    if (reducedMotion()) {
      this.emit(momentAt(this.to));
      return;
    }
    const start = performance.now();
    this.stop = onFrame((now) => {
      const t = Math.min(this.to, this.from + (this.speed * Math.max(0, now - start)) / 1000);
      this.emit(momentAt(t));
      if (t >= this.to) {
        this.stop?.();
        this.stop = null;
      }
    });
  }
  /** back to the first frame, ready to play again */
  reset() {
    this.stop?.();
    this.stop = null;
    this.emit(momentAt(this.from));
  }
}

const ClockContext = createContext<ClockSource>(new LoopSource());
export const ClockProvider = ClockContext.Provider;
export const useClockSource = () => useContext(ClockContext);

/** Draws the source's current moment before the first paint, then calls tick with every new moment once running. */
export function useClock(tick: Tick, running: boolean) {
  const source = useClockSource();
  const tickRef = useRef(tick);
  useLayoutEffect(() => {
    tickRef.current = tick;
  });

  useLayoutEffect(() => {
    tickRef.current(source.current());
  }, [source]);

  useEffect(() => {
    if (!running) return;
    return source.subscribe((m) => tickRef.current(m));
  }, [running, source]);
}

/** Calls onChange(true / false) as el comes into and leaves the viewport (with a margin, so work starts just before). */
export function observeVisible(el: Element, onChange: (visible: boolean) => void, rootMargin = "120px 0px") {
  const io = new IntersectionObserver(([e]) => onChange(e.isIntersecting), { rootMargin });
  io.observe(el);
  return () => io.disconnect();
}
