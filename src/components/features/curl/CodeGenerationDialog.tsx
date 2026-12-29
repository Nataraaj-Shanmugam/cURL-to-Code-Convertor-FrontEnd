import { useState, useRef, useEffect, useMemo, memo, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { AlertCircle, MessageSquare, ShieldAlert } from "lucide-react";
import { generateResponse } from "@/lib/codegen";
import { TARGETS, targetInfo, usesJavaFramework, type TargetId } from "@/lib/codegen/targets/info";
import type { ParsedCurl } from "@/types/curl";
import FeedbackDialog from "@/components/features/feedback/FeedbackDialog";
import { setTargetChoice, useTargetChoice } from "@/lib/codegen/targetChoice";
import { defaultStatusForMethod } from "@/lib/utils/codegenValidation";
import { collectSecretValues, countVisibleRedactions } from "@/lib/utils/redaction";
import { loadCodegenChoices, saveCodegenChoices } from "@/lib/utils/codegenChoices";
import { detectDataFormat } from "@/lib/utils/dataFormatDetector";
import {
  ADVANCED_FIELDS,
  DEFAULT_FORM,
  buildGenerateConfig,
  defaultArtifactId,
  effectiveOption,
  generateForTarget,
  isNonBodyMethod,
  isRestAssured,
  readGenerateResponse,
  requestSignature,
  validateForm,
  type CodeGenForm,
  type FormField,
  type GeneratedResult,
  type TestFramework,
} from "@/lib/utils/codeGeneration";
import { RadioGroup } from "@/components/ui/radio-group";
import RadioCard from "./codegen/RadioCard";
import AdvancedSection, { SELECT_CLASS } from "./codegen/AdvancedSection";
import ResultPanel from "./codegen/ResultPanel";

interface CodeGenerationDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  parsedData: ParsedCurl;
  /** Overrides the default rule (no POJOs for GET/DELETE/HEAD/OPTIONS). */
  isPojoDisabled?: boolean;
  /** Test name and expected status, when the request says them. */
  initial?: Partial<Pick<CodeGenForm, "methodName" | "statusCode">>;
  /** Shown above the settings. */
  lead?: ReactNode;
}

/** DOM id of each field, so a failed submit can move focus to the first one that needs fixing. */
const FIELD_IDS: Record<FormField, string> = {
  option: "option-full",
  className: "class-name",
  methodName: "method-name",
  pojoClassName: "pojo-class-name",
  statusCode: "status-code",
  maxResponseTimeMs: "max-response-time",
  groupId: "pom-group-id",
  artifactId: "pom-artifact-id",
  version: "pom-version",
};

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} className="text-xs text-destructive mt-1">
      {message}
    </p>
  );
}

function CodeGenerationDialogInner({
  open,
  onOpenChange,
  parsedData,
  isPojoDisabled,
  initial,
  lead,
}: CodeGenerationDialogProps) {
  // Opens on the last generation type and language picked (a full REST Assured class the first time).
  const [typedForm, setForm] = useState<CodeGenForm>(() => ({
    ...DEFAULT_FORM,
    option: loadCodegenChoices().option,
    ...initial,
  }));
  const [touched, setTouched] = useState<ReadonlySet<FormField>>(new Set());
  const target = useTargetChoice();
  // The status and the project name follow the request's method and the language until the user types their own.
  const form: CodeGenForm = {
    ...typedForm,
    target,
    ...(touched.has("statusCode") || initial?.statusCode ? {} : { statusCode: defaultStatusForMethod(parsedData.method) }),
    ...(touched.has("artifactId") ? {} : { artifactId: defaultArtifactId(target) }),
  };
  const [attempted, setAttempted] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [focusField, setFocusField] = useState<FormField | null>(null);

  const [currentStep, setCurrentStep] = useState<"config" | "result">("config");
  const [result, setResult] = useState<GeneratedResult | null>(null);
  const [error, setError] = useState("");
  const [generating, setGenerating] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  /** Counts generate runs, so a run that finishes after the request changed (or after a newer run) is dropped. */
  const runRef = useRef(0);

  const errorRef = useRef<HTMLDivElement>(null);
  const resultHeadingRef = useRef<HTMLSpanElement>(null);

  const secretValues = useMemo(() => collectSecretValues(parsedData), [parsedData]);
  const redactedCount = countVisibleRedactions(parsedData);
  const pojoDisabled = isPojoDisabled ?? isNonBodyMethod(parsedData.method);
  const detectedFormat = useMemo(() => detectDataFormat(parsedData), [parsedData]);
  const effectiveFormat = form.dataFormatOverride ?? detectedFormat;

  // Errors are derived from the fields in use right now, never stored (a hidden field cannot block Generate).
  const errors = validateForm(form, { pojoDisabled });
  const shownErrors = Object.fromEntries(
    Object.entries(errors).filter(([field]) => attempted || touched.has(field as FormField))
  ) as Partial<Record<FormField, string>>;
  const errorCount = Object.keys(errors).length;

  const patchForm = (patch: Partial<CodeGenForm>, touchedField?: FormField) => {
    setForm((prev) => ({ ...prev, ...patch }));
    if (touchedField) setTouched((prev) => new Set(prev).add(touchedField));
    setError("");
  };

  // The result belongs to the request it was generated from. When the request is edited, drop the result
  // and any call still in flight; the config the user chose stays.
  const signature = useMemo(() => requestSignature(parsedData), [parsedData]);
  const lastSignature = useRef(signature);
  useEffect(() => {
    if (lastSignature.current === signature) return;
    lastSignature.current = signature;
    runRef.current++;
    setGenerating(false);
    setResult(null);
    setCurrentStep("config");
    setError("");
  }, [signature]);

  // Move focus to the result area when generation completes so screen readers announce it
  useEffect(() => {
    if (currentStep === "result") resultHeadingRef.current?.focus();
  }, [currentStep]);

  // A failed generate is shown at the footer; make sure it is on screen.
  useEffect(() => {
    if (error) errorRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [error]);

  // After a failed submit, move focus to the first field that needs fixing (its section is opened first).
  useEffect(() => {
    if (!focusField) return;
    const el = document.getElementById(FIELD_IDS[focusField]);
    el?.scrollIntoView?.({ block: "center" });
    el?.focus();
    setFocusField(null);
  }, [focusField, advancedOpen]);

  const handleGenerateCodeWithConfig = async () => {
    setError("");
    const firstError = Object.keys(errors)[0] as FormField | undefined;
    if (firstError) {
      setAttempted(true);
      if (ADVANCED_FIELDS.some((f) => errors[f])) setAdvancedOpen(true);
      setFocusField(firstError);
      return;
    }

    // Generation runs in the browser. REST Assured is synchronous; another target's generator is loaded first.
    const run = ++runRef.current;
    const fail = (err: unknown) => {
      const reason = err instanceof Error && err.message ? `: ${err.message}` : ".";
      setError(`Code could not be generated${reason}`);
    };
    if (restAssured) {
      try {
        const config = buildGenerateConfig(form, { dataFormat: effectiveFormat, pojoDisabled });
        setResult(readGenerateResponse(generateResponse(parsedData, config), config));
        setCurrentStep("result");
      } catch (err: unknown) {
        fail(err);
      }
      return;
    }
    setGenerating(true);
    try {
      const next = await generateForTarget(form, parsedData);
      if (run !== runRef.current) return;
      setResult(next);
      setCurrentStep("result");
    } catch (err: unknown) {
      if (run === runRef.current) fail(err);
    } finally {
      if (run === runRef.current) setGenerating(false);
    }
  };

  const handleBack = () => {
    setCurrentStep("config");
    setError("");
  };

  /**
   * Closing keeps the config and any generated result (they are dropped only if the request is edited), so Esc or a
   * stray click never throws work away.
   */
  const handleClose = () => onOpenChange(false);

  const selectOption = (option: "full" | "method") => {
    patchForm({ option });
    saveCodegenChoices({ option });
  };
  const restAssured = isRestAssured(form);
  const option = effectiveOption(form);
  const language = targetInfo(form.target).language;
  const javaFramework = usesJavaFramework(form.target);
  const fieldClass = (field: FormField) =>
    `font-mono ${shownErrors[field] ? "border-destructive" : ""}`;

  return (
    <Dialog open={open} onOpenChange={(next) => !next && handleClose()}>
      <DialogContent className="max-w-lg md:max-w-3xl lg:max-w-5xl max-h-[90vh] overflow-hidden flex flex-col">
        <DialogHeader className="shrink-0">
          <DialogTitle>
            {currentStep === "config" ? (
              "Code Generation Configuration"
            ) : (
              // tabIndex -1 allows programmatic focus without entering the tab order
              <span ref={resultHeadingRef} tabIndex={-1} className="outline-none">
                Generated Code
              </span>
            )}
          </DialogTitle>
        </DialogHeader>

        {/* Screen-reader live region */}
        <div aria-live="polite" aria-atomic="true" className="sr-only">
          {currentStep === "result"
            ? "Code generation complete. Review the generated code below."
            : error
              ? `Error: ${error}`
              : ""}
        </div>

        {redactedCount > 0 && (
          <div
            role="alert"
            className="shrink-0 flex items-start gap-2 p-3 rounded-md border border-amber-500/40 bg-amber-500/10 text-sm text-amber-900 dark:text-amber-200"
          >
            <ShieldAlert className="w-4 h-4 mt-0.5 flex-shrink-0" aria-hidden="true" />
            <span>
              {redactedCount} secret value{redactedCount === 1 ? " was" : "s were"} redacted from
              this request and not re-entered. The generated code will contain{" "}
              <code className="font-mono">[REDACTED]</code> in their place.
            </span>
          </div>
        )}

        {currentStep === "config" ? (
          <>
            <div className="space-y-6 overflow-y-auto flex-1 min-h-0 pr-2">
              {lead}
              {/* Language and framework */}
              <div className="space-y-2">
                <label htmlFor="target" className="text-sm font-medium block">
                  Language &amp; framework
                </label>
                <select
                  id="target"
                  className={`${SELECT_CLASS} max-w-sm`}
                  value={form.target}
                  onChange={(e) => {
                    setTargetChoice(e.target.value as TargetId);
                    setError("");
                  }}
                  aria-describedby="target-description"
                >
                  {TARGETS.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select>
                <p id="target-description" className="text-xs text-muted-foreground">
                  {targetInfo(form.target).description}
                </p>
              </div>

              {/* Generation Type Selection (REST Assured only: the other targets write a whole test file) */}
              {restAssured && (
                <div className="space-y-3">
                  <p id="generation-type-label" className="text-sm font-medium">
                    Generation Type <span className="text-destructive">*</span>
                  </p>

                  <RadioGroup
                    value={form.option}
                    onValueChange={(next) => selectOption(next as "full" | "method")}
                    aria-labelledby="generation-type-label"
                    aria-required="true"
                    aria-invalid={shownErrors.option ? true : undefined}
                    aria-describedby={shownErrors.option ? "option-error" : undefined}
                  >
                    <RadioCard
                      id="option-full"
                      value="full"
                      selected={form.option === "full"}
                      title="Full Test Class"
                    >
                      <p>Complete Java class with imports, @BeforeClass setup, and @Test method</p>
                    </RadioCard>
                    <RadioCard
                      id="option-method"
                      value="method"
                      selected={form.option === "method"}
                      title="Test Method Only"
                    >
                      <p>Just the @Test method with required imports</p>
                    </RadioCard>
                  </RadioGroup>
                  <FieldError id="option-error" message={shownErrors.option} />
                </div>
              )}

              {/* Configuration Options */}
              {option && (
                <div className="space-y-4 p-4 border rounded-lg bg-muted/30">
                  <h3 className="font-semibold text-sm">Configuration</h3>

                  {option === "full" && (
                    <div>
                      <label htmlFor="class-name" className="text-sm font-medium mb-2 block">
                        {language === "java"
                          ? "Test Class Name"
                          : language === "typescript"
                            ? "Test Suite Name"
                            : "Test Module Name"}{" "}
                        <span className="text-destructive">*</span>
                      </label>
                      <Input
                        id="class-name"
                        value={form.className}
                        onChange={(e) => patchForm({ className: e.target.value }, "className")}
                        placeholder="ApiTest"
                        className={fieldClass("className")}
                        aria-invalid={!!shownErrors.className}
                        aria-describedby={shownErrors.className ? "class-name-error" : undefined}
                      />
                      <FieldError id="class-name-error" message={shownErrors.className} />
                      {language !== "java" && (
                        <p className="text-xs text-muted-foreground mt-1">
                          {language === "typescript"
                            ? "Names the test.describe block and the spec file (ApiTest → api-test.spec.ts)"
                            : "Names the test file (ApiTest → test_api_test.py)"}
                        </p>
                      )}
                    </div>
                  )}

                  <div>
                    <label htmlFor="method-name" className="text-sm font-medium mb-2 block">
                      {language === "java" ? "Method Name" : "Test Name"}{" "}
                      <span className="text-destructive">*</span>
                    </label>
                    <Input
                      id="method-name"
                      value={form.methodName}
                      onChange={(e) => patchForm({ methodName: e.target.value }, "methodName")}
                      placeholder="testApiRequest"
                      className={fieldClass("methodName")}
                      aria-invalid={!!shownErrors.methodName}
                      aria-describedby={shownErrors.methodName ? "method-name-error" : undefined}
                    />
                    <FieldError id="method-name-error" message={shownErrors.methodName} />
                    {language === "python" && (
                      <p className="text-xs text-muted-foreground mt-1">
                        Written in snake_case with a test_ prefix (testApiRequest →
                        test_api_request)
                      </p>
                    )}
                  </div>

                  {/* POJO Generation (REST Assured only) */}
                  {restAssured && (
                    <div
                      className={`space-y-3 p-3 border rounded-md ${pojoDisabled ? "opacity-60" : ""}`}
                    >
                      <label
                        className={`flex items-start gap-3 ${pojoDisabled ? "cursor-not-allowed" : "cursor-pointer"}`}
                      >
                        <Checkbox
                          checked={form.needPojo && !pojoDisabled}
                          disabled={pojoDisabled}
                          onCheckedChange={(checked) => patchForm({ needPojo: !!checked })}
                          className="mt-0.5"
                          aria-label="Generate POJO Classes"
                        />
                        <div className="flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-medium">Generate POJO Classes</span>
                            {pojoDisabled && (
                              <Badge variant="secondary" className="text-xs">
                                Not available for GET/DELETE/HEAD
                              </Badge>
                            )}
                          </div>
                          <p className="text-xs text-muted-foreground mt-1">
                            Create Lombok-based POJOs with @Data and @Builder annotations
                          </p>
                        </div>
                      </label>

                      {form.needPojo && !pojoDisabled && (
                        <div className="pl-7 pt-2">
                          <label
                            htmlFor="pojo-class-name"
                            className="text-sm font-medium mb-2 block"
                          >
                            POJO Class Name <span className="text-destructive">*</span>
                          </label>
                          <Input
                            id="pojo-class-name"
                            value={form.pojoClassName}
                            onChange={(e) =>
                              patchForm({ pojoClassName: e.target.value }, "pojoClassName")
                            }
                            placeholder="RequestBody"
                            className={fieldClass("pojoClassName")}
                            aria-invalid={!!shownErrors.pojoClassName}
                            aria-describedby={
                              shownErrors.pojoClassName ? "pojo-class-name-error" : undefined
                            }
                          />
                          <FieldError
                            id="pojo-class-name-error"
                            message={shownErrors.pojoClassName}
                          />
                          <p className="text-xs text-muted-foreground mt-1">
                            Base name for your POJO classes (e.g., UserRequest, OrderDetails)
                          </p>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Additional Options */}
                  <div className="space-y-3">
                    <label className="flex items-start gap-3 cursor-pointer">
                      <Checkbox
                        checked={form.assertionRequired}
                        onCheckedChange={(checked) => patchForm({ assertionRequired: !!checked })}
                        className="mt-0.5"
                        aria-label="Include Assertions"
                      />
                      <div className="flex-1">
                        <span className="text-sm font-medium">Include Assertions</span>
                        <p className="text-xs text-muted-foreground mt-1">
                          Fail the test when the response status differs from the expected one
                        </p>
                      </div>
                    </label>

                    {form.assertionRequired && (
                      <div className="pl-7">
                        <label htmlFor="status-code" className="text-sm font-medium mb-2 block">
                          Expected Status Code
                        </label>
                        <Input
                          id="status-code"
                          type="number"
                          value={form.statusCode}
                          onChange={(e) => patchForm({ statusCode: e.target.value }, "statusCode")}
                          placeholder={defaultStatusForMethod(parsedData.method)}
                          min="100"
                          max="599"
                          className={`w-32 ${shownErrors.statusCode ? "border-destructive" : ""}`}
                          aria-invalid={!!shownErrors.statusCode}
                          aria-describedby={
                            shownErrors.statusCode ? "status-code-error" : undefined
                          }
                        />
                        <FieldError id="status-code-error" message={shownErrors.statusCode} />
                      </div>
                    )}

                    <label className="flex items-start gap-3 cursor-pointer">
                      <Checkbox
                        checked={form.loggingRequired}
                        onCheckedChange={(checked) => patchForm({ loggingRequired: !!checked })}
                        className="mt-0.5"
                        aria-label="Include Logging"
                      />
                      <div className="flex-1">
                        <span className="text-sm font-medium">Include Logging</span>
                        <p className="text-xs text-muted-foreground mt-1">
                          Add console output for debugging
                        </p>
                      </div>
                    </label>
                  </div>

                  {/* Test style */}
                  <fieldset className="space-y-3">
                    <legend className="text-sm font-medium mb-1">Test style</legend>
                    {javaFramework && (
                      <div className="max-w-xs">
                        <label
                          htmlFor="test-framework"
                          className="text-xs text-muted-foreground mb-1 block"
                        >
                          Test framework
                        </label>
                        <select
                          id="test-framework"
                          className={SELECT_CLASS}
                          value={form.testFramework}
                          onChange={(e) =>
                            patchForm({ testFramework: e.target.value as TestFramework })
                          }
                        >
                          <option value="testng">TestNG</option>
                          <option value="junit5">JUnit 5</option>
                        </select>
                      </div>
                    )}
                    {(
                      [
                        ...(restAssured
                          ? ([
                              [
                                "fluentStyle",
                                "given / when / then style",
                                "Write the request as one given().when().then() chain",
                              ],
                            ] as const)
                          : []),
                        [
                          "secretsAsEnv",
                          "Read secrets from environment variables",
                          "Tokens, passwords and secret headers stay out of the code",
                        ],
                      ] as const
                    ).map(([key, label, hint]) => (
                      <label key={key} className="flex items-start gap-3 cursor-pointer">
                        <Checkbox
                          checked={form[key]}
                          onCheckedChange={(checked) => patchForm({ [key]: !!checked })}
                          className="mt-0.5"
                          aria-label={label}
                        />
                        <div className="flex-1">
                          <span className="text-sm font-medium">{label}</span>
                          <p className="text-xs text-muted-foreground mt-1">{hint}</p>
                        </div>
                      </label>
                    ))}
                  </fieldset>

                  <AdvancedSection
                    open={advancedOpen}
                    onOpenChange={setAdvancedOpen}
                    form={form}
                    onChange={patchForm}
                    errors={shownErrors}
                    detectedFormat={detectedFormat}
                    effectiveFormat={effectiveFormat}
                  />
                </div>
              )}
            </div>

            {/* Pinned footer: Generate stays visible however long the form is. */}
            <div className="shrink-0 border-t pt-4 space-y-3">
              {(error || (attempted && errorCount > 0)) && (
                <div
                  ref={errorRef}
                  role="alert"
                  className="flex items-start gap-2 p-3 bg-destructive/10 text-destructive rounded-md text-sm border border-destructive/30"
                >
                  <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" aria-hidden="true" />
                  <span>
                    {error ||
                      `Fix the ${errorCount} highlighted field${errorCount === 1 ? "" : "s"} above, then generate again.`}
                  </span>
                </div>
              )}
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={handleClose}>
                  Cancel
                </Button>
                <Button
                  onClick={() => void handleGenerateCodeWithConfig()}
                  disabled={!option || generating}
                  aria-busy={generating || undefined}
                  className="bg-primary"
                >
                  {generating ? "Generating…" : "Generate Code"}
                </Button>
              </div>
            </div>
          </>
        ) : (
          <>
            {result && <ResultPanel result={result} secretValues={secretValues} />}
            <div className="shrink-0 flex justify-between gap-2 pt-4 border-t">
              <Button variant="outline" onClick={handleBack}>
                ← Back to Config
              </Button>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  onClick={() => setFeedbackOpen(true)}
                  className="text-muted-foreground hover:text-foreground"
                >
                  <MessageSquare className="w-4 h-4 mr-2" />
                  Feedback
                </Button>
                <Button variant="outline" onClick={handleClose}>
                  Close
                </Button>
              </div>
            </div>
          </>
        )}
      </DialogContent>

      <FeedbackDialog
        open={feedbackOpen}
        onOpenChange={setFeedbackOpen}
        generatedCode={result?.testCode ?? ""}
        knownSecrets={secretValues}
      />
    </Dialog>
  );
}

export default memo(CodeGenerationDialogInner);
