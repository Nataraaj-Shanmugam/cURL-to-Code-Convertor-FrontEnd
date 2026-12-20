import type { CSSProperties } from "react";
import { HOW_IT_WORKS_STEPS } from "@/components/features/home/HowItWorks";
import { useStepRotation } from "@/components/features/home/useStepRotation";
import { RingControls } from "@/components/features/home/RingControls";

const N = HOW_IT_WORKS_STEPS.length;

/**
 * How It Works as a 3D ring: the four step windows stand on a circle seen slightly from above, the current step at
 * the front and the others turning away into depth (smaller and behind, by perspective; every card stays fully
 * opaque so its text keeps its contrast). The ring turns to the next step every few
 * seconds while on screen; hovering or focusing it, or the Pause button, stops it, and the arrows and dots turn it
 * by hand (Left and Right arrow keys too). Every card keeps facing you, so its text stays readable. A smaller ring
 * on phones; with reduced motion it doesn't turn by itself and moves without animation.
 */
/** How long each step stays at the front while the ring turns by itself; each turn takes 0.7 s. */
export const RING_MS = 2500;

export default function HowItWorksRing({ labelledBy }: { labelledBy: string }) {
  const {
    ref,
    pos,
    active,
    next,
    prev,
    goTo,
    paused,
    setPaused,
    reduced,
    hoverProps,
    focusProps,
    holdForKeyboard,
  } = useStepRotation(N, RING_MS);

  return (
    <div
      ref={ref}
      className="relative [--r:6.5rem] [--w:15rem] sm:[--w:17rem] md:[--r:10rem] md:[--w:18rem] lg:[--r:16rem] lg:[--w:18rem] xl:[--r:19rem] xl:[--w:18.5rem]"
      {...focusProps}
      onKeyDown={(e) => {
        if (e.altKey || e.ctrlKey || e.metaKey) return;
        if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
          holdForKeyboard();
          if (e.key === "ArrowRight") next();
          else prev();
        }
      }}
    >
      {/* Floor: a soft ellipse under the ring, so it reads as standing on something. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-[19rem] h-24 w-[min(46rem,92%)] -translate-x-1/2 rounded-[50%] bg-primary/10 blur-2xl md:top-[21.5rem]"
      />
      {/* Clipped at the sides so the side cards peek in on small screens instead of widening the page. */}
      {/* The extra height below the cards leaves room for the front card's shadow. */}
      <div className="relative h-[28rem] overflow-hidden [perspective:1400px] md:h-[30rem]">
        <ol
          role="list"
          aria-labelledby={labelledBy}
          className="absolute inset-0 [transform-style:preserve-3d] [transform:translateZ(calc(var(--r)*-0.9781476))_rotateX(-12deg)]"
        >
          {HOW_IT_WORKS_STEPS.map((step, i) => {
            const Icon = step.icon;
            const Picture = step.picture;
            const angle = (i - pos) * (360 / N);
            const front = i === active;
            return (
              <li
                key={step.text}
                {...hoverProps(front)}
                aria-current={front ? "step" : undefined}
                className="absolute left-1/2 top-16 w-[var(--w)] [margin-left:calc(var(--w)*-0.5)] transition-transform duration-700 ease-[cubic-bezier(0.22,1,0.36,1)]"
                style={
                  {
                    transform: `rotateY(${angle}deg) translateZ(var(--r)) rotateY(${-angle}deg) rotateX(12deg)`,
                  } as CSSProperties
                }
              >
                <div
                  className={`flex flex-col rounded-2xl border bg-card p-4 transition-shadow duration-700 ${
                    front
                      ? "border-primary/50 shadow-[0_30px_60px_-28px_hsl(var(--primary)/0.55),0_0_0_4px_hsl(var(--primary)/0.08)]"
                      : "border-border shadow-[0_18px_40px_-26px_hsl(var(--foreground)/0.35)]"
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <span
                      aria-hidden="true"
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full font-mono text-xs font-semibold ${
                        front ? "bg-primary text-primary-foreground" : "bg-primary/10 text-primary"
                      }`}
                    >
                      {i + 1}
                    </span>
                    <Icon aria-hidden="true" className="h-4 w-4 text-primary/70" />
                    <h3 className="text-sm font-semibold leading-tight">{step.text}</h3>
                  </div>
                  <p className="mt-1.5 text-sm text-muted-foreground">{step.detail}</p>
                  {/* 90% under 640px, where the card is 15rem, so the longest code line still fits its window. */}
                  <div className="mt-3 max-sm:[zoom:0.9]">
                    <Picture />
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      </div>
      <div className="mx-auto mt-2 w-fit" {...hoverProps()}>
        <RingControls
          count={N}
          active={active}
          labels={HOW_IT_WORKS_STEPS.map((s) => s.text)}
          onPrev={prev}
          onNext={next}
          onGo={goTo}
          paused={paused}
          onPause={setPaused}
          canAuto={!reduced}
        />
      </div>
    </div>
  );
}
