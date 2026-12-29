import { memo, useState, useCallback, useEffect, useRef } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { MethodBadge } from "@/components/ui/method-badge";
import { CHIP_COLORS } from "@/constants/curl";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Checkbox } from "@/components/ui/checkbox";
import { AlertCircle, CheckCircle2, Layers, Upload, FileText, CheckSquare, Square } from "lucide-react";
import type { ImportFormat, ImportedEnvironment, ImportedRequest, PostmanCollection } from "@/types/import";
import { parseInput, parseEnvironmentText, type ImportSource } from "@/lib/parsers/importUtils";
import type { ImportOutcome } from "@/lib/parsers/importRequests";
import type { SuiteFileContent } from "@/lib/design/suiteFile";

/** What came with the chosen requests: their names, checks and answers, and an environment's settings. */
export interface ImportExtras {
  requests: ImportedRequest[];
  environment: ImportedEnvironment | null;
}

interface ImportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImportSingle: (curl: string, extras: ImportExtras) => void;
  onImportMultiple: (curls: string[], extras: ImportExtras) => void;
  /** A saved suite was chosen instead of a file of requests. */
  onOpenSuite: (content: SuiteFileContent) => void;
  /** Text of a file dropped on the page: read as soon as the dialog opens. */
  initialText?: string;
}

const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5 MB
// Wait for a pause in typing before parsing, so a large paste isn't parsed on every keystroke.
export const PASTE_DEBOUNCE_MS = 250;

function formatBadge(format: ImportFormat | null) {
  if (!format || format === "unknown") {
    return (
      <Badge className={`${CHIP_COLORS.danger} border-0`}>
        Unknown Format
      </Badge>
    );
  }
  if (format === "postman") {
    return (
      <Badge className={`${CHIP_COLORS.success} border-0`}>
        Postman Collection
      </Badge>
    );
  }
  return (
    <Badge className={`${CHIP_COLORS.info} border-0`}>
      {format === "openapi" ? "OpenAPI Spec" : format === "har" ? "Browser recording" : "Saved suite"}
    </Badge>
  );
}

const OK_NOTE =
  "flex items-start gap-2 p-3 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300 rounded-md text-sm border border-emerald-500/30 shrink-0";
const NOTE =
  "flex items-start gap-2 p-3 bg-warning/10 text-warning-text rounded-md text-sm border border-warning/50 shrink-0";
const plural = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** The requests on show: of a recording, the calls to an API, each kind of call once. */
function listed(outcome: ImportOutcome, apiOnly: boolean, repeats: boolean): ImportedRequest[] {
  const { har } = outcome;
  if (!har) return outcome.requests;
  return outcome.requests.filter(
    (r) => (!apiOnly || har.api.has(r.id)) && (repeats || har.first.has(r.id))
  );
}

function ImportDialog({
  open,
  onOpenChange,
  onImportSingle,
  onImportMultiple,
  onOpenSuite,
  initialText,
}: ImportDialogProps) {
  const [tab, setTab] = useState<"paste" | "upload">("paste");
  const [pasteText, setPasteText] = useState("");
  const [detectedFormat, setDetectedFormat] = useState<ImportFormat | null>(null);
  const [outcome, setOutcome] = useState<ImportOutcome | null>(null);
  const [suiteFile, setSuiteFile] = useState<SuiteFileContent | null>(null);
  // A recording also holds the page's own files and the same call many times over: both start hidden.
  const [apiOnly, setApiOnly] = useState(true);
  const [showRepeats, setShowRepeats] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [isParsing, setIsParsing] = useState(false);
  const [envText, setEnvText] = useState("");
  const [envError, setEnvError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const envTextRef = useRef("");
  const envFileInputRef = useRef<HTMLInputElement>(null);
  // The parsed source stays around so a Postman environment added later can re-resolve the variables.
  const sourceRef = useRef<{ format: ImportFormat; data: ImportSource } | null>(null);
  // The readers are loaded with the first file, so the page that only offers the dialog stays small.
  const readersRef = useRef<typeof import("@/lib/parsers/importRequests") | null>(null);
  // Each parse gets a number; a result that comes back after a newer parse started is dropped.
  const parseSeqRef = useRef(0);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancelPending = () => {
    if (debounceRef.current !== null) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    parseSeqRef.current += 1;
    setIsParsing(false);
  };

  useEffect(() => () => {
    if (debounceRef.current !== null) clearTimeout(debounceRef.current);
  }, []);

  const resetState = () => {
    sourceRef.current = null;
    setEnvError(null);
    setDetectedFormat(null);
    setOutcome(null);
    setSuiteFile(null);
    setApiOnly(true);
    setShowRepeats(false);
    setSelected(new Set());
    setError(null);
  };

  const processText = useCallback(async (text: string) => {
    const seq = ++parseSeqRef.current;
    if (!text.trim()) {
      resetState();
      setIsParsing(false);
      return;
    }
    setIsParsing(true);
    setError(null);
    try {
      const result = await parseInput(text);
      if (seq !== parseSeqRef.current) return;
      if (result.error || !result.data) {
        setError(result.error || "Unknown error");
        setDetectedFormat(result.format);
        setOutcome(null);
        setSuiteFile(null);
        setSelected(new Set());
        setIsParsing(false);
        return;
      }
      if (result.format === "suite") {
        const { readSuiteFile } = await import("@/lib/design/suiteFile");
        if (seq !== parseSeqRef.current) return;
        const file = readSuiteFile(text);
        sourceRef.current = null;
        setOutcome(null);
        setSelected(new Set());
        setDetectedFormat(result.format);
        setSuiteFile("content" in file ? file.content : null);
        if ("problem" in file) setError(file.problem);
        return;
      }
      readersRef.current ??= await import("@/lib/parsers/importRequests");
      if (seq !== parseSeqRef.current) return;
      setSuiteFile(null);
      setDetectedFormat(result.format);
      sourceRef.current = { format: result.format, data: result.data };
      const { env, error: envProblem } = parseEnvironmentText(envTextRef.current);
      setEnvError(envProblem ?? null);
      const read = readersRef.current.convertImport(result.format, result.data, env);
      setOutcome(read);
      setApiOnly(true);
      setShowRepeats(false);
      setSelected(new Set(listed(read, true, false).map((r) => r.id)));
    } catch (e) {
      if (seq !== parseSeqRef.current) return;
      setError(e instanceof Error ? e.message : "Failed to parse");
    } finally {
      if (seq === parseSeqRef.current) setIsParsing(false);
    }
  }, []);

  useEffect(() => {
    if (!open || !initialText) return;
    setPasteText(initialText);
    void processText(initialText);
  }, [open, initialText, processText]);

  const handleEnvChange = (text: string) => {
    setEnvText(text);
    envTextRef.current = text;
    const { env, error: envProblem } = parseEnvironmentText(text);
    setEnvError(envProblem ?? null);
    if (envProblem || !sourceRef.current || !readersRef.current) return;
    // Same ids as before, so the user's selection survives re-resolving.
    setOutcome(readersRef.current.convertImport(sourceRef.current.format, sourceRef.current.data, env));
  };

  const handleEnvFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > MAX_FILE_SIZE) {
      setEnvError("File is too large (max 5 MB).");
      return;
    }
    handleEnvChange(await file.text());
  };

  const handlePasteChange = useCallback(
    (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      const text = e.target.value;
      setPasteText(text);
      if (debounceRef.current !== null) clearTimeout(debounceRef.current);
      // Mark any parse already running as stale straight away, and hold the import until the new text is parsed.
      parseSeqRef.current += 1;
      setIsParsing(text.trim() !== "");
      debounceRef.current = setTimeout(() => {
        debounceRef.current = null;
        void processText(text);
      }, PASTE_DEBOUNCE_MS);
    },
    [processText]
  );

  const handleFileUpload = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      if (file.size > MAX_FILE_SIZE) {
        setError(
          /\.har$/i.test(file.name)
            ? "The recording is too large (max 5 MB). In the browser's Network panel, filter it to your API's calls and export again."
            : "File is too large (max 5 MB)."
        );
        return;
      }
      const text = await file.text();
      if (debounceRef.current !== null) {
        clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
      setPasteText(text);
      void processText(text);
    },
    [processText]
  );

  const toggleSelect = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const all = outcome?.requests ?? [];
  const har = outcome?.har;
  const requests = outcome ? listed(outcome, apiOnly, showRepeats) : [];
  // Requests that a filter hides are not imported.
  const filter = (nextApi: boolean, nextRepeats: boolean) => {
    if (!outcome) return;
    const before = new Set(requests.map((r) => r.id));
    const next = listed(outcome, nextApi, nextRepeats);
    setApiOnly(nextApi);
    setShowRepeats(nextRepeats);
    // What comes into view with "the page's own files" or "repeats" waits to be ticked.
    setSelected(new Set(next.filter((r) => before.has(r.id) && selected.has(r.id)).map((r) => r.id)));
  };

  const handleSelectAll = () => {
    if (selected.size === requests.length) {
      setSelected(new Set());
    } else {
      setSelected(new Set(requests.map((r) => r.id)));
    }
  };

  const handleImport = () => {
    const selectedRequests = requests.filter((r) => selected.has(r.id));
    if (selectedRequests.length === 0) return;
    const curls = selectedRequests.map((r) => r.curlCommand);
    const { env } = parseEnvironmentText(envTextRef.current);
    const extras: ImportExtras = {
      requests: selectedRequests,
      environment:
        detectedFormat === "postman"
          ? readersRef.current!.environmentColumn(env, sourceRef.current?.data as PostmanCollection | undefined)
          : null,
    };
    if (curls.length === 1 && curls[0] !== undefined) {
      onImportSingle(curls[0], extras);
    } else {
      onImportMultiple(curls, extras);
    }
    handleClose();
  };

  const handleOpenSuite = () => {
    if (!suiteFile) return;
    onOpenSuite(suiteFile);
    handleClose();
  };

  const handleClose = () => {
    onOpenChange(false);
    cancelPending();
    resetState();
    setPasteText("");
    setEnvText("");
    envTextRef.current = "";
  };

  // Group requests by folder for display
  const grouped = requests.reduce(
    (acc, req) => {
      const folder: string = req.folder ?? "";
      if (!acc[folder]) acc[folder] = [];
      acc[folder]!.push(req);
      return acc;
    },
    {} as Record<string, ImportedRequest[]>
  );

  const selectedRequests = requests.filter((r) => selected.has(r.id));
  const unresolvedRequests = requests.filter((r) => (r.unresolvedVariables?.length ?? 0) > 0);
  const unresolvedNames = Array.from(new Set(unresolvedRequests.flatMap((r) => r.unresolvedVariables ?? [])));
  const hostNotes = Array.from(new Set(requests.flatMap((r) => (r.hostNote ? [r.hostNote] : []))));
  const selectedUnresolved = selectedRequests.filter((r) => (r.unresolvedVariables?.length ?? 0) > 0).length;

  const checks = outcome?.checks;
  const hiddenApi = har ? all.length - har.api.size : 0;
  const repeats = har ? all.filter((r) => (!apiOnly || har.api.has(r.id)) && !har.first.has(r.id)).length : 0;
  const selectedCount = selected.size;
  const allSelected = requests.length > 0 && selected.size === requests.length;

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-hidden flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Upload className="w-5 h-5" />
            Import requests
          </DialogTitle>
          <DialogDescription className="sr-only">
            Paste or upload a Postman collection, an OpenAPI spec, a browser recording or a saved suite, and choose the
            requests to import.
          </DialogDescription>
        </DialogHeader>

        <Tabs
          value={tab}
          onValueChange={(v: string) => setTab(v as "paste" | "upload")}
          className="flex-1 flex flex-col overflow-hidden"
        >
          <TabsList className="shrink-0">
            <TabsTrigger value="paste">
              <FileText className="w-4 h-4 mr-2" />
              Paste
            </TabsTrigger>
            <TabsTrigger value="upload">
              <Upload className="w-4 h-4 mr-2" />
              Upload File
            </TabsTrigger>
          </TabsList>

          <TabsContent value="paste" className="flex-1 overflow-hidden flex flex-col mt-3 space-y-3">
            <textarea
              value={pasteText}
              onChange={handlePasteChange}
              placeholder="Paste your Postman Collection JSON, OpenAPI YAML/JSON, browser recording (HAR) or saved suite here..."
              aria-label="File content"
              className="font-mono text-xs min-h-[140px] resize-y w-full rounded-md border border-input bg-background px-3 py-2 focus:outline-none focus:ring-2 focus:ring-ring"
              spellCheck={false}
            />
          </TabsContent>

          <TabsContent value="upload" className="flex-1 overflow-hidden flex flex-col mt-3 space-y-3">
            <div
              className="flex flex-col items-center justify-center gap-3 p-8 border-2 border-dashed rounded-lg cursor-pointer hover:border-primary/50 transition-colors"
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload className="w-8 h-8 text-muted-foreground" />
              <p className="text-sm text-muted-foreground text-center">
                Click to upload a <strong>.json</strong>, <strong>.yaml</strong> / <strong>.yml</strong> or{" "}
                <strong>.har</strong> file
                <br />
                <span className="text-xs">Max 5 MB</span>
              </p>
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,.yaml,.yml,.har"
                onChange={handleFileUpload}
                className="hidden"
              />
            </div>
          </TabsContent>
        </Tabs>

        {/* Format detection badge */}
        {(detectedFormat || isParsing) && (
          <div className="flex items-center gap-2 py-1">
            {isParsing ? (
              <span className="text-xs text-muted-foreground">Detecting format...</span>
            ) : (
              <>
                <span className="text-xs text-muted-foreground">Detected:</span>
                {formatBadge(detectedFormat)}
              </>
            )}
          </div>
        )}

        {/* Postman environment: resolves {{variables}} the collection itself does not define */}
        {detectedFormat === "postman" && (
          <div className="space-y-1.5 shrink-0">
            <div className="flex items-center justify-between">
              <label htmlFor="postman-env" className="text-xs font-medium">
                Postman environment <span className="text-muted-foreground font-normal">(optional)</span>
              </label>
              <Button variant="ghost" size="sm" className="text-xs h-6" onClick={() => envFileInputRef.current?.click()}>
                Choose file
              </Button>
              <input
                ref={envFileInputRef}
                type="file"
                accept=".json"
                aria-label="Choose environment file"
                onChange={handleEnvFile}
                className="hidden"
              />
            </div>
            <textarea
              id="postman-env"
              value={envText}
              onChange={(e) => handleEnvChange(e.target.value)}
              placeholder='Paste an exported environment ({"values": [...]}) to resolve {{variables}}'
              className="font-mono text-xs min-h-[56px] resize-y w-full rounded-md border border-input bg-background px-3 py-2 focus:outline-none focus:ring-2 focus:ring-ring"
              spellCheck={false}
            />
            {envError && (
              <p role="alert" className="text-xs text-destructive">
                {envError}
              </p>
            )}
          </div>
        )}

        {/* Error display */}
        {error && (
          <div role="alert" className="flex items-start gap-2 p-3 bg-destructive/10 text-destructive rounded-md text-sm border border-destructive/30 shrink-0">
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {hostNotes.length > 0 && (
          <div
            role="status"
            data-testid="placeholder-host"
            className="flex items-start gap-2 p-3 bg-warning/10 text-warning-text rounded-md text-sm border border-warning/50 shrink-0"
          >
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
            <span>{hostNotes.join(" ")}</span>
          </div>
        )}

        {checks && checks.converted + checks.kept > 0 && (
          <div role="status" data-testid="postman-checks" className={checks.kept ? NOTE : OK_NOTE}>
            {checks.kept ? (
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
            )}
            <span>
              {plural(requests.length, "request")}, {plural(checks.converted + checks.kept, "check")}:{" "}
              {checks.converted.toLocaleString("en-US")} converted
              {checks.kept > 0 &&
                `, ${checks.kept.toLocaleString("en-US")} kept as comments above the test, because ${
                  checks.kept === 1
                    ? "it has a condition or code of its own"
                    : "they have conditions or code of their own"
                }`}
              .
            </span>
          </div>
        )}

        {har?.signInMissing && (
          <div role="status" data-testid="har-sign-in" className={NOTE}>
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
            <span>
              This recording was exported without sign-in data. In Chrome DevTools, turn on{" "}
              <strong>Settings &gt; Preferences &gt; Network &gt; Allow to generate HAR with sensitive data</strong>, then
              export <strong>with sensitive data</strong>. Or add the token as a secret after the import.
            </span>
          </div>
        )}

        {suiteFile && (
          <div
            data-testid="suite-summary"
            className="shrink-0 rounded-lg border border-primary/30 bg-primary/5 p-4 shadow-sm"
          >
            <p className="flex items-center gap-2 font-medium">
              <Layers className="w-4 h-4 text-primary" aria-hidden="true" />
              {suiteFile.suite.name || "Suite"}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              {plural(suiteFile.items.length, "request")}
              {suiteFile.suite.flows.length > 0 && `, ${plural(suiteFile.suite.flows.length, "flow")}`}. Secrets are in
              the file by name only.
            </p>
            {suiteFile.newer && (
              <p className="mt-2 text-sm text-warning-text">
                A newer version of the app made this file. You can look at it and generate code, but saving here could
                lose what this version can&apos;t read.
              </p>
            )}
          </div>
        )}

        {unresolvedNames.length > 0 && (
          <div
            role="status"
            data-testid="unresolved-variables"
            className="flex items-start gap-2 p-3 bg-warning/10 text-warning-text rounded-md text-sm border border-warning/50 shrink-0"
          >
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
            <span>
              {unresolvedRequests.length} of {requests.length} request{requests.length !== 1 ? "s" : ""} still contain
              unresolved variables
              {selectedUnresolved !== unresolvedRequests.length ? ` (${selectedUnresolved} selected)` : ""}:{" "}
              <span className="font-mono">{unresolvedNames.join(", ")}</span>.{" "}
              {detectedFormat === "postman"
                ? "Add a Postman environment above, or fill them in after import."
                : "Fill them in after import."}
            </span>
          </div>
        )}

        {/* Request list */}
        {requests.length > 0 && (
          <div className="flex-1 overflow-hidden flex flex-col space-y-2 min-h-0">
            <div className="flex items-center justify-between shrink-0">
              <span className="text-sm font-medium">
                {requests.length} request{requests.length !== 1 ? "s" : ""} found
              </span>
              <Button
                variant="ghost"
                size="sm"
                onClick={handleSelectAll}
                className="gap-2 text-xs"
              >
                {allSelected ? (
                  <>
                    <CheckSquare className="w-3.5 h-3.5" />
                    Deselect All
                  </>
                ) : (
                  <>
                    <Square className="w-3.5 h-3.5" />
                    Select All
                  </>
                )}
              </Button>
            </div>

            {har && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs shrink-0">
                <label className="flex cursor-pointer items-center gap-2">
                  <Checkbox checked={apiOnly} onCheckedChange={(c) => filter(!!c, showRepeats)} />
                  API calls only{hiddenApi > 0 && ` (${plural(hiddenApi, "other entry", "other entries")})`}
                </label>
                {repeats > 0 && (
                  <label className="flex cursor-pointer items-center gap-2">
                    <Checkbox checked={showRepeats} onCheckedChange={(c) => filter(apiOnly, !!c)} />
                    Show {plural(repeats, "repeat")} of the same call
                  </label>
                )}
                {har.skipped.length > 0 && (
                  <span className="text-muted-foreground">
                    Skipped: {har.skipped.map((s) => `${s.count} ${s.what}`).join(", ")}
                  </span>
                )}
              </div>
            )}

            <div className="overflow-y-auto flex-1 space-y-1 border rounded-md p-2">
              {Object.entries(grouped).map(([folder, items]) => (
                <div key={folder || "__root__"}>
                  {folder && (
                    <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide px-1 py-1 mt-1">
                      {folder}
                    </p>
                  )}
                  {items.map((req) => (
                    <label
                      key={req.id}
                      className="flex items-start gap-3 px-2 py-1.5 rounded hover:bg-muted/50 cursor-pointer"
                    >
                      <Checkbox
                        checked={selected.has(req.id)}
                        onCheckedChange={() => toggleSelect(req.id)}
                        className="mt-0.5"
                      />
                      <MethodBadge method={req.method} className="shrink-0" />
                      {/* The whole address on a line of its own: cut short, two requests to one host look the same. */}
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm [overflow-wrap:anywhere]">{req.name}</span>
                        <span className="block font-mono text-xs text-muted-foreground break-all">
                          {req.url}
                        </span>
                      </span>
                      {(req.unresolvedVariables?.length ?? 0) > 0 && (
                        <Badge
                          title={`Unresolved: ${req.unresolvedVariables!.join(", ")}`}
                          className={`${CHIP_COLORS.warning} border-0 text-[10px] shrink-0`}
                        >
                          {req.unresolvedVariables!.length} unresolved
                        </Badge>
                      )}
                      {(req.warnings?.length ?? 0) > 0 && (
                        <Badge
                          title={req.warnings!.join("\n")}
                          className={`${CHIP_COLORS.warning} border-0 text-[10px] shrink-0`}
                        >
                          note
                        </Badge>
                      )}
                    </label>
                  ))}
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="flex items-center justify-between pt-3 border-t shrink-0">
          <span className="text-xs text-muted-foreground">
            {suiteFile ? "" : selectedCount > 0 ? `${selectedCount} selected` : "No requests selected"}
          </span>
          <div className="flex gap-2">
            <Button variant="outline" onClick={handleClose}>
              Cancel
            </Button>
            {suiteFile ? (
              <Button onClick={handleOpenSuite} disabled={isParsing} className="gap-2">
                <Layers className="w-4 h-4" aria-hidden="true" />
                Open suite
              </Button>
            ) : (
              <Button
                onClick={handleImport}
                disabled={selectedCount === 0 || isParsing}
                className="gap-2"
              >
                <Upload className="w-4 h-4" />
                Import Selected ({selectedCount})
              </Button>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export default memo(ImportDialog);
