// SAMPLE B (Powerful Features): the features as a list beside one large window, tilted in 3D over a stack of
// panes, that shows the chosen feature at work. It moves to the next feature by itself every few seconds while on
// screen, and stops for a resting mouse, keyboard focus, or once a feature is picked; reduced motion never moves it.
import type { KeyboardEvent } from "react";
import { useId } from "react";
import { FEATURE_ITEMS, tiltHandlers } from "./featureSamples";
import { useStepRotation } from "./useStepRotation";

export default function FeaturesSpotlight() {
  const n = FEATURE_ITEMS.length;
  const { ref, active, goTo, setPaused, paused, reduced, hoverProps, focusProps, holdForKeyboard } =
    useStepRotation(n, 4500);
  const id = useId();
  const current = FEATURE_ITEMS[active]!;
  const { Scene } = current;

  const pick = (i: number) => {
    goTo(i);
    setPaused(true);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    if (!step || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    holdForKeyboard();
    const i = (active + step + n) % n;
    goTo(i);
    document.getElementById(`${id}-tab-${i}`)?.focus();
  };

  return (
    <div
      ref={ref}
      className="mx-auto grid max-w-6xl items-center gap-8 lg:grid-cols-[20rem_1fr] lg:gap-10"
      {...hoverProps()}
      {...focusProps}
    >
      {/* The list: a tab per feature; the chosen one opens to show its line. */}
      <div
        role="tablist"
        aria-label="Features"
        aria-orientation="vertical"
        className="order-2 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:order-1 lg:grid-cols-1"
        onKeyDown={onKeyDown}
      >
        {FEATURE_ITEMS.map(({ id: key, icon: Icon, title, line }, i) => {
          const on = i === active;
          return (
            <button
              key={key}
              id={`${id}-tab-${i}`}
              type="button"
              role="tab"
              aria-selected={on}
              aria-controls={`${id}-panel`}
              tabIndex={on ? 0 : -1}
              onClick={() => pick(i)}
              className={`relative overflow-hidden rounded-xl border p-3 text-left transition-all duration-300 lg:px-4 ${on ? "border-primary/50 bg-card shadow-lg shadow-primary/10" : "border-transparent hover:border-border hover:bg-card/60"}`}
            >
              <span className="flex items-center gap-2.5">
                <span
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors ${on ? "bg-primary text-primary-foreground" : "bg-primary/10 text-primary"}`}
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </span>
                <span className="font-mono text-xs font-semibold text-foreground sm:text-sm">
                  {title}
                </span>
              </span>
              <span
                className={`hidden overflow-hidden text-sm leading-relaxed text-muted-foreground transition-[max-height,opacity,margin] duration-300 lg:block ${on ? "mt-2 max-h-32 opacity-100" : "max-h-0 opacity-0"}`}
              >
                {line}
              </span>
              {/* Time left on this feature while it moves by itself. */}
              {on && !paused && !reduced && (
                <span
                  key={active}
                  aria-hidden="true"
                  className="absolute bottom-0 left-0 h-0.5 w-full origin-left bg-primary/60 [animation:spot-progress_4.5s_linear_both]"
                />
              )}
            </button>
          );
        })}
      </div>

      {/* The window: tilted in 3D over two panes, leaning toward the mouse. */}
      <div className="order-1 lg:order-2">
        <div
          id={`${id}-panel`}
          role="tabpanel"
          aria-labelledby={`${id}-tab-${active}`}
          className="relative flex h-[19rem] items-center justify-center overflow-hidden px-2 [perspective:1500px] sm:h-[22rem] lg:overflow-visible"
          {...tiltHandlers(5)}
        >
          <span className="sr-only">
            {current.title}: {current.line}
          </span>
          <div
            aria-hidden="true"
            className="absolute bottom-3 left-1/2 h-8 w-3/4 -translate-x-1/2 rounded-[100%] bg-foreground/15 blur-2xl"
          />
          <div
            aria-hidden="true"
            className="relative w-full max-w-[26rem] transition-transform duration-500 ease-out [transform-style:preserve-3d] [transform:rotateX(calc(9deg+var(--rx,0deg)))_rotateY(calc(-16deg+var(--ry,0deg)))] motion-reduce:[transform:rotateX(9deg)_rotateY(-16deg)]"
          >
            <div className="absolute inset-0 rounded-2xl border border-border bg-card/50 [transform:translate3d(46px,-34px,-110px)]" />
            <div className="absolute inset-0 rounded-2xl border border-border bg-card/70 [transform:translate3d(23px,-17px,-55px)]" />
            <div className="relative rounded-2xl border border-primary/30 bg-gradient-to-b from-card to-muted/60 p-6 pb-10 shadow-2xl [transform-style:preserve-3d]">
              <div className="mb-4 flex items-center gap-2">
                <current.icon className="h-4 w-4 text-primary" />
                <span className="font-mono text-xs font-semibold">{current.title}</span>
              </div>
              <div
                key={active}
                className="animate-fade-up [--lift:52px] [transform-style:preserve-3d]"
              >
                <Scene />
              </div>
            </div>
          </div>
        </div>
        <p className="mx-auto mt-2 max-w-md text-center text-sm leading-relaxed text-muted-foreground lg:hidden">
          {current.line}
        </p>
      </div>
    </div>
  );
}
