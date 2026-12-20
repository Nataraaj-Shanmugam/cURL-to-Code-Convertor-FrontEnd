import { useCallback, useEffect, useRef, useState } from "react";
import { prefersReducedMotion } from "@/components/ui/fade-in-section";

/**
 * A turning position for a ring of `count` steps. `pos` only ever counts up or down, so each step's angle
 * ((i - pos) * 360 / count) changes smoothly and the ring always turns the short way. It turns by itself every
 * `ms` while on screen, unless paused: by the Pause button, a mouse resting on the front card or the controls, or
 * keyboard focus inside the ring (kept apart, so one doesn't cancel the other). A mouse click or a tap also focuses
 * a button, so only focus the browser shows as keyboard focus (:focus-visible) pauses it. With less motion asked for, it
 * never turns by itself; that setting is followed live.
 */
export function useStepRotation(count: number, ms: number) {
  const [pos, setPos] = useState(0);
  const [paused, setPaused] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [visible, setVisible] = useState(false);
  const [reduced, setReduced] = useState(prefersReducedMotion);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      ([entry]) =>
        setVisible(!!entry && entry.isIntersecting && (entry.intersectionRatio ?? 1) >= 0.35),
      {
        threshold: 0.35,
      }
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    const mq = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (!mq) return;
    const onChange = () => {
      setReduced(mq.matches);
      // Turning reduced motion on removes the Pause button, which may have had focus.
      if (mq.matches) setFocused(false);
    };
    if (mq.addEventListener) {
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    }
    // Safari before 14.
    mq.addListener?.(onChange);
    return () => mq.removeListener?.(onChange);
  }, []);

  const running = !paused && !hovered && !focused && visible && !reduced;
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

  // Hover pauses only for a real mouse: a tap sends a mouse-like enter with no leave until the next tap elsewhere.
  // `when` lets a card pause only while it is the front one; leaving always counts.
  const hoverProps = (when = true) => ({
    onPointerEnter: (e: { pointerType: string }) => {
      if (when && e.pointerType === "mouse") setHovered(true);
    },
    // A card that turned to the front under a resting cursor counts as soon as the mouse moves.
    onPointerMove: (e: { pointerType: string }) => {
      if (when && e.pointerType === "mouse") setHovered(true);
    },
    onPointerLeave: (e: { pointerType: string }) => {
      if (e.pointerType === "mouse") setHovered(false);
    },
  });
  // Keyboard focus inside the ring pauses it; moving focus between its own buttons doesn't count as leaving.
  const focusProps = {
    onFocus: (e: { target: EventTarget }) => {
      let keyboard = true;
      try {
        keyboard = (e.target as Element).matches(":focus-visible");
      } catch {
        // A browser without :focus-visible: treat focus as keyboard focus.
      }
      setFocused(keyboard);
    },
    onBlur: (e: { currentTarget: Element; relatedTarget: EventTarget | null }) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocused(false);
    },
  };

  // Play wins: pressing it clears a focus pause, so the ring turns once the mouse moves away.
  const setPausedAndClear = useCallback((p: boolean) => {
    setPaused(p);
    if (!p) setFocused(false);
  }, []);

  // Stepping with the arrow keys is reading with the keyboard: hold still, even if the focus came from a click.
  const holdForKeyboard = useCallback(() => setFocused(true), []);

  return {
    holdForKeyboard,
    ref,
    pos,
    active,
    next,
    prev,
    goTo,
    paused,
    setPaused: setPausedAndClear,
    reduced,
    hoverProps,
    focusProps,
  };
}
