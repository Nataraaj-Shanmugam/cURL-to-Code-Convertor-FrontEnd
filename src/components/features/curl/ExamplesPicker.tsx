import { Layers } from "lucide-react";
import { MethodBadge } from "@/components/ui/method-badge";
import { cn } from "@/lib/utils";
import { EXAMPLE_CURLS } from "@/constants/curl";

interface ExamplesPickerProps {
  /** Called with the full cURL text of the example the person chose. */
  onUse: (curl: string) => void;
  /** Opens a finished suite: sign in, create, read and delete, with cases, checks and a flow. */
  onOpenSuite?: () => void;
  /** Examples already in the input boxes, untouched; their chips show as chosen. */
  loadedCurls?: readonly string[];
}

/**
 * Examples as one row of chips: method and name. A tap puts the command in the input, where the
 * whole command can be read, so there is no separate preview. Tapping another chip while an
 * untouched example is in the input swaps it (the playground decides where an example goes).
 */
export default function ExamplesPicker({
  onUse,
  onOpenSuite,
  loadedCurls = [],
}: ExamplesPickerProps) {
  return (
    <ul aria-label="Example commands" className="flex flex-wrap gap-2">
      {EXAMPLE_CURLS.map((item) => {
        const chosen = loadedCurls.includes(item.curl);
        return (
          <li key={item.label}>
            <button
              type="button"
              onClick={() => onUse(item.curl)}
              aria-pressed={chosen}
              title={item.curl}
              className={cn(
                "inline-flex items-center gap-2 rounded-full border border-border bg-card py-1 pl-1 pr-3 text-xs font-medium text-foreground transition-colors",
                "hover:border-primary/50 hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                chosen && "border-primary bg-primary/10 text-primary"
              )}
            >
              <MethodBadge method={item.method} className="rounded-full" />
              {item.label}
            </button>
          </li>
        );
      })}
      {onOpenSuite && (
        <li>
          <button
            type="button"
            onClick={onOpenSuite}
            title="Four requests with data cases, checks and a flow, ready to generate"
            className="inline-flex items-center gap-2 rounded-full border border-primary/40 bg-gradient-to-r from-primary/15 to-card py-1 pl-2 pr-3 text-xs font-medium text-foreground shadow-sm transition-shadow hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Layers className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            Example suite
          </button>
        </li>
      )}
    </ul>
  );
}
