import { useState, useEffect, useCallback, useMemo, useRef, memo } from "react";
import { Button } from "@/components/ui/button";
import { Link, useNavigate } from "react-router-dom";
import { EXAMPLE_CURLS } from "@/constants/curl";
import { Alert } from "@/components/ui/alert";
import type { SuiteFileContent } from "@/lib/design/suiteFile";
import ExamplesPicker from "@/components/features/curl/ExamplesPicker";
import {
  Terminal,
  Play,
  RotateCcw,
  Upload,
  Plus,
  X,
  Layers,
  ShieldCheck,
  Copy,
  BookOpen,
} from "lucide-react";
import ImportDialog from "@/components/features/import/ImportDialog";
import {
  readCommands,
  splitCommands,
  withEnvironment,
  type Incoming,
  type SourceCommand,
} from "@/lib/design/incoming";
import { isTargetId } from "@/lib/codegen/targets/info";
import { setTargetChoice } from "@/lib/codegen/targetChoice";
import { parseCurlCommand } from "@/lib/utils/parseCurlBatch";
import { emptySuite } from "@/lib/design/defaults";
import type { ImportedEnvironment } from "@/types/import";
import { splitCurlCommands } from "@/lib/curl/commands";
import { loadPlaygroundDraft, savePlaygroundDraft } from "@/lib/utils/playgroundDraft";
import type { BatchParseFailure } from "@/types/batch";
import { isBlockedByModal } from "@/lib/utils/shortcuts";
import { redactCurlString } from "@/lib/utils/redaction";
import { copyToClipboard } from "@/lib/utils/notify";
import { modifierKey } from "@/lib/utils/platform";
import type { FeedbackLocationState } from "@/constants/feedback";

let nextId = 1;
type Entry = {
  id: number;
  value: string;
  /** What the imported file knows about this command; typing in the box keeps it, clearing the box drops it. */
  from?: SourceCommand["from"];
  /** The same, kept for when its text comes back: as imported, and as it was last. */
  origin?: { from: SourceCommand["from"]; texts: string[] };
};
function createEntry(value = "", from?: Entry["from"]): Entry {
  return { id: nextId++, value, ...(from && { from }) };
}

/** The same request, also on another host or with another body: what its file knows still holds. */
function isSameRequest(a: string, b: string): boolean {
  const [one, two] = [parseCurlCommand(a), parseCurlCommand(b)] as const;
  return (
    one.ok &&
    two.ok &&
    one.parsed.method === two.parsed.method &&
    one.parsed.endpoint === two.parsed.endpoint
  );
}

const isImported = (e: Entry) => !!e.from && (!e.origin || e.from === e.origin.from);

/** What is left for another command: which values the file calls secret, should one of them be in it too. */
const secretsOf = (from: Entry["from"]): Entry["from"] =>
  from?.design?.secrets?.length
    ? { name: "", design: { marked: from.design.marked, secrets: from.design.secrets } }
    : undefined;

/**
 * An imported box with other text in it. Typing keeps what the file knows. A box emptied, or filled whole with a
 * command for another address, is no longer that request; the old text put back (undo, paste) is again.
 */
function withText(entry: Entry, value: string, pastedWhole: boolean): Entry {
  const { id } = entry;
  const held = isImported(entry);
  const origin = held
    ? { from: entry.from, texts: [entry.origin?.texts[0] ?? entry.value, entry.value] }
    : entry.origin;
  if (!origin) return { ...entry, value };
  const text = value.trim();
  if (text.length < "curl ".length) return { id, value, origin };
  const back =
    origin.texts.some((t) => t.trim() === text) ||
    (pastedWhole ? origin.texts.some((t) => isSameRequest(t, text)) : held);
  const from = back ? origin.from : secretsOf(origin.from);
  return { id, value, origin, ...(from && { from }) };
}

const lineCount = (text: string) => text.split("\n").length;

const EXAMPLE_TEXTS = new Set<string>(EXAMPLE_CURLS.map((e) => e.curl));

/** Mac keyboards say ⌘; Windows, Linux and the rest press Ctrl. */
const MOD = modifierKey();
const KBD_CLASS = "font-mono bg-muted px-1.5 py-0.5 rounded text-[11px] border border-border";

// Keys that only move focus or reach a modifier; any other key in a box makes it the box being worked in.
const NAV_KEYS = new Set(["Tab", "Shift", "Escape", "Control", "Alt", "Meta"]);

/** A box holding an example nobody has edited. */
const isUntouchedExample = (e: Entry) => EXAMPLE_TEXTS.has(e.value.trim());

/** A box an example may go into without losing anything: empty, or holding an example nobody has edited. */
const canTakeExample = (e: Entry) => !e.value.trim() || isUntouchedExample(e);

/**
 * The box the next example goes into, the same with one box or several: the box being worked in (the one last
 * clicked, typed in, added or filled by a pick) when it is empty or holds an untouched example, so a second pick
 * replaces the first; else the first empty box; else the last box still holding an untouched example; else null,
 * meaning a new box is added, which happens only when every box holds typed text (nothing typed is overwritten).
 */
function exampleTarget(entries: readonly Entry[], activeId: number | null): number | null {
  const active = entries.find((e) => e.id === activeId);
  if (active && canTakeExample(active)) return active.id;
  const empty = entries.find((e) => !e.value.trim());
  if (empty) return empty.id;
  for (let i = entries.length - 1; i >= 0; i--) {
    if (isUntouchedExample(entries[i]!)) return entries[i]!.id;
  }
  return null;
}

/** Puts an example where exampleTarget says; returns the new boxes and the box that now holds the example. */
function placeExample(
  prev: readonly Entry[],
  curl: string,
  activeId: number | null
): { entries: Entry[]; targetId: number } {
  // Already in a box: nothing to add. Keep the target where it was unless that box holds typed text, so a
  // stray tap on a chosen chip doesn't send the next pick somewhere else.
  const existing = prev.find((e) => e.value.trim() === curl);
  if (existing) {
    const active = prev.find((e) => e.id === activeId);
    return {
      entries: [...prev],
      targetId: active && canTakeExample(active) ? active.id : existing.id,
    };
  }
  const target = exampleTarget(prev, activeId);
  if (target === null) {
    const added = createEntry(curl);
    return { entries: [...prev, added], targetId: added.id };
  }
  return {
    entries: prev.map((e) => (e.id === target ? { id: e.id, value: curl } : e)),
    targetId: target,
  };
}

const withOptionalEnvironment = (
  environment: ImportedEnvironment | null,
  { items, hosts }: Pick<Incoming, "items" | "hosts">
) =>
  environment
    ? withEnvironment(
        emptySuite(),
        environment,
        items.map((i) => i.parsed.base_url ?? ""),
        hosts
      )
    : emptySuite();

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
  // What was in the boxes when the user left for the editor (or another page) is there again when they come back.
  const [draft] = useState(loadPlaygroundDraft);
  const [entries, setEntries] = useState<Entry[]>(() =>
    draft.boxes.length
      ? draft.boxes.map(({ value, from }) => createEntry(value, from))
      : [createEntry()]
  );
  // An imported environment fills the suite's own table of settings.
  const environmentRef = useRef<ImportedEnvironment | null>(draft.environment ?? null);
  // It belongs to the imported commands and goes with the last of them.
  const environmentOf = useCallback(
    (boxes: Entry[]) => (boxes.some(isImported) ? environmentRef.current : null),
    []
  );
  useEffect(
    () => savePlaygroundDraft({ boxes: entries, environment: environmentOf(entries) }),
    [entries, environmentOf]
  );
  /** The text of a paste, until the box changes. */
  const pastedRef = useRef<string | null>(null);
  const [showExamples, setShowExamples] = useState(false);
  // The box being worked in: last clicked, typed in, added, or filled by a pick. Examples go there.
  const [activeId, setActiveId] = useState<number | null>(null);
  // Tells screen readers which box a pick went into, since that depends on where the user was working.
  // The count makes a repeated note a new text, so it is read again.
  const [pickNote, setPickNote] = useState({ text: "", n: 0 });
  const announce = (text: string) => setPickNote((prev) => ({ text, n: prev.n + 1 }));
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
  // One box can hold several commands (the browser's "Copy all as cURL", or --next): each is a request of its own.
  // Blank entries are ignored: what decides single vs. batch is how many commands there are.
  const commandCounts = useMemo(
    () => new Map(entries.map((e) => [e.id, splitCommands(e.value).length])),
    [entries]
  );
  const commandCount = [...commandCounts.values()].reduce((sum, n) => sum + n, 0);
  const isBatchParse = commandCount > 1;

  // Parses what is filled in: one request → editor, several → batch editor. Parsing runs in the browser and is
  // synchronous, so the editor is handed finished requests. One box can hold several commands (--next, or pasted
  // one after the other).
  const parseBatch = useCallback(
    (batch: Entry[]) => {
      // Remember each command's position in the list the user sees; blanks are skipped.
      const sources = batch
        .map((entry, position) => ({ entry, position, curl: entry.value.trim() }))
        .filter((source) => source.curl);
      if (sources.length === 0) return;

      setError("");
      setErrorCurl("");
      setEntryErrors({});

      const { items, failures, flows, hosts } = readCommands(
        sources.map((s) => ({ curl: s.curl, from: s.entry.from }))
      );

      if (items.length === 0) {
        if (sources.length === 1) {
          setError(failures[0]!.message);
          setErrorCurl(sources[0]!.curl);
          return;
        }
        // Nothing to edit: stay here, flag every command that failed.
        const byEntry: Record<number, string> = {};
        failures.forEach((failure) => {
          byEntry[sources[failure.index]!.entry.id] ??= failure.message;
        });
        setEntryErrors(byEntry);
        setError(`None of the ${sources.length} cURL commands could be parsed.`);
        return;
      }

      const environment = environmentOf(batch);
      const suite =
        flows.length || environment
          ? {
              ...withOptionalEnvironment(environment, { items, hosts }),
              flows,
            }
          : undefined;
      if (items.length === 1 && failures.length === 0) {
        const { parsed, originalCurl } = items[0]!;
        navigate("/editor", { state: { parsed, originalCurl, ...(suite && { suite }) } });
        return;
      }

      // Report failures against the position the user sees ("Command 3"), not the filtered one.
      const located: BatchParseFailure[] = failures.map((failure) => ({
        ...failure,
        index: sources[failure.index]!.position,
      }));
      navigate("/batch-editor", {
        state: { items, failures: located, ...(suite && { suite }) },
      });
    },
    [navigate, environmentOf]
  );

  // Smart parse: one filled command → editor, several → batch editor
  const handleParse = useCallback(() => {
    // A box with several commands becomes one box per command, so each error is shown on its own command.
    const separate = entries.flatMap((entry) => {
      // An imported command stays with what its file knows about it.
      if (entry.from) return [entry];
      const commands = splitCurlCommands(entry.value);
      return commands.length > 1 ? commands.map((command) => createEntry(command)) : [entry];
    });
    if (separate.length > entries.length) setEntries(separate);
    parseBatch(separate);
  }, [entries, parseBatch]);

  const handleReset = () => {
    environmentRef.current = null;
    setEntries((prev) => [{ id: prev[0]?.id ?? nextId++, value: "" }]);
    setError("");
    setEntryErrors({});
    setPickNote((prev) => ({ text: "", n: prev.n }));
  };

  const updateEntry = (id: number, value: string) => {
    const pastedWhole = pastedRef.current?.replace(/\r\n?/g, "\n").trim() === value.trim();
    pastedRef.current = null;
    setEntries((prev) => prev.map((e) => (e.id === id ? withText(e, value, pastedWhole) : e)));
    setError("");
    setEntryErrors((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };

  const addEntry = () => {
    const added = createEntry();
    setEntries((prev) => [...prev, added]);
    // The new box is where the next example goes.
    setActiveId(added.id);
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
  // Every example still in a box, untouched, shows as chosen.
  const loadedExamples = entries.filter(isUntouchedExample).map((e) => e.value.trim());
  // A single box holding an untouched example keeps the list open, so a wrong pick is one tap to swap. With
  // several boxes a pick opens the list itself (see onUse), so it stays after the last box is filled and the
  // Examples button can close it.
  const examplesAlwaysShown =
    allEmpty || (isMulti && hasEmpty) || (!isMulti && loadedExamples.length > 0);
  // With several boxes and the examples showing, mark the box the next pick goes into (null: a new box).
  const pickTarget =
    isMulti && (examplesAlwaysShown || showExamples) ? exampleTarget(entries, activeId) : undefined;

  const openSuite = ({ items, suite, settings }: SuiteFileContent) =>
    navigate("/batch-editor", {
      state: { items, failures: [], suite, settings, opened: true },
    });
  const openExampleSuite = async () => {
    const [{ readSuiteFile }, { default: text }] = await Promise.all([
      import("@/lib/design/suiteFile"),
      import("@/constants/example-suite.curlcraft.json?raw"),
    ]);
    const file = readSuiteFile(text);
    // The example leaves the user's language as it is.
    if ("content" in file) openSuite(file.content);
  };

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
                ? `${commandCount} commands`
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
            className={`rounded-lg border overflow-hidden shadow-sm transition-shadow hover:shadow-md focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 focus-within:ring-offset-background ${
              entry.id === pickTarget ? "border-primary/60" : "border-border"
            }`}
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
              {entry.id === pickTarget && (
                // A dot on phones, where the header has no room for the words; the words stay for screen readers.
                <span className="inline-flex items-center text-xs leading-5 font-medium text-primary">
                  <span
                    aria-hidden="true"
                    className="h-1.5 w-1.5 rounded-full bg-primary sm:hidden"
                  />
                  <span className="sr-only sm:not-sr-only">Examples go here</span>
                </span>
              )}
              <div className="flex-1" />
              {entry.value.trim() && (
                <>
                  <span
                    className={`${entry.id === pickTarget ? "hidden sm:inline " : ""}text-xs text-muted-foreground font-mono`}
                    data-testid="line-count"
                  >
                    {(commandCounts.get(entry.id) ?? 1) > 1
                      ? `${commandCounts.get(entry.id)} commands`
                      : `${lineCount(entry.value)} ${lineCount(entry.value) === 1 ? "line" : "lines"}`}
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
                  className="-my-1 -mr-2 inline-flex h-7 w-7 items-center justify-center rounded hover:bg-destructive/10 hover:text-destructive text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
              onPaste={(e) => {
                pastedRef.current = e.clipboardData.getData("text");
              }}
              onChange={(e) => {
                updateEntry(entry.id, e.target.value);
                setActiveId(entry.id);
              }}
              // The box being worked in is the one clicked or typed in, not merely focused: tabbing to the
              // examples passes through every later box, and that must not move the target. A click, not a
              // pointer down, so a swipe that scrolls the page over a box on a phone doesn't move it either.
              onClick={() => setActiveId(entry.id)}
              onKeyDown={(e) => {
                if (!NAV_KEYS.has(e.key)) setActiveId(entry.id);
              }}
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
          {isBatchParse ? `Parse All (${commandCount})` : "Parse cURL"}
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

        {/* Only where there is a keyboard: hidden on touch screens and small widths. */}
        <span
          className="hidden text-xs text-muted-foreground sm:inline [@media(pointer:coarse)]:hidden"
          aria-label={`Keyboard shortcut: ${MOD.name} plus Enter`}
        >
          <kbd className={KBD_CLASS}>{MOD.label}</kbd>
          {" + "}
          <kbd className={KBD_CLASS}>Enter</kbd>
          <span aria-hidden="true"> to parse</span>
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
        onImportSingle={(c, { requests, environment }) => {
          environmentRef.current = environment;
          setEntries([createEntry(c, requests[0])]);
          setError("");
          setPickNote((prev) => ({ text: "", n: prev.n }));
        }}
        onImportMultiple={(curls, { requests, environment }) => {
          environmentRef.current = environment;
          // Show the imported commands, then parse them like Parse All would: a command that
          // fails is reported next to its own input instead of silently disappearing.
          const imported = curls.map((curl, i) => createEntry(curl, requests[i]));
          setEntries(imported);
          setPickNote((prev) => ({ text: "", n: prev.n }));
          void parseBatch(imported);
        }}
        onOpenSuite={(file) => {
          if (isTargetId(file.settings?.target)) setTargetChoice(file.settings.target);
          openSuite(file);
        }}
      />

      {/* Example commands: shown while a box is empty, and from the Examples button once all are filled */}
      {(examplesAlwaysShown || showExamples) && (
        <div className="space-y-2" id="playground-examples">
          <p className="text-xs font-medium text-muted-foreground">
            Start from an example
            {pickTarget === null && <span> (the next one adds a new command)</span>}
          </p>
          <ExamplesPicker
            loadedCurls={loadedExamples}
            onOpenSuite={() => void openExampleSuite()}
            onUse={(curl) => {
              // With several boxes, keep the list open once the boxes are full (the bug: it vanished).
              if (isMulti) setShowExamples(true);
              const holder = entries.findIndex((e) => e.value.trim() === curl);
              const placed = placeExample(entries, curl, activeId);
              setEntries(placed.entries);
              setActiveId(placed.targetId);
              // With one box the change is in plain view; with several, say which box it went into.
              if (placed.entries.length > 1) {
                const name = EXAMPLE_CURLS.find((e) => e.curl === curl)?.label ?? "Example";
                const idx = placed.entries.findIndex((e) => e.id === placed.targetId);
                const label = (i: number) => `cURL command ${i + 1}`;
                if (holder >= 0) announce(`${name} is already in ${label(holder)}`);
                else if (placed.entries.length > entries.length)
                  announce(`${name} added as ${label(idx)}`);
                else announce(`${name} put in ${label(idx)}`);
              }
            }}
          />
        </div>
      )}
      {/* Outside the examples block, so it doesn't unmount (and lose what it said) when the list closes. The
          trailing space alternates so a repeated note is a new text and is read again. */}
      <p className="sr-only" aria-live="polite" data-testid="pick-note">
        {pickNote.text}
        {pickNote.text && pickNote.n % 2 === 1 ? "\u00a0" : ""}
      </p>
    </div>
  );
}

export default memo(CurlPlayground);
