import { ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";

/** Previous / step dots / next / pause for the How It Works ring. */
export function RingControls({
  count,
  active,
  labels,
  onPrev,
  onNext,
  onGo,
  paused,
  onPause,
  canAuto,
}: {
  count: number;
  active: number;
  labels: readonly string[];
  onPrev: () => void;
  onNext: () => void;
  onGo: (i: number) => void;
  paused: boolean;
  onPause: (p: boolean) => void;
  canAuto: boolean;
}) {
  const btn =
    "flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-border bg-card text-foreground shadow-sm hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
  return (
    // Fits 256px (the How It Works box on a 320px phone): narrower dots and gaps below 640px.
    <div className="flex items-center justify-center gap-1.5 sm:gap-3">
      <button type="button" className={btn} onClick={onPrev} aria-label="Previous step">
        <ChevronLeft className="h-4 w-4" aria-hidden="true" />
      </button>
      <div className="flex items-center sm:gap-2">
        {Array.from({ length: count }, (_, i) => (
          <button
            key={i}
            type="button"
            onClick={() => onGo(i)}
            aria-label={`Show step ${i + 1}: ${labels[i]}`}
            aria-current={i === active ? "step" : undefined}
            className="flex h-10 w-7 shrink-0 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:w-10"
          >
            <span
              className={`block h-2 rounded-full transition-all duration-300 ${i === active ? "w-6 bg-primary" : "w-2 bg-muted-foreground/80"}`}
            />
          </button>
        ))}
      </div>
      <button type="button" className={btn} onClick={onNext} aria-label="Next step">
        <ChevronRight className="h-4 w-4" aria-hidden="true" />
      </button>
      {canAuto && (
        <button
          type="button"
          className={btn}
          onClick={() => onPause(!paused)}
          aria-label={paused ? "Turn the steps automatically" : "Stop turning the steps"}
        >
          {paused ? (
            <Play className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Pause className="h-4 w-4" aria-hidden="true" />
          )}
        </button>
      )}
    </div>
  );
}
