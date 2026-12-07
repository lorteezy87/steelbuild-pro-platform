import { useLayoutEffect, useMemo, useState, type RefObject } from "react";
import { RevealSource, observeVisible } from "../lib/clock";
import { useReady } from "./ready";

/** how far from the screen a dashboard part is mounted */
const NEAR_MARGIN = "600px 0px";

export interface RevealOptions {
  /** the stretch of haelith's 19-second timeline to play, seconds */
  play: readonly [number, number];
  /** how much faster than the loop it plays */
  speed?: number;
  /** how much of the element must be on screen before it plays (0–1) */
  threshold?: number;
}

// A piece of the dashboard that plays one stretch of its timeline each time it scrolls into view, then holds the last
// frame; off screen it rewinds. `near` says whether to mount it at all: each dashboard part is heavy (blurred glows,
// many layers), and a phone runs out of graphics memory with all of them mounted at once.
export function useReveal(ref: RefObject<HTMLElement | null>, { play, speed = 1, threshold = 0.45 }: RevealOptions) {
  const ready = useReady();
  const [from, to] = play;
  const source = useMemo(() => new RevealSource(from, to, speed), [from, to, speed]);
  const [near, setNear] = useState(false);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    return observeVisible(el, setNear, NEAR_MARGIN);
  }, [ref]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !ready) return;
    const io = new IntersectionObserver(([e]) => e.isIntersecting && source.play(), { threshold });
    io.observe(el);
    // rewind only once it has left completely
    const away = observeVisible(el, (visible) => !visible && source.reset(), "0px");
    return () => {
      io.disconnect();
      away();
    };
  }, [ready, source, threshold, ref]);

  return { source, near, ready };
}
