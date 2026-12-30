import { useEffect, useRef, useState } from "react";
import { HardDrive } from "lucide-react";
import { Button } from "@/components/ui/button";
import { dontAskAgain, mayAsk } from "@/lib/design/keptSuites";
import type { KeptSuiteApi } from "@/lib/hooks/useKeptSuite";
import type { WorkspaceDoc } from "@/lib/hooks/useWorkspace";

/** How much of the suite only this app knows: a pasted command brings the rest back. */
const work = ({ items }: WorkspaceDoc): number =>
  items.reduce(
    (n, { parsed: { test_design: d } }) =>
      n + (d?.cases?.fields.length ?? 0) + (d?.checks?.length ?? 0),
    0
  );

/** Asked once for a suite, when its first case or check is there, and never again after "No thanks". */
export default function KeepQuestion({
  doc,
  kept,
  onKeep,
}: {
  doc: WorkspaceDoc;
  kept: KeptSuiteApi;
  onKeep: () => void;
}) {
  const [asked, setAsked] = useState<"not yet" | "now" | "done">("not yet");
  const { on } = kept;
  const now = work(doc);
  const book = useRef({ of: doc.book, had: now });
  useEffect(() => {
    // An opened file has cases already: only new ones are worth the question.
    if (book.current.of !== doc.book) {
      book.current = { of: doc.book, had: now };
      setAsked("not yet");
    } else if (on) setAsked("done");
    else if (now > book.current.had) setAsked((a) => (a === "not yet" && mayAsk() ? "now" : a));
  }, [doc.book, now, on]);

  if (asked !== "now" || on) return null;
  return (
    <div
      role="region"
      aria-label="Keep this suite"
      className="fixed inset-x-3 bottom-3 z-30 rounded-xl border border-primary/30 bg-card bg-gradient-to-br from-primary/15 via-card to-card p-3 shadow-2xl sm:left-auto sm:w-80"
    >
      <div className="flex gap-2.5">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-primary/15 text-primary shadow-inner">
          <HardDrive className="h-4 w-4" aria-hidden="true" />
        </span>
        <div className="min-w-0" role="status">
          <p className="text-sm font-semibold">Keep this suite in this browser?</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Then it is here next time, without its secrets. Otherwise it goes with this tab.
          </p>
        </div>
      </div>
      <div className="mt-2.5 flex justify-end gap-2">
        <Button
          size="sm"
          variant="ghost"
          className="h-8"
          onClick={() => {
            dontAskAgain();
            setAsked("done");
          }}
        >
          No thanks
        </Button>
        <Button size="sm" className="h-8" onClick={onKeep}>
          Keep it
        </Button>
      </div>
    </div>
  );
}
