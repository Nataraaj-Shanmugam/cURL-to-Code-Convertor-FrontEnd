import type { CSSProperties } from "react";
import { HOW_IT_WORKS_STEPS } from "@/components/features/home/HowItWorks";
import { useStepRotation } from "@/components/features/home/useStepRotation";
import { RingControls } from "@/components/features/home/RingControls";

const N = HOW_IT_WORKS_STEPS.length;

/**
 * Sample E, an orbit: a large window in the centre shows the current step's real output, and the four steps circle
 * it on a tilted orbit in 3D, the current one swinging round to the front while the others pass behind the window.
 * It turns by itself every few seconds while on screen (hover, focus or Pause stops it; arrows, dots and the Left
 * and Right keys turn it by hand). On phones the orbit is left out and the centre window with its controls remains;
 * with reduced motion it doesn't turn by itself and moves without animation.
 */
export default function HowItWorksOrbit({ labelledBy }: { labelledBy: string }) {
  const { ref, pos, active, next, prev, goTo, paused, setPaused, setHovered, reduced } =
    useStepRotation(N);
  const current = HOW_IT_WORKS_STEPS[active]!;

  return (
    <div
      ref={ref}
      className="relative"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setHovered(true)}
      onBlur={() => setHovered(false)}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight") next();
        if (e.key === "ArrowLeft") prev();
      }}
    >
      <div className="relative h-[24rem] overflow-hidden [perspective:1200px] md:h-[33rem] [--r:15rem] lg:[--r:20rem] xl:[--r:24rem]">
        {/* The centre of the stage; the hub and the orbit share one 3D space so cards pass behind the hub. */}
        <div className="absolute left-1/2 top-1/2 h-0 w-0 [transform-style:preserve-3d] md:top-[42%]">
          {/* The orbit plane, tilted back. */}
          <div className="absolute h-0 w-0 max-md:hidden [transform-style:preserve-3d] [transform:translateZ(calc(var(--r)*-0.5))_rotateX(64deg)]">
            <div
              aria-hidden="true"
              className="absolute left-[calc(var(--r)*-1)] top-[calc(var(--r)*-1)] h-[calc(var(--r)*2)] w-[calc(var(--r)*2)] rounded-full border-2 border-dashed border-primary/30 bg-[radial-gradient(closest-side,hsl(var(--primary)/0.10),transparent)]"
            />
          </div>
          <ol
            role="list"
            aria-labelledby={labelledBy}
            className="absolute h-0 w-0 [transform-style:preserve-3d] [transform:translateZ(calc(var(--r)*-0.5))_rotateX(64deg)]"
          >
            {HOW_IT_WORKS_STEPS.map((step, i) => {
              const Icon = step.icon;
              const angle = (i - pos) * (360 / N);
              const depth = (Math.cos((angle * Math.PI) / 180) + 1) / 2;
              const front = i === active;
              return (
                <li
                  key={step.text}
                  aria-current={front ? "step" : undefined}
                  className="absolute -ml-24 -mt-7 w-48 transition-[transform,opacity] duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] max-md:sr-only"
                  style={
                    {
                      transform: `rotateZ(${angle}deg) translateY(var(--r)) rotateZ(${-angle}deg) rotateX(-64deg)`,
                      opacity: 0.45 + depth * 0.55,
                    } as CSSProperties
                  }
                >
                  <div
                    className={`flex w-full items-center gap-2.5 rounded-xl border bg-card px-3 py-2.5 transition-shadow duration-700 ${
                      front
                        ? "border-primary/60 shadow-[0_18px_36px_-18px_hsl(var(--primary)/0.6)]"
                        : "border-border shadow-[0_10px_24px_-18px_hsl(var(--foreground)/0.35)]"
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full font-mono text-xs font-semibold ${
                        front ? "bg-primary text-primary-foreground" : "bg-primary/10 text-primary"
                      }`}
                    >
                      {i + 1}
                    </span>
                    <span className="min-w-0">
                      <span className="flex items-center gap-1.5">
                        <Icon aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-primary/70" />
                        <h3 className="truncate text-xs font-semibold">{step.text}</h3>
                      </span>
                    </span>
                  </div>
                </li>
              );
            })}
          </ol>
          {/* The hub: the current step's real output, in front of the orbit's centre. */}
          <div className="absolute w-[min(21rem,82vw)] -translate-x-1/2 -translate-y-1/2 lg:w-[23rem]">
            <div className="rounded-2xl border border-primary/30 bg-card p-4 shadow-[0_32px_64px_-30px_hsl(var(--primary)/0.55),0_0_0_6px_hsl(var(--primary)/0.06)]">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-xs font-semibold text-primary">
                  Step {active + 1} of {N}
                </span>
                <span className="truncate text-xs font-medium text-foreground">{current.text}</span>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">{current.detail}</p>
              <div className="relative mt-3 h-[12.6rem]">
                {HOW_IT_WORKS_STEPS.map((step, i) => {
                  const Picture = step.picture;
                  return (
                    <div
                      key={step.text}
                      aria-hidden={i !== active}
                      className={`absolute inset-x-0 top-0 transition-all duration-500 ${
                        i === active
                          ? "scale-100 opacity-100"
                          : "pointer-events-none scale-95 opacity-0"
                      }`}
                    >
                      <Picture />
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>
      <div className="mt-2">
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
