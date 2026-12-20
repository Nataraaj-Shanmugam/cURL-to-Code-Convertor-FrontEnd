import type { KeyboardEvent } from "react";
import { useId } from "react";
import { Pause, Play } from "lucide-react";
import { FEATURE_ITEMS } from "./featureItems";
import { useStepRotation } from "./useStepRotation";

/** How long each feature stays in the window while it moves on by itself. */
export const SPOTLIGHT_MS = 2000;

/**
 * Powerful Features: the features as tabs beside one window, tilted in 3D over a pane behind it, that shows the
 * chosen feature at work. It moves to the next feature by itself while on screen, and holds for a mouse resting
 * on the list or the window, keyboard focus, a picked feature, or Pause; with less motion asked for it never moves
 * by itself. The window is decorative; each feature's line under it carries the meaning.
 */
export default function FeaturesSpotlight({ labelledBy }: { labelledBy: string }) {
  const n = FEATURE_ITEMS.length;
  const { ref, active, goTo, paused, setPaused, reduced, hoverProps, focusProps, holdForKeyboard } =
    useStepRotation(n, SPOTLIGHT_MS);
  const id = useId();
  const current = FEATURE_ITEMS[active]!;
  const { Scene, icon: CurrentIcon } = current;

  const pick = (i: number) => {
    goTo(i);
    setPaused(true);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const moves: Record<string, number> = {
      ArrowDown: active + 1,
      ArrowRight: active + 1,
      ArrowUp: active - 1,
      ArrowLeft: active - 1,
      Home: 0,
      End: n - 1,
    };
    const to = moves[e.key];
    if (to === undefined) return;
    e.preventDefault();
    holdForKeyboard();
    const i = (to + n) % n;
    goTo(i);
    document.getElementById(`${id}-tab-${i}`)?.focus();
  };

  return (
    <div
      ref={ref}
      className="mx-auto grid max-w-5xl items-center gap-6 lg:grid-cols-[17rem_1fr] lg:gap-12"
      {...focusProps}
    >
      <div
        role="tablist"
        aria-labelledby={labelledBy}
        className="order-2 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:order-1 lg:grid-cols-1"
        onKeyDown={onKeyDown}
        {...hoverProps()}
      >
        {FEATURE_ITEMS.map(({ id: key, icon: Icon, title }, i) => {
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
              className={`flex min-h-11 items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition-colors duration-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background ${on ? "border-primary/50 bg-card shadow-md" : "border-transparent hover:border-border hover:bg-card/60"}`}
            >
              <span
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-colors duration-300 ${on ? "bg-primary text-primary-foreground" : "bg-primary/10 text-primary"}`}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
              </span>
              <span className="font-mono text-xs font-semibold leading-tight text-foreground sm:text-sm">
                {title}
              </span>
            </button>
          );
        })}
      </div>

      <div
        id={`${id}-panel`}
        role="tabpanel"
        aria-labelledby={`${id}-tab-${active}`}
        tabIndex={0}
        className="order-1 min-w-0 rounded-2xl lg:order-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
      >
        {/* The window, tilted over one pane behind it. Clipped on narrow screens so it never widens the page. */}
        <div
          aria-hidden="true"
          className="relative flex h-[17rem] items-center justify-center overflow-hidden px-3 [perspective:1400px] sm:h-[19rem] lg:overflow-visible"
          {...hoverProps()}
        >
          <div className="relative w-full max-w-[25rem] [transform-style:preserve-3d] [transform:rotateX(6deg)_rotateY(-12deg)]">
            <div className="absolute inset-0 rounded-2xl border border-border bg-card/60 [transform:translate3d(10px,-10px,-60px)] lg:[transform:translate3d(20px,-16px,-60px)]" />
            <div className="relative rounded-2xl border border-primary/30 bg-card p-5 pb-9 shadow-2xl [transform-style:preserve-3d]">
              <div className="mb-3 flex items-center gap-2 text-muted-foreground">
                <CurrentIcon className="h-4 w-4 text-primary" />
                <span className="font-mono text-xs font-semibold">{current.title}</span>
              </div>
              <div
                key={active}
                className="animate-scene-in [--lift:40px] [transform-style:preserve-3d]"
              >
                <Scene />
              </div>
            </div>
          </div>
        </div>

        <div className="mx-auto mt-3 flex max-w-xl items-start gap-3">
          {/* Every line sits in the same cell, so the cell keeps the longest one's height and nothing below moves. */}
          <div className="grid flex-1">
            {FEATURE_ITEMS.map((f, i) => (
              <p
                key={f.id}
                aria-hidden={i !== active || undefined}
                className={`text-center text-sm leading-relaxed text-muted-foreground [grid-area:1/1] sm:text-base ${i === active ? "" : "invisible"}`}
              >
                {f.line}
              </p>
            ))}
          </div>
          {!reduced && (
            <button
              type="button"
              onClick={() => setPaused(!paused)}
              aria-label={
                paused
                  ? "Move through the features automatically"
                  : "Stop moving through the features"
              }
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border bg-card text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            >
              {paused ? (
                <Play className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Pause className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
