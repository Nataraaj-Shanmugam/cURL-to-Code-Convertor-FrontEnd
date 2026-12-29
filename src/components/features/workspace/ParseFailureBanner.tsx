import { useState } from "react";
import { AlertCircle, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { MaskedString } from "@/components/features/curl/editor/SecretValue";
import { readCommands } from "@/lib/design/incoming";
import { failureNumber } from "@/lib/utils/parseCurlBatch";
import { MASK, redactCurlString } from "@/lib/utils/redaction";
import type { BatchParseFailure, ParsedCurlEntry } from "@/types/batch";

/**
 * One command that did not parse: shown with its error, editable, and retryable in place. The raw
 * command can carry secrets, so it stays a masked one-line snippet until the user chooses to edit
 * it; only then is the textarea (with the real command, from memory) shown.
 */
function FailedCommandRow({
  failure,
  onParsed,
}: {
  failure: BatchParseFailure;
  onParsed: (failure: BatchParseFailure, entries: ParsedCurlEntry[]) => void;
}) {
  const [curl, setCurl] = useState(failure.curl);
  const [message, setMessage] = useState(failure.message);
  const [editing, setEditing] = useState(false);
  const number = failureNumber(failure);

  const retry = () => {
    if (!curl.trim()) {
      setMessage("Enter a cURL command to parse");
      return;
    }
    const { items, failures } = readCommands([{ curl }]);
    if (items.length) onParsed(failure, items);
    else setMessage(failures[0]?.message ?? "Failed to parse cURL");
  };

  return (
    <li data-testid="parse-failure" className="space-y-1">
      <p>
        <span className="font-semibold">Command {number}:</span> {message}
      </p>
      {editing ? (
        <>
          <Textarea
            value={curl}
            onChange={(e) => setCurl(e.target.value)}
            aria-label={`cURL for command ${number}`}
            rows={2}
            spellCheck={false}
            className="font-mono text-xs bg-background text-foreground min-h-0"
          />
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={retry}
            aria-label={`Retry command ${number}`}
            className="h-7 gap-1.5 text-xs bg-background text-foreground"
          >
            Retry
          </Button>
        </>
      ) : (
        <div className="flex items-center gap-2">
          <code
            data-testid="parse-failure-snippet"
            className="flex-1 min-w-0 truncate font-mono text-xs bg-background text-foreground rounded px-2 py-1"
          >
            <MaskedString
              text={redactCurlString(curl, { placeholder: MASK }).replace(/\s*\n\s*/g, " ")}
            />
          </code>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setEditing(true)}
            aria-label={`Edit and retry command ${number}`}
            className="h-7 text-xs shrink-0 bg-background text-foreground"
          >
            Edit and retry
          </Button>
        </div>
      )}
    </li>
  );
}

export default function ParseFailureBanner({
  failures,
  onDismiss,
  onParsed,
}: {
  failures: BatchParseFailure[];
  onDismiss: () => void;
  onParsed: (failure: BatchParseFailure, entries: ParsedCurlEntry[]) => void;
}) {
  return (
    <div
      role="alert"
      className="flex items-start gap-2 p-3 bg-destructive/10 text-destructive rounded-md text-sm border border-destructive/30"
    >
      <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
      <div className="flex-1 min-w-0 space-y-2">
        <p className="font-medium">
          {failures.length} {failures.length === 1 ? "command" : "commands"} could not be parsed and{" "}
          {failures.length === 1 ? "was" : "were"} left out of this batch. Fix{" "}
          {failures.length === 1 ? "it" : "them"} and retry.
        </p>
        <ul className="space-y-3 max-h-48 overflow-y-auto pr-1">
          {failures.map((failure) => (
            <FailedCommandRow key={failureNumber(failure)} failure={failure} onParsed={onParsed} />
          ))}
        </ul>
      </div>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss parse errors"
        className="p-0.5 rounded hover:bg-destructive/10 shrink-0"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}
