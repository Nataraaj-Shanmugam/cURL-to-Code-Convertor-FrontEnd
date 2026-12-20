import { useEffect, useRef, useState, type CSSProperties } from "react";
import { HOW_IT_WORKS_STEPS } from "@/components/features/home/HowItWorks";

/**
 * Sample C, one stage that changes as you scroll: on wide screens the steps run down the left as a rail, and a
 * single large window on the right stays in view and shows the step you're reading, changing from the cURL to the
 * request, the options and the test. The rail's line fills as you go. Phones and tablets show each step's window
 * under its text instead, with no sticky stage. With reduced motion the window swaps without a fade.
 */
export default function HowItWorksStage({ labelledBy }: { labelledBy: string }) {
  const [active, setActive] = useState(0);
  const stepRefs = useRef<(HTMLLIElement | null)[]>([]);

  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    // The step crossing the middle of the screen is the one being read.
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const step = (entry.target as HTMLElement | undefined)?.dataset?.step;
          if (entry.isIntersecting && step !== undefined) setActive(Number(step));
        }
      },
      { rootMargin: "-45% 0px -45% 0px" }
    );
    stepRefs.current.forEach((el) => el && observer.observe(el));
    return () => observer.disconnect();
  }, []);

  const last = HOW_IT_WORKS_STEPS.length - 1;
  return (
    <div className="mx-auto grid max-w-5xl gap-8 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] lg:gap-14">
      <ol role="list" aria-labelledby={labelledBy} className="relative space-y-8 lg:space-y-0">
        {/* The rail and how far along it the reader is (wide screens). */}
        <span
          aria-hidden="true"
          className="absolute bottom-[19vh] left-[0.95rem] top-[19vh] hidden w-0.5 rounded-full bg-border lg:block"
        />
        <span
          aria-hidden="true"
          className="absolute left-[0.95rem] top-[19vh] hidden w-0.5 rounded-full bg-primary transition-[height] duration-500 lg:block"
          style={{ height: `calc((100% - 38vh) * ${active / last})` }}
        />
        {HOW_IT_WORKS_STEPS.map((step, index) => {
          const Icon = step.icon;
          const Picture = step.picture;
          const on = index === active;
          return (
            <li
              key={step.text}
              ref={(el) => {
                stepRefs.current[index] = el;
              }}
              data-step={index}
              className="relative pl-12 lg:flex lg:min-h-[38vh] lg:items-center"
            >
              <span
                aria-hidden="true"
                className={`absolute left-0 top-0 flex h-8 w-8 items-center justify-center rounded-full border-2 font-mono text-sm font-semibold transition-colors duration-300 lg:top-1/2 lg:-translate-y-1/2 ${
                  on
                    ? "border-primary bg-primary text-primary-foreground shadow-md shadow-primary/30"
                    : "border-primary/30 bg-card text-primary"
                }`}
              >
                {index + 1}
              </span>
              <div className="w-full">
                <div className="flex items-center gap-2">
                  <Icon aria-hidden="true" className="h-4 w-4 text-primary/70" />
                  <h3
                    className={`text-base font-semibold transition-colors duration-300 ${on ? "text-foreground" : "lg:text-muted-foreground"}`}
                  >
                    {step.text}
                  </h3>
                </div>
                <p className="mt-1 text-sm text-muted-foreground">{step.detail}</p>
                {/* Below lg the stage isn't used: each step shows its own window. */}
                <div className="mt-4 lg:hidden">
                  <Picture />
                </div>
              </div>
            </li>
          );
        })}
      </ol>
      <div className="hidden lg:block">
        <div className="sticky top-28">
          <div className="relative rounded-2xl border border-border bg-card p-5 shadow-[0_28px_56px_-28px_hsl(var(--primary)/0.45)]">
            <div className="mb-3 flex items-center justify-between">
              <span className="font-mono text-xs font-semibold text-primary">
                Step {active + 1} of {last + 1}
              </span>
              <div aria-hidden="true" className="flex gap-1.5">
                {HOW_IT_WORKS_STEPS.map((s, i) => (
                  <span
                    key={s.text}
                    className={`h-1.5 rounded-full transition-all duration-300 ${i === active ? "w-6 bg-primary" : "w-1.5 bg-border"}`}
                  />
                ))}
              </div>
            </div>
            {/* All four windows stacked in one place; the active one fades in. Larger than in the steps. */}
            <div className="relative h-[13.5rem] [zoom:1.3]">
              {HOW_IT_WORKS_STEPS.map((step, i) => {
                const Picture = step.picture;
                return (
                  <div
                    key={step.text}
                    aria-hidden={i !== active}
                    className={`absolute inset-x-0 top-0 transition-all duration-500 ${
                      i === active
                        ? "translate-y-0 opacity-100"
                        : "pointer-events-none translate-y-2 opacity-0"
                    }`}
                    style={{ "--i": i } as CSSProperties}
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
  );
}
