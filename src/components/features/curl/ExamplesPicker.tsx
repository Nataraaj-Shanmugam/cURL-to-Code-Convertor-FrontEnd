import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { MethodBadge } from "@/components/ui/method-badge";
import { cn } from "@/lib/utils";
import { EXAMPLE_CURLS } from "@/constants/curl";

interface ExamplesPickerProps {
  /** Called with the full cURL text of the example the person chose to use. */
  onUse: (curl: string) => void;
  /** The example already in the input, untouched; it is marked in the list and can't be used twice. */
  loadedCurl?: string | null;
}

/** Splits an example's URL into host and path, so the preview can show both on their own lines. */
function describeUrl(curl: string): { host: string; path: string } {
  const raw = /"(https?:\/\/[^"]+)"/.exec(curl)?.[1];
  if (!raw) return { host: "", path: "" };
  try {
    const url = new URL(raw);
    return { host: url.host, path: `${url.pathname}${url.search}` };
  } catch {
    return { host: "", path: raw };
  }
}

/** Shows the whole command with one flag per line; display only, the text that is used is unchanged. */
function formatForDisplay(curl: string): string {
  return curl.replace(/ (-[HdF]) /g, " \\\n  $1 ");
}

/**
 * Examples as a list with a preview: pick a sample on the left (stacked above the preview on small
 * screens), read the full command on the right, then use it.
 */
export default function ExamplesPicker({ onUse, loadedCurl = null }: ExamplesPickerProps) {
  const [selected, setSelected] = useState(0);
  const example = EXAMPLE_CURLS[selected] ?? EXAMPLE_CURLS[0];
  const { host, path } = describeUrl(example.curl);

  return (
    <div className="grid gap-4 md:grid-cols-[18rem_minmax(0,1fr)]">
      <ul
        aria-label="Example commands"
        className="max-h-80 overflow-y-auto rounded-lg border border-border bg-card md:max-h-none"
      >
        {EXAMPLE_CURLS.map((item, index) => (
          <li key={item.label} className="border-t border-border first:border-t-0">
            <button
              type="button"
              onClick={() => setSelected(index)}
              aria-current={index === selected ? "true" : undefined}
              className={cn(
                "flex w-full items-center gap-3 px-3.5 py-3 text-left text-sm transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                index === selected && "bg-accent font-semibold text-accent-foreground"
              )}
            >
              <MethodBadge method={item.method} className="w-16 shrink-0" />
              <span className="min-w-0 flex-1">{item.label}</span>
              {item.curl === loadedCurl && (
                <span className="shrink-0 text-xs font-medium text-primary">In editor</span>
              )}
            </button>
          </li>
        ))}
      </ul>

      <div className="min-w-0 space-y-4 rounded-lg border border-border bg-card p-5">
        <div className="space-y-1">
          <div className="flex min-w-0 items-center gap-2">
            <MethodBadge method={example.method} />
            <span className="truncate font-mono text-sm font-semibold text-foreground">{path}</span>
          </div>
          {host && <p className="text-sm text-muted-foreground">{host}</p>}
        </div>
        <pre
          aria-label="Full cURL command"
          className="whitespace-pre-wrap break-all rounded-md border border-code-border bg-code p-4 font-mono text-xs leading-relaxed text-code-foreground"
        >
          {formatForDisplay(example.curl)}
        </pre>
        {example.curl === loadedCurl ? (
          <p className="text-sm font-medium text-primary" role="status">
            This example is in the editor. Pick another to swap it.
          </p>
        ) : (
          <Button type="button" onClick={() => onUse(example.curl)} className="gap-2">
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
            {loadedCurl ? "Swap in this example" : "Use this example"}
          </Button>
        )}
      </div>
    </div>
  );
}
