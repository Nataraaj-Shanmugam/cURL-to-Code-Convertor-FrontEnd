import { SUITE_ITEMS } from "./SuiteScenes";

/** A line of moving dots from one station to the next: across on wide screens, down on narrow ones. */
function Flow() {
  return (
    <li aria-hidden="true" className="flex items-center justify-center md:pt-24">
      <div className="h-10 w-1 rounded-full bg-[radial-gradient(circle,hsl(var(--primary))_1.5px,transparent_2px)] bg-[size:4px_12px] animate-flow-dots-y md:hidden" />
      <div className="hidden h-1 w-12 rounded-full bg-[radial-gradient(circle,hsl(var(--primary))_1.5px,transparent_2px)] bg-[size:12px_4px] animate-flow-dots md:block lg:w-20" />
    </li>
  );
}

/**
 * Built for whole API suites: one stage (seen from slightly above on wide screens; flat on phones, where it is one
 * tall column), with three pictures standing on a lit floor
 * in the order the work goes (many requests, then the language, then one download) and dots flowing from one to
 * the next. Each station has its caption under it. The pictures are decorative and hidden from assistive
 * technology; the captions carry the meaning, and the dots between stations are hidden too.
 */
export default function Showcase3D() {
  return (
    <div className="mx-auto max-w-5xl [perspective:1400px]">
      <div
        data-testid="suites-stage"
        className="relative overflow-hidden rounded-3xl border bg-card shadow-2xl shadow-primary/10 [perspective:900px] md:[transform:rotateX(10deg)]"
      >
        {/* The floor: a grid in perspective under a soft light */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_50%_40%,hsl(var(--primary)/0.14),transparent_60%)]"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-[-20%] bottom-0 h-2/3 origin-bottom bg-[linear-gradient(hsl(var(--primary)/0.10)_1px,transparent_1px),linear-gradient(90deg,hsl(var(--primary)/0.10)_1px,transparent_1px)] bg-[size:32px_32px] [mask-image:linear-gradient(to_top,black,transparent)] [transform:rotateX(64deg)]"
        />
        <ol className="relative grid gap-2 px-6 py-10 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto_minmax(0,1fr)] md:gap-0 md:px-8">
          {SUITE_ITEMS.flatMap(({ kicker, title, text, Picture }, i) => [
            ...(i > 0 ? [<Flow key={`flow-${title}`} />] : []),
            <li key={title} className="flex flex-col items-center text-center">
              <div
                aria-hidden="true"
                className="relative flex h-48 w-full items-center justify-center [perspective:700px] md:scale-[0.8] lg:scale-100"
              >
                <div className="absolute bottom-2 left-1/2 h-5 w-40 -translate-x-1/2 rounded-[50%] bg-primary/15 blur-md" />
                <Picture />
              </div>
              <p className="mt-2 font-mono text-[11px] font-semibold uppercase tracking-wider text-primary">
                {kicker}
              </p>
              <h3 className="mb-2 mt-1 text-lg font-semibold text-foreground">{title}</h3>
              <p className="max-w-[17rem] text-sm leading-relaxed text-muted-foreground font-sans">
                {text}
              </p>
            </li>,
          ])}
        </ol>
      </div>
    </div>
  );
}
