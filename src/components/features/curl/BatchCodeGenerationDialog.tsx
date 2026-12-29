import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { MethodBadge } from "@/components/ui/method-badge";
import { Loader2, AlertCircle } from "lucide-react";
import { collectSecretValues } from "@/lib/utils/redaction";
import {
  JAVA_VERSIONS,
  resultFromBatch,
  type GeneratedResult,
  type JavaVersion,
  type ResultFile,
} from "@/lib/utils/codeGeneration";
import { TARGETS, targetInfo, usesJavaFramework, type TargetId } from "@/lib/codegen/targets/info";
import {
  DEFAULT_BATCH_SETTINGS,
  type BatchJob,
  type BatchLayout,
  type BatchPom,
  type BatchSettings,
} from "@/lib/codegen/batch";
import { setTargetChoice, useTargetChoice } from "@/lib/codegen/targetChoice";
import { isBatchCancelled, runBatch } from "@/lib/codegen/runBatch";
import ResultPanel from "./codegen/ResultPanel";
import { SELECT_CLASS } from "./codegen/AdvancedSection";
import {
  javaIdentifierError,
  statusCodeError,
} from "@/lib/utils/codegenValidation";
import { deriveItemPath, suggestMethodNames } from "@/lib/hooks/useBatchEditor";
import { expectedStatus } from "@/lib/design/status";
import type { BatchItem } from "@/types/batch";

interface BatchCodeGenerationDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: BatchItem[];
  /** The test names to start with; made from the method and path when absent. */
  names?: Record<string, string>;
  /** Shown above the settings. */
  lead?: ReactNode;
}

interface GenerationFailure {
  name: string;
  message: string;
}

function FailureList({ failures }: { failures: GenerationFailure[] }) {
  if (failures.length === 0) return null;
  return (
    <ul className="space-y-0.5 text-xs">
      {failures.map((failure, i) => (
        <li key={i}>
          <span className="font-semibold">{failure.name}:</span> {failure.message}
        </li>
      ))}
    </ul>
  );
}

/** The status a request says it expects, or else its method's usual one. */
const usualStatus = ({ parsed }: BatchItem): string =>
  String(expectedStatus(parsed)[0]);

function BatchCodeGenerationDialog({
  open,
  onOpenChange,
  items,
  names,
  lead,
}: BatchCodeGenerationDialogProps) {
  const [step, setStep] = useState<"config" | "result">("config");
  const [className, setClassName] = useState("BatchApiTest");
  const [typedNames, setMethodNames] = useState<Record<string, string>>({});
  const suggested = useMemo(() => names ?? suggestMethodNames(items), [names, items]);
  const methodNames = useMemo(() => ({ ...suggested, ...typedNames }), [suggested, typedNames]);
  // Only statuses the user typed are stored; the rest follow each request's (possibly edited) method.
  const [statusOverrides, setStatusOverrides] = useState<Record<string, string>>({});
  const [failures, setFailures] = useState<GenerationFailure[]>([]);
  const [isGenerating, setIsGenerating] = useState(false);
  const [progress, setProgress] = useState(0);
  const [combinedCode, setCombinedCode] = useState("");
  const [combinedPom, setCombinedPom] = useState("");
  const [pomIsFull, setPomIsFull] = useState(false);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [envExample, setEnvExample] = useState("");
  const [framework, setFramework] = useState<BatchSettings["testFramework"]>("testng");
  // The layout the shown result was generated with; changing the setting afterwards must not relabel it.
  const [resultLayout, setResultLayout] = useState<BatchLayout>("single");
  // A target other than REST Assured returns its own files; REST Assured's are built from the fields above.
  const [files, setFiles] = useState<ResultFile[] | undefined>(undefined);
  const [ownSettings, setSettings] = useState<BatchSettings>(DEFAULT_BATCH_SETTINGS);
  const target = useTargetChoice();
  const settings: BatchSettings = { ...ownSettings, target };
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Set while a batch runs; aborting it stops the batch (Cancel, closing the dialog, leaving the page).
  const runRef = useRef<AbortController | null>(null);

  useEffect(() => () => runRef.current?.abort(), []);

  const updateSettings = (patch: Partial<BatchSettings>) =>
    setSettings((prev) => ({ ...prev, ...patch }));

  const restAssured = target === "java-restassured";
  const javaTarget = targetInfo(target).language === "java";
  const classLabel =
    targetInfo(target).language === "python"
      ? "Test Module Name"
      : targetInfo(target).language === "typescript"
        ? "Test Suite Name"
        : "Test Class Name";
  const methodLabel = javaTarget ? "Test method" : "Test name";
  const language = targetInfo(target).language;
  const perRequestLabel =
    language === "python"
      ? "One module per request"
      : language === "typescript"
        ? "One spec file per request"
        : "One class per request";

  const statusFor = (item: BatchItem) => statusOverrides[item.id] ?? usualStatus(item);

  // Every name must compile: a Java identifier, and no two methods in the class may share one.
  const classNameError = javaIdentifierError(className);
  const rowErrors = useMemo(() => {
    const seen = new Set<string>();
    return Object.fromEntries(
      items.map((item) => {
        const name = (methodNames[item.id] ?? "").trim();
        let method = javaIdentifierError(name);
        if (!method && seen.has(name)) method = "Already used by another request";
        if (!method) seen.add(name);
        // The expected status is only used when the status is checked.
        const status = settings.assertionRequired
          ? statusCodeError(statusOverrides[item.id] ?? usualStatus(item))
          : null;
        return [item.id, { method, status }] as const;
      })
    );
  }, [items, methodNames, statusOverrides, settings.assertionRequired]);
  const hasErrors =
    !!classNameError ||
    items.some((item) => rowErrors[item.id]?.method || rowErrors[item.id]?.status);

  // Secrets of every request in the batch, so values that no pattern recognises are still masked.
  const secretValues = useMemo(
    () => Array.from(new Set(items.flatMap((item) => collectSecretValues(item.parsed)))),
    [items]
  );

  const handleGenerateAll = async () => {
    if (hasErrors || runRef.current) return;
    setError(null);
    setNotice(null);
    setFailures([]);
    setIsGenerating(true);
    setProgress(0);
    const controller = new AbortController();
    runRef.current = controller;

    const job: BatchJob = {
      className: className.trim(),
      settings,
      items: items.map((item) => ({
        id: item.id,
        name: item.name,
        parsed: item.parsed,
        methodName: (methodNames[item.id] ?? "").trim(),
        statusCode: statusFor(item).trim(),
      })),
    };

    try {
      const result = await runBatch(job, { onProgress: setProgress, signal: controller.signal });
      setFailures(result.failures);
      if (result.failures.length === items.length) {
        // Nothing was generated: stay on the config step instead of presenting error comments as code.
        setError(
          items.length === 1
            ? "Code generation failed."
            : `Code generation failed for all ${items.length} requests.`
        );
        return;
      }
      setCombinedCode(result.code);
      setCombinedPom(result.pomXml);
      setPomIsFull(result.pomIsFull);
      setWarnings(result.warnings);
      setEnvExample(result.envExample);
      setFiles(result.files);
      setFramework(settings.testFramework);
      setResultLayout(settings.layout ?? "single");
      setStep("result");
    } catch (e) {
      if (isBatchCancelled(e)) {
        setNotice("Generation stopped. Nothing was generated.");
      } else {
        setError(e instanceof Error ? e.message : "Code generation failed.");
      }
    } finally {
      if (runRef.current === controller) runRef.current = null;
      setIsGenerating(false);
    }
  };

  const handleStop = () => runRef.current?.abort();

  // The combined class as a result, so it is shown, copied and downloaded exactly like a single
  // request's (secrets masked on screen, "Copy redacted" by default, "Copy with secrets" on request).
  const batchResult = useMemo<GeneratedResult>(
    () =>
      resultFromBatch(
        {
          code: combinedCode,
          pomXml: combinedPom,
          pomIsFull,
          envExample,
          warnings,
          ...(files ? { files } : {}),
        },
        className.trim(),
        framework
      ),
    // className is read when the result is produced; editing it on the config step must not rename it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [files, combinedCode, combinedPom, pomIsFull, warnings, envExample, framework]
  );

  const handleClose = () => {
    runRef.current?.abort();
    onOpenChange(false);
    setNotice(null);
    setStep("config");
    setCombinedCode("");
    setCombinedPom("");
    setEnvExample("");
    setFiles(undefined);
    setError(null);
    setFailures([]);
    setProgress(0);
  };

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="max-w-3xl max-h-[85vh] overflow-hidden flex flex-col">
        <DialogHeader>
          <DialogTitle>
            {step === "config"
              ? `Generate Code for ${items.length} Request${items.length !== 1 ? "s" : ""}`
              : "Generated Batch Code"}
          </DialogTitle>
        </DialogHeader>

        {step === "config" ? (
          <div className="flex-1 overflow-y-auto space-y-4">
            {lead}
            {error && (
              <div
                role="alert"
                className="flex items-start gap-2 p-3 bg-destructive/10 text-destructive rounded-md text-sm border border-destructive/30"
              >
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                <div className="min-w-0 space-y-1">
                  <p className="font-medium">{error}</p>
                  <FailureList failures={failures} />
                </div>
              </div>
            )}

            {notice && (
              <p role="status" className="p-3 rounded-md text-sm border bg-muted/50">
                {notice}
              </p>
            )}

            <div>
              <label htmlFor="batch-class-name" className="text-sm font-medium mb-2 block">
                {classLabel}
              </label>
              <Input
                id="batch-class-name"
                value={className}
                onChange={(e) => setClassName(e.target.value)}
                placeholder="BatchApiTest"
                className="font-mono"
                aria-invalid={classNameError ? true : undefined}
                aria-describedby={classNameError ? "batch-class-name-error" : undefined}
              />
              {classNameError && (
                <p id="batch-class-name-error" className="text-xs text-destructive mt-1">
                  {classNameError}
                </p>
              )}
            </div>

            <fieldset className="space-y-3" disabled={isGenerating}>
              <legend className="text-sm font-medium mb-1">Settings for every test</legend>
              <div>
                <label htmlFor="batch-target" className="text-xs text-muted-foreground mb-1 block">
                  Language &amp; framework
                </label>
                <select
                  id="batch-target"
                  className={SELECT_CLASS}
                  value={target}
                  aria-describedby="batch-target-description"
                  onChange={(e) => setTargetChoice(e.target.value as TargetId)}
                >
                  {TARGETS.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select>
                <p id="batch-target-description" className="text-xs text-muted-foreground mt-1">
                  {targetInfo(target).description}
                </p>
              </div>
              <div>
                <label htmlFor="batch-layout" className="text-xs text-muted-foreground mb-1 block">
                  Files
                </label>
                <select
                  id="batch-layout"
                  className={SELECT_CLASS}
                  value={settings.layout ?? "single"}
                  aria-describedby="batch-layout-description"
                  onChange={(e) => updateSettings({ layout: e.target.value as BatchLayout })}
                >
                  <option value="single">One file for all requests</option>
                  <option value="perRequest">{perRequestLabel}</option>
                </select>
                <p id="batch-layout-description" className="text-xs text-muted-foreground mt-1">
                  {(settings.layout ?? "single") === "perRequest"
                    ? `Each request gets its own test file, named after its test. Download All saves them as ${className.trim() || "api-tests"}.zip.`
                    : `Every request is a ${javaTarget ? "method" : "test"} in one file.`}
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {usesJavaFramework(target) && (
                  <div>
                    <label
                      htmlFor="batch-framework"
                      className="text-xs text-muted-foreground mb-1 block"
                    >
                      Test framework
                    </label>
                    <select
                      id="batch-framework"
                      className={SELECT_CLASS}
                      value={settings.testFramework}
                      onChange={(e) =>
                        updateSettings({
                          testFramework: e.target.value as BatchSettings["testFramework"],
                        })
                      }
                    >
                      <option value="testng">TestNG</option>
                      <option value="junit5">JUnit 5</option>
                    </select>
                  </div>
                )}
                {restAssured && (
                  <div>
                    <label htmlFor="batch-pom" className="text-xs text-muted-foreground mb-1 block">
                      pom.xml
                    </label>
                    <select
                      id="batch-pom"
                      className={SELECT_CLASS}
                      value={settings.pom}
                      onChange={(e) => updateSettings({ pom: e.target.value as BatchPom })}
                    >
                      <option value="dependencies">Dependencies only</option>
                      <option value="full">Full project file</option>
                      <option value="none">None</option>
                    </select>
                  </div>
                )}
                {javaTarget && (
                  <div>
                    <label
                      htmlFor="batch-java"
                      className="text-xs text-muted-foreground mb-1 block"
                    >
                      Java version
                    </label>
                    <select
                      id="batch-java"
                      className={SELECT_CLASS}
                      value={settings.javaVersion}
                      disabled={restAssured && settings.pom === "none"}
                      onChange={(e) =>
                        updateSettings({ javaVersion: e.target.value as JavaVersion })
                      }
                    >
                      {JAVA_VERSIONS.map((v) => (
                        <option key={v} value={v}>
                          Java {v}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {(
                  [
                    [
                      "assertionRequired",
                      "Check the status code",
                      "Fail a test when the status differs from its expected status",
                    ],
                    [
                      "loggingRequired",
                      "Log requests and responses",
                      "Print each request and response while the tests run",
                    ],
                    [
                      "useFluentApi",
                      "given / when / then style",
                      "Write each request as one given().when().then() chain",
                    ],
                    [
                      "secretsAsEnv",
                      "Read secrets from environment variables",
                      "Tokens, passwords and secret headers stay out of the code",
                    ],
                  ] as const
                )
                  .filter(([key]) => restAssured || key !== "useFluentApi")
                  .map(([key, label, hint]) => (
                    <label key={key} className="flex items-start gap-2 cursor-pointer">
                      <Checkbox
                        checked={settings[key]}
                        onCheckedChange={(c) => updateSettings({ [key]: !!c })}
                        className="mt-0.5"
                        aria-label={label}
                      />
                      <span>
                        <span className="text-sm">{label}</span>
                        <span className="block text-xs text-muted-foreground">{hint}</span>
                      </span>
                    </label>
                  ))}
              </div>
            </fieldset>

            <div className="space-y-2">
              <p className="text-sm font-medium">
                {javaTarget ? "Methods" : "Tests"} and expected status
              </p>
              <div className="border rounded-md overflow-hidden max-h-64 overflow-y-auto">
                {/* Column labels (from sm up; below that each input carries its own small label). */}
                <div
                  aria-hidden="true"
                  className="hidden sm:flex items-center gap-x-3 px-3 py-1.5 border-b bg-muted/50 text-xs font-medium text-muted-foreground"
                >
                  <span className="flex-1 min-w-[8rem]">Request</span>
                  <span className="w-48 shrink-0">{methodLabel}</span>
                  <span className="w-24 shrink-0">Expected status</span>
                </div>
                {items.map((item, index) => {
                  const errors = rowErrors[item.id];
                  return (
                    <div
                      key={item.id}
                      className="flex flex-wrap items-start gap-x-3 gap-y-1 px-3 py-2 border-b last:border-0"
                    >
                      <div className="flex flex-1 min-w-[8rem] items-center gap-2 mt-1">
                        <MethodBadge method={item.parsed.method || "GET"} className="shrink-0" />
                        <span className="text-xs text-muted-foreground truncate">
                          {deriveItemPath(item.parsed, index)}
                        </span>
                      </div>
                      <div className="w-full sm:w-48 shrink-0">
                        <label
                          htmlFor={`method-name-${item.id}`}
                          className="sm:sr-only block text-xs text-muted-foreground mb-0.5"
                        >
                          {methodLabel}
                        </label>
                        <Input
                          id={`method-name-${item.id}`}
                          value={methodNames[item.id] ?? ""}
                          onChange={(e) =>
                            setMethodNames((prev) => ({ ...prev, [item.id]: e.target.value }))
                          }
                          className="font-mono text-xs h-7"
                          placeholder="methodName"
                          aria-label={`Method name for ${item.name}`}
                          aria-invalid={errors?.method ? true : undefined}
                          aria-describedby={errors?.method ? `method-error-${item.id}` : undefined}
                        />
                        {errors?.method && (
                          <p
                            id={`method-error-${item.id}`}
                            className="text-xs text-destructive mt-1"
                          >
                            {errors.method}
                          </p>
                        )}
                      </div>
                      <div className="w-full sm:w-24 shrink-0">
                        <label
                          htmlFor={`status-${item.id}`}
                          className="sm:sr-only block text-xs text-muted-foreground mb-0.5"
                        >
                          Expected status
                        </label>
                        <Input
                          id={`status-${item.id}`}
                          type="number"
                          inputMode="numeric"
                          min={100}
                          max={599}
                          value={statusFor(item)}
                          onChange={(e) =>
                            setStatusOverrides((prev) => ({ ...prev, [item.id]: e.target.value }))
                          }
                          className="font-mono text-xs h-7"
                          placeholder="200"
                          aria-label={`Expected status for ${item.name}`}
                          aria-invalid={errors?.status ? true : undefined}
                          aria-describedby={errors?.status ? `status-error-${item.id}` : undefined}
                        />
                        {errors?.status && (
                          <p
                            id={`status-error-${item.id}`}
                            className="text-xs text-destructive mt-1"
                          >
                            {errors.status}
                          </p>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t">
              {isGenerating ? (
                <Button variant="outline" onClick={handleStop}>
                  Stop
                </Button>
              ) : (
                <Button variant="outline" onClick={handleClose}>
                  Cancel
                </Button>
              )}
              <Button
                onClick={handleGenerateAll}
                disabled={isGenerating || hasErrors}
                className="gap-2"
              >
                {isGenerating ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Generating... ({progress}/{items.length})
                  </>
                ) : (
                  "Generate All"
                )}
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex-1 overflow-hidden flex flex-col">
            {failures.length > 0 && (
              <div
                role="alert"
                className="flex items-start gap-2 p-3 mb-3 bg-destructive/10 text-destructive rounded-md text-sm border border-destructive/30"
              >
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                <div className="min-w-0 space-y-1">
                  <p className="font-medium">
                    Code could not be generated for {failures.length} of {items.length} requests.{" "}
                    {files
                      ? "They were left out of the generated tests."
                      : "They appear below as comments and have no test method."}
                  </p>
                  <FailureList failures={failures} />
                </div>
              </div>
            )}
            <ResultPanel
              result={batchResult}
              secretValues={secretValues}
              testTabLabel="Combined Test Class"
              zipName={
                resultLayout === "perRequest" ? `${className.trim() || "api-tests"}.zip` : undefined
              }
            />

            <div className="flex justify-between pt-3 border-t mt-3">
              <Button variant="outline" onClick={() => setStep("config")}>
                Back to Config
              </Button>
              <Button variant="outline" onClick={handleClose}>
                Close
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

export default memo(BatchCodeGenerationDialog);
