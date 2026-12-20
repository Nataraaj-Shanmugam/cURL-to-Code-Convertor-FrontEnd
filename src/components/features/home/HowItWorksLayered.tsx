import type { CSSProperties } from "react";
import { HOW_IT_WORKS_STEPS } from "@/components/features/home/HowItWorks";

/**
 * Sample A, layered windows: each step is a soft, frosted card with two sheets behind it, so it reads as a small
 * stack of paper with real depth. On wide screens the four cards start as one deck and fan out into a row as the
 * section scrolls in (driven by FadeInSection's data-reveal), each tilted a little toward the next; hovering
 * lifts a card. Phones and tablets get the same layered cards in a column or a 2 x 2 grid. With reduced motion
 * the section is never "pending", so the row is simply there.
 */
export default function HowItWorksLayered({ labelledBy }: { labelledBy: string }) {
  return (
    <div className="relative">
      {/* A soft light behind the cards, so the frosted glass has something to sit on. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-[10%] top-1/4 h-1/2 rounded-full bg-primary/10 blur-3xl"
      />
      <ol
        role="list"
        aria-labelledby={labelledBy}
        className="hiw-deck relative mx-auto grid max-w-6xl gap-8 md:grid-cols-2 xl:grid-cols-4 xl:gap-6"
      >
        {HOW_IT_WORKS_STEPS.map((step, index) => {
          const Icon = step.icon;
          const Picture = step.picture;
          return (
            <li
              key={step.text}
              className="hiw-card group relative"
              style={{ "--i": index, zIndex: 4 - index } as CSSProperties}
            >
              <div
                aria-hidden="true"
                className="absolute inset-0 translate-x-2.5 translate-y-2.5 rounded-2xl border border-primary/15 bg-primary/5"
              />
              <div
                aria-hidden="true"
                className="absolute inset-0 translate-x-1 translate-y-1 rounded-2xl border border-border/70 bg-card/80"
              />
              <div className="relative flex h-full flex-col rounded-2xl border border-border/60 bg-card/85 p-4 shadow-[0_24px_48px_-24px_hsl(var(--primary)/0.45),0_2px_8px_-2px_hsl(var(--foreground)/0.08)] backdrop-blur-sm transition-transform duration-500 group-hover:-translate-y-2 sm:p-5 xl:[transform:perspective(1400px)_rotateY(-5deg)] xl:group-hover:[transform:perspective(1400px)_rotateY(0deg)_translateY(-8px)]">
                <div className="flex items-center gap-3">
                  <span
                    aria-hidden="true"
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-primary to-primary/70 font-mono text-sm font-semibold text-primary-foreground shadow-md shadow-primary/30"
                  >
                    {index + 1}
                  </span>
                  <Icon aria-hidden="true" className="h-4 w-4 text-primary/70" />
                </div>
                <h3 className="mt-3 text-sm font-semibold">{step.text}</h3>
                <p className="mt-1 text-sm text-muted-foreground">{step.detail}</p>
                <div className="mt-auto pt-4">
                  <Picture />
                </div>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
