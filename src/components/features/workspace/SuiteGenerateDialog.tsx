import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AlertCircle, ChevronDown, Loader2 } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import ResultPanel from "@/components/features/curl/codegen/ResultPanel";
import { SELECT_CLASS } from "@/components/features/curl/codegen/AdvancedSection";
import type { SuiteSettings } from "@/lib/codegen/suite";
import { suiteFileName } from "@/lib/codegen/suite/fileName";
import { runSuite, SuiteStoppedError } from "@/lib/codegen/suite/run";
import { TARGETS, targetInfo, usesJavaFramework, type TargetId } from "@/lib/codegen/targets/info";
import {
  COMMANDS,
  settingProblems,
  suiteJob,
  type SettingField,
} from "@/lib/design/generateSettings";
import { readyList, readySummary, type ReadyLine } from "@/lib/design/ready";
import { chosenSecretValues } from "@/lib/design/setValue";
import { writeSuiteFile } from "@/lib/design/suiteFile";
import { JAVA_VERSIONS, resultFromTarget, type GeneratedResult } from "@/lib/utils/codeGeneration";
import { collectSecretValues, countVisibleRedactions } from "@/lib/utils/redaction";
import type { BatchItem } from "@/types/batch";
import type { SuiteDesign } from "@/types/design";
import { readTags } from "./BulkActions";
import { caseCount, plural } from "./counts";
import FrameworkFields from "./FrameworkFields";
import ReadyLines from "./ReadyLines";
import { useWorkspaceApi } from "./WorkspaceContext";

interface Made {
  result: GeneratedResult;
  lines: ReadyLine[];
  left: string[];
  summary: string;
  stops: boolean;
}

interface SuiteGenerateDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: BatchItem[];
  suite: SuiteDesign;
  settings: SuiteSettings;
  onSettings: (patch: Partial<SuiteSettings>) => void;
  lead: ReactNode;
}

const NAME_LABEL = {
  java: "Test class name",
  typescript: "Test suite name",
  python: "Test module name",
} as const;

/** A suite as a project: its settings, then its files with what they still need. */
export default function SuiteGenerateDialog({
  open,
  onOpenChange,
  items,
  suite,
  settings,
  onSettings,
  lead,
}: SuiteGenerateDialogProps) {
  const { workspace, goTo } = useWorkspaceApi()!;
  const [made, setMade] = useState<Made | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const run = useRef<AbortController | null>(null);
  const heading = useRef<HTMLSpanElement>(null);
  useEffect(() => () => run.current?.abort(), []);

  // The result belongs to the suite it was made from.
  useEffect(() => {
    run.current?.abort();
    setMade(null);
    setError("");
  }, [items, suite]);
  useEffect(() => {
    if (made) heading.current?.focus();
  }, [made]);

  const { target } = settings;
  const { language, description } = targetInfo(target);
  const problems = settingProblems(settings);
  const named = useMemo(() => items.some((i) => countVisibleRedactions(i.parsed) > 0), [items]);
  const secrets = useMemo(
    () => [
      ...new Set(
        items.flatMap((i) => [...collectSecretValues(i.parsed), ...chosenSecretValues(i.parsed)])
      ),
    ],
    [items]
  );
  const cases = useMemo(
    () => items.reduce((n, i) => n + caseCount(i.parsed, suite), 0),
    [items, suite]
  );
  const missing = useMemo(
    () => readyList(items, suite, null).filter((l) => l.kind === "stops").length,
    [items, suite]
  );
  const design = items.map((i) => i.parsed.test_design);
  const readsAnswers =
    suite.flows.length > 0 ||
    design.some(
      (d) =>
        d?.checks?.some((c) => !["header", "time", "contains", "empty"].includes(c.kind)) ||
        d?.cases?.fields.some((f) => f.place.startsWith("/"))
    );
  const hasBody = items.some((i) => i.parsed.data);

  const generate = async () => {
    if (Object.keys(problems).length || run.current) return;
    setError("");
    setBusy(true);
    const controller = new AbortController();
    run.current = controller;
    try {
      const job = suiteJob(items, suite, settings);
      const out = await runSuite(job, controller.signal);
      const lines = readyList(items, suite, { ...out, left: [] });
      const file = suiteFileName(suite.name);
      setMade({
        result: resultFromTarget(
          {
            files: [
              ...out.files,
              {
                tab: "suite",
                label: file,
                name: file,
                path: file,
                language: "json",
                content: writeSuiteFile(items, suite, settings),
                hint: "This suite, to open here again: requests, cases, checks and flows. It holds no secrets.",
              },
            ],
            warnings: [],
          },
          settings.className.trim(),
          settings.className.trim()
        ),
        lines,
        left: out.left,
        summary: readySummary(lines, out.needs.length, COMMANDS[target]),
        stops: lines.some((l) => l.kind === "stops"),
      });
    } catch (e) {
      if (e instanceof SuiteStoppedError) return;
      setError(e instanceof Error ? e.message : "Code could not be generated.");
    } finally {
      if (run.current === controller) run.current = null;
      setBusy(false);
    }
  };

  const text = (
    id: SettingField,
    label: string,
    value: string,
    onChange: (value: string) => void
  ) => (
    <div>
      <label htmlFor={`suite-${id}`} className="mb-1 block text-xs text-muted-foreground">
        {label}
      </label>
      <Input
        id={`suite-${id}`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`h-9 font-mono ${problems[id] ? "border-destructive" : ""}`}
        aria-invalid={problems[id] ? true : undefined}
        aria-describedby={problems[id] ? `suite-${id}-error` : undefined}
      />
      {problems[id] && (
        <p id={`suite-${id}-error`} className="mt-1 text-xs text-destructive">
          {problems[id]}
        </p>
      )}
    </div>
  );
  const pick = <K extends keyof SuiteSettings>(
    key: K,
    label: string,
    options: ReadonlyArray<readonly [SuiteSettings[K] & string, string]>
  ) => (
    <div>
      <label htmlFor={`suite-${key}`} className="mb-1 block text-xs text-muted-foreground">
        {label}
      </label>
      <select
        id={`suite-${key}`}
        className={SELECT_CLASS}
        value={settings[key] as string}
        onChange={(e) => onSettings({ [key]: e.target.value } as Partial<SuiteSettings>)}
      >
        {options.map(([value, name]) => (
          <option key={value} value={value}>
            {name}
          </option>
        ))}
      </select>
    </div>
  );

  const ticks: Array<
    ["assertStatus" | "secretsAsEnv" | "pojos" | "workflow" | "allure", string, string]
  > = [
    [
      "assertStatus",
      "Check the status code",
      "Fail a test when the status differs from its expected status",
    ],
    [
      "secretsAsEnv",
      "Read secrets from environment variables",
      named
        ? "Needed here: some values are only known by the name of their variable"
        : "Tokens, passwords and secret headers stay out of the code",
    ],
    ...(target === "java-restassured" && hasBody && settings.setup !== "single"
      ? (
          [
            ["pojos", "Request bodies as classes", "One class per body, with Lombok, in models/"],
          ] as const
        ).map((t) => [...t] as ["pojos", string, string])
      : []),
    ...(settings.setup !== "framework"
      ? ([
          ["workflow", "GitHub Actions file", "Runs the tests and lists the secrets to set"],
          ["allure", "Allure report", "Adds Allure to the project, with secrets hidden"],
        ] as Array<["workflow" | "allure", string, string]>)
      : []),
  ];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90vh] max-w-lg flex-col overflow-hidden md:max-w-3xl lg:max-w-5xl">
        <DialogHeader className="shrink-0">
          <DialogTitle>
            {made ? (
              <span ref={heading} tabIndex={-1} className="outline-none">
                Generated project
              </span>
            ) : (
              `Generate Code for ${plural(items.length, "Request")}`
            )}
          </DialogTitle>
        </DialogHeader>
        <p className="sr-only" aria-live="polite">
          {made ? `Code generation complete. ${made.summary}` : ""}
        </p>

        {!made ? (
          <>
            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto pr-2">
              {lead}
              <div>
                <label htmlFor="suite-target" className="mb-1 block text-sm font-medium">
                  Language &amp; framework
                </label>
                <select
                  id="suite-target"
                  className={`${SELECT_CLASS} max-w-sm`}
                  value={target}
                  aria-describedby="suite-target-description"
                  onChange={(e) => {
                    const next = e.target.value as TargetId;
                    onSettings({
                      target: next,
                      ...(next === "java-httpclient" &&
                        settings.javaVersion === "8" && { javaVersion: "11" }),
                    });
                  }}
                >
                  {TARGETS.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select>
                <p id="suite-target-description" className="mt-1 text-xs text-muted-foreground">
                  {description}
                </p>
              </div>
              {target === "java-httpclient" && readsAnswers && (
                <Alert variant="warning">
                  Java has no JSON reader of its own, so in this language body cases, checks inside
                  the answer and flows are left out. Every request, its status, and its header,
                  query and access cases are written.
                </Alert>
              )}
              {settings.setup === "framework" && (
                <FrameworkFields
                  target={target}
                  value={suite.framework}
                  onChange={(framework) => workspace.setSuite((s) => ({ ...s, framework }))}
                />
              )}
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {text("className", NAME_LABEL[language], settings.className, (className) =>
                  onSettings({ className })
                )}
                {usesJavaFramework(target) &&
                  pick("framework", "Test framework", [
                    ["testng", "TestNG"],
                    ["junit5", "JUnit 5"],
                  ])}
                {language === "java" &&
                  pick(
                    "javaVersion",
                    "Java version",
                    JAVA_VERSIONS.filter((v) => target !== "java-httpclient" || v !== "8").map(
                      (v) => [v, `Java ${v}`] as const
                    )
                  )}
                {items.length > 1 &&
                  pick("layout", "Files", [
                    ["single", "One file for all requests"],
                    [
                      "perRequest",
                      language === "java" ? "One class per request" : "One file per request",
                    ],
                  ])}
                {pick("log", "Request and response in the log", [
                  ["onFailure", "When a test fails"],
                  ["always", "Always"],
                  ["never", "Never"],
                ])}
                <div>
                  <label htmlFor="suite-tags" className="mb-1 block text-xs text-muted-foreground">
                    Tags of every test
                  </label>
                  <Input
                    id="suite-tags"
                    key={settings.tags.join()}
                    defaultValue={settings.tags.join(", ")}
                    placeholder="regression"
                    className="h-9 font-mono"
                    onBlur={(e) => onSettings({ tags: readTags(e.target.value) })}
                  />
                </div>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {ticks.map(([key, label, hint]) => {
                  const forced = key === "secretsAsEnv" && named;
                  return (
                    <label
                      key={key}
                      className={`flex items-start gap-2 ${forced ? "" : "cursor-pointer"}`}
                    >
                      <Checkbox
                        checked={forced || settings[key]}
                        disabled={forced}
                        onCheckedChange={(c) => onSettings({ [key]: !!c })}
                        className="mt-0.5"
                        aria-label={label}
                      />
                      <span>
                        <span className="text-sm">{label}</span>
                        <span className="block text-xs text-muted-foreground">{hint}</span>
                      </span>
                    </label>
                  );
                })}
              </div>
              {language === "java" && settings.setup !== "framework" && (
                <details className="group rounded-lg border">
                  <summary className="flex cursor-pointer items-center gap-2 px-3 py-2 text-sm font-medium">
                    <ChevronDown
                      className="h-4 w-4 -rotate-90 transition-transform group-open:rotate-0"
                      aria-hidden="true"
                    />
                    Maven project
                  </summary>
                  <div className="grid gap-3 border-t p-3 sm:grid-cols-3">
                    {(
                      [
                        ["groupId", "Group"],
                        ["artifactId", "Artifact"],
                        ["version", "Version"],
                      ] as const
                    ).map(([key, label]) => (
                      <div key={key}>
                        {text(key, label, settings.project[key], (value) =>
                          onSettings({ project: { ...settings.project, [key]: value } })
                        )}
                      </div>
                    ))}
                  </div>
                </details>
              )}
            </div>
            <div className="shrink-0 space-y-3 border-t pt-4">
              {error && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  {error}
                </div>
              )}
              <div className="flex flex-wrap items-center justify-end gap-2">
                <p className="mr-auto text-xs text-muted-foreground">
                  {[
                    plural(items.length, "request"),
                    cases > 0 && plural(cases, "case"),
                    suite.flows.length > 0 && plural(suite.flows.length, "flow"),
                  ]
                    .filter(Boolean)
                    .join(", ")}
                  {missing > 0 &&
                    `. ${plural(missing, "thing")} still ${missing === 1 ? "keeps" : "keep"} the tests from running.`}
                </p>
                {busy ? (
                  <Button variant="outline" onClick={() => run.current?.abort()}>
                    Stop
                  </Button>
                ) : (
                  <Button variant="outline" onClick={() => onOpenChange(false)}>
                    Cancel
                  </Button>
                )}
                <Button
                  onClick={() => void generate()}
                  disabled={busy || !items.length || Object.keys(problems).length > 0}
                  aria-busy={busy || undefined}
                  className="gap-2 shadow-md"
                >
                  {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                  {busy ? "Generating…" : "Generate Code"}
                </Button>
              </div>
            </div>
          </>
        ) : (
          <>
            <details
              className={`group shrink-0 rounded-lg border shadow-sm ${
                made.stops
                  ? "border-amber-500/40 bg-amber-500/10"
                  : "border-success/40 bg-success/10"
              }`}
            >
              <summary className="flex cursor-pointer items-center gap-2 px-3 py-2 text-sm font-medium">
                <ChevronDown
                  className="h-4 w-4 shrink-0 -rotate-90 transition-transform group-open:rotate-0"
                  aria-hidden="true"
                />
                <span className="flex-1">{made.summary}</span>
                {made.lines.length > 0 && (
                  <span className="text-xs font-normal text-muted-foreground">
                    {plural(made.lines.length, "line")}
                  </span>
                )}
              </summary>
              <div className="max-h-[35vh] overflow-y-auto border-t bg-background/60 p-3">
                <ReadyLines
                  lines={made.lines}
                  onGo={(at) => {
                    onOpenChange(false);
                    goTo(at);
                  }}
                />
              </div>
            </details>
            {made.left.length > 0 && (
              <Alert variant="warning" className="shrink-0">
                <p className="font-medium">Left out in {targetInfo(target).label}:</p>
                <ul className="max-h-24 list-inside list-disc overflow-y-auto text-xs">
                  {made.left.map((line, i) => (
                    <li key={i}>{line}</li>
                  ))}
                </ul>
              </Alert>
            )}
            <ResultPanel
              result={made.result}
              secretValues={secrets}
              zipName={suiteFileName(suite.name).replace(".curlcraft.json", ".zip")}
            />
            <div className="flex shrink-0 justify-between gap-2 border-t pt-4">
              <Button variant="outline" onClick={() => setMade(null)}>
                ← Back to Config
              </Button>
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                Close
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
