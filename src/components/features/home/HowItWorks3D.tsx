import type { CSSProperties } from "react";
import type { LucideIcon } from "lucide-react";
import { ChevronRight } from "lucide-react";

export interface HowItWorksStep {
  icon: LucideIcon;
  text: string;
  detail: string;
}

/**
 * The four steps as a staircase of raised tiles: from lg up each tile sits a step higher than the one before,
 * tilted in perspective with a thicker edge underneath, and lifts flat when hovered. A glow walks up the
 * stairs one tile at a time (cycle-4); with reduced motion the first tile stays lit and nothing moves.
 * At md they tilt in a 2 x 2 grid; on phones they stack flat, so the text never sits at an angle there.
 * The step text stays in the page for screen readers; only the glow, edge and arrows are decorative.
 * role="list" keeps the list a list in Safari, which drops it under list-style: none.
 */
export default function HowItWorks3D({
  steps,
  labelledBy,
}: {
  steps: readonly HowItWorksStep[];
  /** The id of the section heading that names the list. */
  labelledBy: string;
}) {
  return (
    <ol
      role="list"
      aria-labelledby={labelledBy}
      className="mx-auto grid max-w-6xl gap-5 md:grid-cols-2 md:gap-6 lg:grid-cols-4 lg:pt-16"
    >
      {steps.map((step, index) => {
        const Icon = step.icon;
        const last = index === steps.length - 1;
        return (
          <li
            key={step.text}
            className="group relative lg:[transform:translateY(calc(var(--i)*-1rem))]"
            style={{ "--i": index } as CSSProperties}
          >
            <div className="relative h-full transition-transform duration-500 [transform-style:preserve-3d] md:[transform:perspective(1400px)_rotateX(14deg)_rotateY(-8deg)] md:group-hover:[transform:perspective(1400px)_rotateX(4deg)_rotateY(-2deg)_translateY(-6px)]">
              {/* The tile's thickness: a slab offset below and to the right. */}
              <div
                aria-hidden="true"
                className="absolute inset-0 translate-x-1.5 translate-y-2 rounded-xl border border-primary/20 bg-primary/15"
              />
              <div className="relative flex h-full flex-col rounded-xl border border-border bg-card p-5 shadow-lg">
                <span
                  aria-hidden="true"
                  className={`pointer-events-none absolute inset-0 rounded-xl ring-2 ring-primary shadow-[0_0_28px_hsl(var(--primary)/0.35)] animate-cycle-4 ${index === 0 ? "cycle-first" : ""}`}
                />
                <div className="mb-4 flex items-center gap-3">
                  <span className="relative flex h-11 w-11 items-center justify-center rounded-lg bg-primary/10 shadow-[inset_0_-3px_0_hsl(var(--primary)/0.25)]">
                    <Icon aria-hidden="true" className="h-5 w-5 text-primary" />
                  </span>
                  <span className="font-mono text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Step {index + 1}
                  </span>
                </div>
                <h3 className="mb-1 font-mono text-sm font-semibold">{step.text}</h3>
                <p className="font-sans text-xs text-muted-foreground">{step.detail}</p>
              </div>
            </div>
            {!last && (
              <ChevronRight
                aria-hidden="true"
                className="absolute -right-5 top-1/2 hidden h-4 w-4 -translate-y-1/2 text-primary/60 lg:block"
              />
            )}
          </li>
        );
      })}
    </ol>
  );
}
