import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Database,
  KeyRound,
  AlertTriangle,
} from "lucide-react";
import { READY_TITLES, type ReadyKind, type ReadyLine } from "@/lib/design/ready";

const LOOK: Record<ReadyKind, { icon: typeof KeyRound; color: string }> = {
  stops: { icon: AlertCircle, color: "text-destructive" },
  supply: { icon: KeyRound, color: "text-primary" },
  weak: { icon: AlertTriangle, color: "text-amber-700 dark:text-amber-300" },
  data: { icon: Database, color: "text-muted-foreground" },
};
const ORDER = Object.keys(LOOK) as ReadyKind[];

/** The list of what is still needed, worst first. A line with a place to fix is a button that goes there. */
export default function ReadyLines({
  lines,
  onGo,
}: {
  lines: readonly ReadyLine[];
  onGo: (at: NonNullable<ReadyLine["at"]>) => void;
}) {
  if (!lines.length)
    return (
      <p className="flex items-center gap-2 text-sm">
        <CheckCircle2 className="h-4 w-4 text-success" aria-hidden="true" />
        Nothing is missing.
      </p>
    );
  return (
    <div className="space-y-3">
      {ORDER.map((kind) => {
        const own = lines.filter((l) => l.kind === kind);
        if (!own.length) return null;
        const { icon: Icon, color } = LOOK[kind];
        return (
          <section key={kind} aria-label={READY_TITLES[kind]}>
            <h3 className={`mb-1 flex items-center gap-1.5 text-xs font-semibold ${color}`}>
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              {READY_TITLES[kind]}
            </h3>
            <ul className="divide-y rounded-lg border bg-card text-sm shadow-sm">
              {own.map((line, i) => (
                <li key={i}>
                  {line.at ? (
                    <button
                      type="button"
                      onClick={() => onGo(line.at!)}
                      className="group flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    >
                      <span className="min-w-0 flex-1 break-words">{line.text}</span>
                      <ArrowRight
                        className="h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
                        aria-hidden="true"
                      />
                    </button>
                  ) : (
                    <p className="break-words px-3 py-1.5">{line.text}</p>
                  )}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
