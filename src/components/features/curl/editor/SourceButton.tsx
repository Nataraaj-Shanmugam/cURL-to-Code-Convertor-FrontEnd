import { Braces } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useEditorContext } from "./EditorContext";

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
export function SourceChip({ path }: { path: string; value: unknown }) {
  const { openSource, sourceOf } = useEditorContext();
  const text = sourceOf?.(path);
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
