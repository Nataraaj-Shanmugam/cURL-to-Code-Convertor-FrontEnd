import type { CSSProperties } from "react";
import { HOW_IT_WORKS_STEPS } from "@/components/features/home/HowItWorks";

/**
 * Sample B, connected pipeline: the four steps sit on one line, and a light travels along it from the cURL to the
 * test, pausing at each step while that card lights up, so the request is seen moving through the tool. Across on
 * wide screens; on phones and tablets the line runs down the left side. With reduced motion the light is hidden
 * and the cards stay still.
 */
export default function HowItWorksPipeline({ labelledBy }: { labelledBy: string }) {
  return (
    <div className="relative">
      {/* Across (xl): from the first number to the last. */}
      <div
        aria-hidden="true"
        className="absolute left-[12.5%] right-[12.5%] top-[1.05rem] hidden h-0.5 rounded-full bg-gradient-to-r from-primary/25 via-primary/45 to-primary/25 xl:block"
      >
        <span className="hiw-dot-x absolute -top-[5px] -ml-1.5 h-3 w-3 rounded-full bg-primary shadow-[0_0_0_6px_hsl(var(--primary)/0.18)]" />
      </div>
      {/* Down (below xl): along the left edge of the column. */}
      <div
        aria-hidden="true"
        className="absolute bottom-10 left-[1.05rem] top-4 w-0.5 rounded-full bg-gradient-to-b from-primary/25 via-primary/45 to-primary/25 xl:hidden"
      >
        <span className="hiw-dot-y absolute -left-[5px] -mt-1.5 h-3 w-3 rounded-full bg-primary shadow-[0_0_0_6px_hsl(var(--primary)/0.18)]" />
      </div>
      <ol
        role="list"
        aria-labelledby={labelledBy}
        className="relative mx-auto grid max-w-6xl gap-6 pl-10 xl:grid-cols-4 xl:pl-0"
      >
        {HOW_IT_WORKS_STEPS.map((step, index) => {
          const Icon = step.icon;
          const Picture = step.picture;
          return (
            <li
              key={step.text}
              className="relative flex flex-col xl:items-center"
              style={{ "--i": index } as CSSProperties}
            >
              <span
                aria-hidden="true"
                className="absolute -left-10 top-0 flex h-[2.1rem] w-[2.1rem] items-center justify-center rounded-full border-2 border-primary/40 bg-card font-mono text-sm font-semibold text-primary xl:static"
              >
                {index + 1}
              </span>
              <div className="hiw-glow mt-0 flex w-full flex-1 flex-col rounded-xl border border-border bg-card p-4 shadow-sm sm:p-5 xl:mt-5">
                <div className="flex items-center gap-2">
                  <Icon aria-hidden="true" className="h-4 w-4 text-primary/70" />
                  <h3 className="text-sm font-semibold">{step.text}</h3>
                </div>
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
