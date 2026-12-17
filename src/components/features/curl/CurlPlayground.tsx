import { useState, useEffect, useCallback, useRef, memo } from "react";
import { Button } from "@/components/ui/button";
import { Link, useNavigate } from "react-router-dom";
import { EXAMPLE_CURLS } from "@/constants/curl";
import { Alert } from "@/components/ui/alert";
import { MethodBadge } from "@/components/ui/method-badge";
import {
  Terminal,
  Play,
  RotateCcw,
  ChevronRight,
  Upload,
  Plus,
  X,
  Layers,
  ShieldCheck,
  Copy,
  BookOpen,
} from "lucide-react";
import ImportDialog from "@/components/features/import/ImportDialog";
import { parseCurlBatch, parseCurlCommand } from "@/lib/utils/parseCurlBatch";
import type { BatchParseFailure } from "@/types/batch";
import { isBlockedByModal } from "@/lib/utils/shortcuts";
import { redactCurlString } from "@/lib/utils/redaction";
import { copyToClipboard } from "@/lib/utils/notify";
import type { FeedbackLocationState } from "@/constants/feedback";

let nextId = 1;
function createEntry(value = ""): { id: number; value: string } {
  return { id: nextId++, value };
}

type Entry = { id: number; value: string };

const lineCount = (text: string) => text.split("\n").length;

const EXAMPLE_TEXTS = new Set<string>(EXAMPLE_CURLS.map((e) => e.curl));

/** Mac keyboards say ⌘; everyone else presses Ctrl. */
const IS_MAC =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);

/**
 * Where an example goes: the first empty box; else it replaces an untouched example in a single box; else it
 * is added as another command, so nothing the user typed is lost.
 */
function placeExample(prev: Entry[], curl: string): Entry[] {
  const emptyIdx = prev.findIndex((e) => !e.value.trim());
  if (emptyIdx !== -1) return prev.map((e, i) => (i === emptyIdx ? { ...e, value: curl } : e));
  if (prev.length === 1 && EXAMPLE_TEXTS.has(prev[0]!.value.trim()))
    return [{ ...prev[0]!, value: curl }];
  return [...prev, createEntry(curl)];
}

/**
 * "Report this cURL" on a parse error: opens /feedback as a bug report with the command available
 * to attach. Only the redacted text goes into the route state (history.state outlives a reload),
 * and the form still asks before attaching it.
 */
function ReportCurlLink({ curl }: { curl: string }) {
  const state: FeedbackLocationState = { category: "bug", curlCommand: redactCurlString(curl) };
  return (
    <Link
      to="/feedback"
      state={state}
      className="font-medium underline underline-offset-2 hover:no-underline"
    >
      Report this cURL
    </Link>
  );
}

function CurlPlayground() {
  const [entries, setEntries] = useState<Entry[]>(() => [createEntry()]);
  const [showExamples, setShowExamples] = useState(false);
  const [error, setError] = useState("");
  // The command whose parse produced `error`, so the error can offer "Report this cURL".
  const [errorCurl, setErrorCurl] = useState("");
  // Parse errors for individual commands in a batch, keyed by entry id.
  const [entryErrors, setEntryErrors] = useState<Record<number, string>>({});
  const [showImportDialog, setShowImportDialog] = useState(false);
  const navigate = useNavigate();

  // Desktop only: on a phone, focusing the field would raise the keyboard over the page before anyone has read it.
  const firstInputRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const desktop = window.matchMedia?.("(min-width: 768px) and (pointer: fine)").matches;
    if (desktop) firstInputRef.current?.focus({ preventScroll: true });
  }, []);

  const isMulti = entries.length > 1;
  const filledEntries = entries.filter((e) => e.value.trim());
  const hasAnyContent = filledEntries.length > 0;
  // Blank entries are ignored: what decides single vs. batch is how many commands were filled in.
  const isBatchParse = filledEntries.length > 1;

  // Parse one curl → editor. Parsing runs in the browser and is synchronous.
  const handleParseSingle = useCallback(
    (rawCurl: string) => {
      const curl = rawCurl.trim();
      if (!curl) return;

      setError("");
      setEntryErrors({});

      const outcome = parseCurlCommand(curl);
      if (!outcome.ok) {
        setError(outcome.message);
        setErrorCurl(curl);
        return;
      }

      navigate("/editor", {
        state: { parsed: outcome.parsed, originalCurl: curl },
      });
    },
    [navigate]
  );

  // Parse several curls → batch editor. Parsing happens here, before navigating, so the batch
  // editor is handed finished items.
  const parseBatch = useCallback(
    (batch: Entry[]) => {
      // Remember each command's position in the list the user sees; blanks are skipped.
      const sources = batch
        .map((entry, position) => ({ entry, position, curl: entry.value.trim() }))
        .filter((source) => source.curl);
      if (sources.length === 0) return;
      if (sources.length === 1) {
        handleParseSingle(sources[0]!.curl);
        return;
      }

      setError("");
      setEntryErrors({});

      const { items, failures } = parseCurlBatch(sources.map((s) => s.curl));

      // Report failures against the position the user sees ("Command 3"), not the filtered one.
      const located: BatchParseFailure[] = failures.map((failure) => ({
        ...failure,
        index: sources[failure.index]!.position,
      }));

      if (items.length === 0) {
        // Nothing to edit: stay here, flag every command that failed.
        const byEntry: Record<number, string> = {};
        failures.forEach((failure) => {
          byEntry[sources[failure.index]!.entry.id] = failure.message;
        });
        setEntryErrors(byEntry);
        setError(`None of the ${sources.length} cURL commands could be parsed.`);
        setErrorCurl("");
        return;
      }

      navigate("/batch-editor", { state: { items, failures: located } });
    },
    [handleParseSingle, navigate]
  );

  // Smart parse: one filled command → editor, several → batch editor
  const handleParse = useCallback(() => parseBatch(entries), [entries, parseBatch]);

  const handleReset = () => {
    setEntries((prev) => [{ id: prev[0]?.id ?? nextId++, value: "" }]);
    setError("");
    setEntryErrors({});
  };

  const updateEntry = (id: number, value: string) => {
    setEntries((prev) => prev.map((e) => (e.id === id ? { ...e, value } : e)));
    setError("");
    setEntryErrors((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };

  const addEntry = () => {
    setEntries((prev) => [...prev, createEntry()]);
  };

  const removeEntry = (id: number) => {
    setEntries((prev) => {
      if (prev.length <= 1) return prev;
      return prev.filter((e) => e.id !== id);
    });
    setEntryErrors((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };

  // Keyboard shortcut: Cmd/Ctrl + Enter to parse
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        // Not behind a dialog (e.g. Ctrl+Enter typed in the Import dialog).
        if (isBlockedByModal(e)) return;
        e.preventDefault();
        handleParse();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [handleParse]);

  // Visible label and accessible name of each input: "cURL command" or, with several, "cURL command 2".
  const commandLabel = (idx: number) => (isMulti ? `cURL command ${idx + 1}` : "cURL command");

  const allEmpty = entries.every((e) => !e.value.trim());
  const hasEmpty = entries.some((e) => !e.value.trim());
  const examplesAlwaysShown = allEmpty || (isMulti && hasEmpty);

  return (
    <div className="max-w-5xl mx-auto p-4 space-y-6 bg-grid min-h-[calc(100vh-12rem)]">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center">
            <Terminal className="w-5 h-5 text-primary" />
          </div>
          <div>
            <h1 className="text-2xl font-bold font-mono">cURL Playground</h1>
            <p className="text-sm text-muted-foreground">
              Paste {isMulti ? "multiple cURL commands" : "a cURL command"} to parse and generate
              test code
            </p>
          </div>
        </div>
        {isMulti && (
          <div className="flex items-center gap-1.5">
            <Layers className="w-4 h-4 text-muted-foreground" />
            <span className="text-sm font-medium text-muted-foreground">
              {/* Counts what Parse All will send, so the header and the button agree. */}
              {filledEntries.length === entries.length
                ? `${entries.length} commands`
                : `${filledEntries.length} of ${entries.length} commands filled`}
            </span>
          </div>
        )}
      </div>

      {/* cURL inputs */}
      <div className="space-y-3">
        {entries.map((entry, idx) => (
          <div
            key={entry.id}
            className="rounded-lg border border-border overflow-hidden shadow-sm group/card transition-shadow hover:shadow-md focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 focus-within:ring-offset-background"
          >
            <div className="flex items-center gap-2 px-4 py-2 bg-muted/50 border-b border-border">
              <div className="flex gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-red-400/70"></span>
                <span className="w-2.5 h-2.5 rounded-full bg-yellow-400/70"></span>
                <span className="w-2.5 h-2.5 rounded-full bg-green-400/70"></span>
              </div>
              {/* leading-5 = the height of the Copy button that appears with text, so typing or pasting the
                  first character does not grow this bar and shift the page (FE-PERF-4). */}
              <label
                htmlFor={`curl-input-${entry.id}`}
                className="text-xs leading-5 text-muted-foreground font-mono ml-2"
              >
                {commandLabel(idx)}
              </label>
              <div className="flex-1" />
              {entry.value.trim() && (
                <>
                  <span
                    className="text-xs text-muted-foreground font-mono"
                    data-testid="line-count"
                  >
                    {lineCount(entry.value)} {lineCount(entry.value) === 1 ? "line" : "lines"}
                  </span>
                  <button
                    type="button"
                    onClick={() => void copyToClipboard(entry.value, "cURL command")}
                    className="-my-1 inline-flex h-7 items-center gap-1 rounded px-2 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    aria-label={`Copy ${commandLabel(idx)}`}
                  >
                    <Copy className="w-3 h-3" aria-hidden="true" />
                    Copy
                  </button>
                </>
              )}
              {entries.length > 1 && (
                <button
                  type="button"
                  onClick={() => removeEntry(entry.id)}
                  className="opacity-0 group-hover/card:opacity-100 focus-visible:opacity-100 transition-opacity -my-1 -mr-2 inline-flex h-7 w-7 items-center justify-center rounded hover:bg-destructive/10 hover:text-destructive text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:opacity-100"
                  title="Remove this cURL"
                  aria-label={`Remove ${commandLabel(idx)}`}
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
            <textarea
              id={`curl-input-${entry.id}`}
              ref={idx === 0 ? firstInputRef : undefined}
              value={entry.value}
              onChange={(e) => updateEntry(entry.id, e.target.value)}
              placeholder={
                idx === 0
                  ? `$ curl -X POST "https://api.example.com/data" \\\n  -H "Content-Type: application/json" \\\n  -H "Authorization: Bearer <token>" \\\n  -d '{"key": "value"}'`
                  : `$ curl -X GET "https://api.example.com/resource" \\\n  -H "Accept: application/json"`
              }
              className={`w-full resize-y p-4 font-mono text-sm focus:outline-none bg-card text-foreground placeholder:text-muted-foreground leading-relaxed ${
                isMulti
                  ? "min-h-[100px] sm:min-h-[120px]"
                  : "min-h-[160px] sm:min-h-[220px] lg:min-h-[280px]"
              }`}
              spellCheck={false}
              aria-invalid={entryErrors[entry.id] ? true : undefined}
            />
            {entryErrors[entry.id] && (
              <Alert variant="destructive" className="rounded-none border-x-0 border-b-0 px-4 py-2">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span>
                    {isMulti ? `${commandLabel(idx)}: ` : ""}
                    {entryErrors[entry.id]}
                  </span>
                  {entry.value.trim() && <ReportCurlLink curl={entry.value} />}
                </div>
              </Alert>
            )}
          </div>
        ))}

        {/* Add more button */}
        <button
          onClick={addEntry}
          className="w-full flex items-center justify-center gap-2 py-3 rounded-lg border-2 border-dashed border-border
                     hover:border-primary/40 hover:bg-primary/5 transition-all text-muted-foreground hover:text-primary group/add"
        >
          <Plus className="w-4 h-4 transition-transform group-hover/add:scale-110" />
          <span className="text-sm font-medium">Add another cURL</span>
        </button>

        <p
          className="flex items-start gap-1.5 text-xs text-muted-foreground"
          data-testid="curl-data-notice"
        >
          <ShieldCheck className="w-3.5 h-3.5 mt-0.5 shrink-0" aria-hidden="true" />
          <span>
            Your cURL never leaves your browser: it is parsed and turned into code on this page, and
            kept only for your browser session.
          </span>
        </p>
      </div>

      {/* Actions */}
      <div className="flex items-center gap-3 flex-wrap">
        <Button onClick={handleParse} disabled={!hasAnyContent} size="lg" className="gap-2">
          {isBatchParse ? <Layers className="w-4 h-4" /> : <Play className="w-4 h-4" />}
          {isBatchParse ? `Parse All (${filledEntries.length})` : "Parse cURL"}
        </Button>

        <Button
          variant="outline"
          onClick={handleReset}
          disabled={allEmpty && entries.length === 1}
          className="gap-2"
        >
          <RotateCcw className="w-4 h-4" />
          Reset
        </Button>

        <Button variant="outline" onClick={() => setShowImportDialog(true)} className="gap-2">
          <Upload className="w-4 h-4" />
          Import
        </Button>

        {!examplesAlwaysShown && (
          <Button
            variant="outline"
            onClick={() => setShowExamples((v) => !v)}
            aria-expanded={showExamples}
            aria-controls="playground-examples"
            className="gap-2"
          >
            <BookOpen className="w-4 h-4" aria-hidden="true" />
            Examples
          </Button>
        )}

        <span
          className="text-xs text-muted-foreground hidden sm:inline"
          aria-label={`Keyboard shortcut: ${IS_MAC ? "Command" : "Control"} plus Enter`}
        >
          <kbd className="font-mono bg-muted px-1.5 py-0.5 rounded text-[11px] border border-border">
            {IS_MAC ? "\u2318" : "Ctrl"}
          </kbd>
          {" + "}
          <kbd className="font-mono bg-muted px-1.5 py-0.5 rounded text-[11px] border border-border">
            {"\u21B5"}
          </kbd>
        </span>
      </div>

      {/* Error */}
      {error && (
        <Alert variant="destructive">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>{error}</span>
            {errorCurl && <ReportCurlLink curl={errorCurl} />}
          </div>
        </Alert>
      )}

      {/* Import Dialog */}
      <ImportDialog
        open={showImportDialog}
        onOpenChange={setShowImportDialog}
        onImportSingle={(c) => {
          setEntries([createEntry(c)]);
          setError("");
        }}
        onImportMultiple={(curls) => {
          // Show the imported commands, then parse them like Parse All would: a command that
          // fails is reported next to its own input instead of silently disappearing.
          const imported = curls.map((curl) => createEntry(curl));
          setEntries(imported);
          void parseBatch(imported);
        }}
      />

      {/* Example commands: shown while a box is empty, and from the Examples button once all are filled */}
      {(examplesAlwaysShown || showExamples) && (
        <div className="space-y-3" id="playground-examples">
          <p className="text-sm font-medium text-muted-foreground">Try an example:</p>
          <div className="grid grid-cols-2 gap-3">
            {EXAMPLE_CURLS.map((example) => (
              <button
                key={example.label}
                onClick={() => {
                  setEntries((prev) => placeExample(prev, example.curl));
                  setShowExamples(false);
                }}
                className="group flex flex-col gap-2.5 p-4 rounded-lg border border-border bg-card hover:border-primary/40 hover:shadow-md transition-all text-left"
              >
                <div className="flex items-center gap-2">
                  <MethodBadge method={example.method} />
                  <span className="text-sm font-semibold text-foreground">{example.label}</span>
                </div>
                <p className="text-[11px] text-muted-foreground font-mono truncate w-full">
                  {example.curl}
                </p>
                <div className="flex items-center gap-1 text-[11px] text-primary opacity-0 group-hover:opacity-100 transition-opacity">
                  <ChevronRight className="w-3 h-3" />
                  <span>Use this example</span>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export default memo(CurlPlayground);
