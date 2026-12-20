import { useCallback, useEffect, useRef, useState } from "react";
import { prefersReducedMotion } from "@/components/ui/fade-in-section";

/**
 * SAMPLES: a turning position for a ring of `count` steps. `pos` only ever counts up or down, so each step's angle
 * ((i - pos) * 360 / count) changes smoothly and the ring always turns the short way. It turns by itself every
 * `ms` while on screen, unless paused (hover, focus, the Pause button) or the reader asked for less motion.
 */
export function useStepRotation(count: number, ms = 3800) {
  const [pos, setPos] = useState(0);
  const [paused, setPaused] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [visible, setVisible] = useState(false);
  const [reduced] = useState(prefersReducedMotion);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([entry]) => setVisible(entry?.isIntersecting ?? false), {
      threshold: 0.35,
    });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const running = !paused && !hovered && visible && !reduced;
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setPos((p) => p + 1), ms);
    return () => clearInterval(t);
  }, [running, ms]);

  const active = ((pos % count) + count) % count;
  const next = useCallback(() => setPos((p) => p + 1), []);
  const prev = useCallback(() => setPos((p) => p - 1), []);
  // Go to a step the short way round.
  const goTo = useCallback(
    (i: number) =>
      setPos((p) => {
        const cur = ((p % count) + count) % count;
        let d = i - cur;
        if (d > count / 2) d -= count;
        if (d < -count / 2) d += count;
        return p + d;
      }),
    [count]
  );

  return { ref, pos, active, next, prev, goTo, paused, setPaused, setHovered, reduced, running };
}
