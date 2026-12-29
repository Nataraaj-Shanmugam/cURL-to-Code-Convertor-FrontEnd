import { Braces } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useEditorContext, useValueSource } from "./EditorContext";

/** Why a value is hidden that no rule calls a secret. */
export const CHOSEN_REASON = "you made it a secret";

/** "Where this value comes from", on every value of a request in a suite. */
export default function SourceButton({
  path,
  label,
  className,
}: {
  path: string;
  label: string;
  className?: string;
}) {
  const { openSource } = useEditorContext();
  if (!openSource) return null;
  return (
    <Button
      variant="ghost"
      size="icon"
      className={className}
      onClick={() => openSource(path)}
      aria-label={`Source of ${label}`}
      title="Where the test gets this value"
    >
      <Braces className="h-3 w-3" aria-hidden="true" />
    </Button>
  );
}

/** Shown on a value that isn't written into the test as it is. */
export function SourceChip({ path }: { path: string }) {
  const { openSource } = useEditorContext();
  const text = useValueSource(path)?.text;
  if (!text) return null;
  return (
    <button
      type="button"
      onClick={() => openSource?.(path)}
      className="max-w-full truncate rounded border border-primary/30 bg-primary/10 px-1.5 py-0.5 text-xs text-primary hover:bg-primary/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {text}
    </button>
  );
}

/** On a value that was left out of a saved copy: the variable that holds it, or that it has to be typed again. */
export function RedactedBadge({ heldBy }: { heldBy: string | null | undefined }) {
  return heldBy ? (
    <span className="rounded border border-primary/30 bg-primary/10 px-1.5 py-0.5 text-xs text-primary">
      Read from {heldBy}
    </span>
  ) : (
    <span className="text-xs px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/40">
      Redacted: re-enter value
    </span>
  );
}
