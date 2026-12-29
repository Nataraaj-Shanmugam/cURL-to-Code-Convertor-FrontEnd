import { Fragment, useEffect, useMemo, useRef, useState, useId } from "react";
import { downloadZip } from "@/lib/utils/zip";
import { CheckCircle2, Copy, Download, DownloadCloud, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { MASK, redactText } from "@/lib/utils/redaction";
import {
  downloadTextFile,
  ENV_FILE_HINT,
  ENV_FILE_NAME,
  downloadPlan,
  resultFiles,
  type GeneratedResult,
  type ResultTab,
} from "@/lib/utils/codeGeneration";
import { CodeBlock } from "@/components/ui/code-block";
import { RevealToggle } from "../editor/SecretValue";

/** More files than this stand in a list beside the code instead of a row of tabs above it. */
const TABS_IN_A_ROW = 8;

const TAB_CLASS = (active: boolean) =>
  `px-4 py-2 text-sm font-medium rounded-md transition-all ${
    active
      ? "bg-primary text-primary-foreground shadow-sm"
      : "text-muted-foreground hover:text-foreground hover:bg-muted"
  }`;

interface ResultPanelProps {
  result: GeneratedResult;
  /** Exact secret values of the request, for scrubbing generated code (collectSecretValues). */
  secretValues: readonly string[];
  /** Label of the test-code tab (the batch dialog shows one combined class). */
  testTabLabel?: string;
  /** When set, "Download All" saves one .zip with this name instead of one download per file. */
  zipName?: string;
}

/**
 * The generated-code result: tabs, masked preview with a reveal toggle, "Copy redacted" (default) and
 * "Copy with secrets", downloads. Shared by the single and the batch code generation dialogs so both
 * handle secrets the same way.
 */
export default function ResultPanel({
  result,
  secretValues,
  testTabLabel = "Test Code",
  zipName,
}: ResultPanelProps) {
  // The live code and the Generate Code dialog can both show a result, so tab ids are made unique.
  const uid = useId();
  const files = useMemo(() => resultFiles(result), [result]);
  const [activeTab, setActiveTab] = useState<ResultTab>("test");
  const [revealed, setRevealed] = useState(false);
  const [copied, setCopied] = useState<"redacted" | "raw" | null>(null);
  const [redactDownload, setRedactDownload] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(copiedTimer.current), []);

  const redact = (text: string, placeholder?: string) =>
    redactText(text, { knownSecrets: secretValues, ...(placeholder ? { placeholder } : {}) });

  // One tab per file. A target other than REST Assured labels its own files; REST Assured's labels are set here.
  const restAssuredLabel = (f: (typeof files)[number]): string =>
    f.tab === "test"
      ? testTabLabel
      : f.tab === "pojo"
        ? "POJO Classes"
        : f.tab === "pom"
          ? result.pomIsFull
            ? "pom.xml"
            : "Dependencies (pom.xml)"
          : f.tab === "env"
            ? ENV_FILE_NAME
            : f.name;
  const tabs: { id: ResultTab; label: string }[] = files.map((f) => ({
    id: f.tab,
    label: result.files ? (f.label ?? f.name) : restAssuredLabel(f),
  }));
  const beside = tabs.length > TABS_IN_A_ROW;
  // In the order of the files: a folder's files stand together.
  const folders: Array<{ folder: string; files: typeof tabs }> = [];
  files.forEach((f, i) => {
    const path = beside ? (f.path ?? "") : "";
    const folder = path.slice(0, Math.max(path.lastIndexOf("/"), 0));
    const known = folders.find((x) => x.folder === folder);
    if (known) known.files.push(tabs[i]!);
    else folders.push({ folder, files: [tabs[i]!] });
  });
  const plan = useMemo(() => downloadPlan(result, zipName), [result, zipName]);

  // A new result may not have the tab that was open (a REST Assured POJO tab, say): show its test file then.
  const file = files.find((f) => f.tab === activeTab) ?? files[0];
  const tabId = file?.tab ?? "test";
  const raw = file?.content ?? "";
  const masked = useMemo(
    () => redactText(raw, { knownSecrets: secretValues, placeholder: MASK }),
    [raw, secretValues]
  );
  const hasSecrets = masked !== raw;
  const anySecrets = useMemo(
    () => files.some((f) => redactText(f.content, { knownSecrets: secretValues }) !== f.content),
    [files, secretValues]
  );

  const copy = async (mode: "redacted" | "raw") => {
    try {
      await navigator.clipboard.writeText(mode === "redacted" ? redact(raw) : raw);
      setCopied(mode);
      clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => setCopied(null), 3000);
    } catch (err) {
      console.error("Failed to copy code:", err);
    }
  };

  const forDownload = (content: string) => (redactDownload ? redact(content) : content);
  const downloadOne = () => file && downloadTextFile(file.name, forDownload(file.content));
  const downloadAll = () => {
    if (plan.zip) {
      downloadZip(
        plan.zip,
        plan.files.map((f) => ({ name: f.path, content: forDownload(f.content) }))
      );
      return;
    }
    plan.files.forEach((f, i) => {
      // Browsers drop a burst of programmatic downloads, so space them out.
      setTimeout(() => downloadTextFile(f.path, forDownload(f.content)), i * 200);
    });
  };

  const language = file?.language
    ? file.language
    : tabId === "env"
      ? undefined
      : tabId === "pom" || tabId === "testng"
        ? "xml"
        : "java";
  const hint =
    file?.hint ??
    (tabId === "testng"
      ? result.testngHint
      : tabId === "env"
        ? result.option === "method" && !result.files && !result.testCode.includes(" env(")
          ? "The method reads these environment variables instead of keeping the secrets in the code. Set each one before you run the test."
          : ENV_FILE_HINT
        : undefined);
  const shown = hasSecrets && !revealed ? masked : raw;

  return (
    <div className="flex flex-col flex-1 min-h-0">
      {result.warnings.length > 0 && (
        <div className="mb-3 p-3 bg-yellow-500/10 border border-yellow-500/30 rounded-md text-sm">
          <p className="font-medium text-yellow-700 dark:text-yellow-400 mb-1">Warnings:</p>
          <ul className="list-disc list-inside text-yellow-600 dark:text-yellow-300 text-xs space-y-0.5">
            {result.warnings.map((w, i) => (
              <li key={i}>{redactText(w, { knownSecrets: secretValues, placeholder: MASK })}</li>
            ))}
          </ul>
        </div>
      )}

      <div className={beside ? "flex min-h-0 flex-1 flex-col gap-3 md:flex-row" : "contents"}>
        <div
          role="tablist"
          aria-label="Generated output tabs"
          aria-orientation={beside ? "vertical" : undefined}
          className={
            beside
              ? "max-h-40 shrink-0 overflow-auto rounded-md border bg-muted/40 p-1.5 shadow-inner md:max-h-none md:w-60"
              : "flex gap-1 mb-4 border-b bg-muted/50 rounded-t-md p-1 flex-wrap"
          }
        >
          {folders.map(({ folder, files: inside }) => (
            <Fragment key={folder}>
              {beside && folder && (
                <p
                  role="presentation"
                  className="mt-2 truncate px-2 pb-0.5 font-mono text-[11px] text-muted-foreground first:mt-0"
                  title={folder}
                >
                  {folder}/
                </p>
              )}
              {inside.map((t) => (
                <button
                  key={t.id}
                  role="tab"
                  id={`${uid}tab-${t.id}`}
                  aria-selected={tabId === t.id}
                  aria-controls={`${uid}tabpanel-${t.id}`}
                  onClick={() => setActiveTab(t.id)}
                  className={
                    beside
                      ? `block w-full truncate rounded px-2 py-1 text-left font-mono text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                          tabId === t.id
                            ? "bg-primary text-primary-foreground shadow-md"
                            : "hover:bg-accent"
                        }`
                      : TAB_CLASS(tabId === t.id)
                  }
                >
                  {t.label}
                </button>
              ))}
            </Fragment>
          ))}
        </div>

        <div className="flex-1 min-h-0 min-w-0 flex flex-col rounded-md border">
          <div className="flex flex-wrap items-center gap-2 p-2 border-b bg-muted/30">
            {hasSecrets ? (
              <div className="flex items-center gap-1.5 text-xs text-muted-foreground mr-auto">
                <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>
                  {revealed ? "Secrets are visible on screen." : "Secrets are masked on screen."}
                </span>
                <RevealToggle
                  label="generated code"
                  revealed={revealed}
                  onToggle={() => setRevealed((r) => !r)}
                />
              </div>
            ) : (
              <span className="mr-auto text-xs text-muted-foreground font-mono">{file?.name}</span>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => copy("redacted")}
              className={copied === "redacted" ? "text-primary" : ""}
            >
              {copied === "redacted" ? (
                <>
                  <CheckCircle2 className="w-4 h-4 mr-2" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4 mr-2" />
                  {hasSecrets ? "Copy redacted" : "Copy"}
                </>
              )}
            </Button>
            {hasSecrets && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => copy("raw")}
                className={copied === "raw" ? "text-primary" : ""}
              >
                {copied === "raw" ? (
                  <>
                    <CheckCircle2 className="w-4 h-4 mr-2" />
                    Copied
                  </>
                ) : (
                  "Copy with secrets"
                )}
              </Button>
            )}
            {file && (
              <Button variant="outline" size="sm" onClick={downloadOne}>
                <Download className="w-4 h-4 mr-2" />
                Download
              </Button>
            )}
            {plan.files.length > 1 && (
              <Button variant="outline" size="sm" onClick={downloadAll}>
                <DownloadCloud className="w-4 h-4 mr-2" />
                {plan.zip ? "Download All (.zip)" : "Download All"}
              </Button>
            )}
          </div>
          {anySecrets && (
            <label className="flex items-center gap-2 px-3 py-2 text-sm border-b bg-muted/20">
              <Checkbox
                checked={redactDownload}
                onCheckedChange={(c) => setRedactDownload(c === true)}
                aria-label="Redact secrets in downloaded files"
              />
              Redact secrets in downloaded files
              <span className="text-xs text-muted-foreground">
                {result.envExample
                  ? "(off: values written in the code stay as they are; secrets read from the environment are never in the files)"
                  : "(off: files contain the real values so the tests can run)"}
              </span>
            </label>
          )}
          {hint && <p className="px-3 py-2 text-xs text-muted-foreground border-b">{hint}</p>}
          <div
            role="tabpanel"
            id={`${uid}tabpanel-${tabId}`}
            aria-labelledby={`${uid}tab-${tabId}`}
            className="flex flex-1 min-h-0 flex-col"
          >
            {/* SECURITY: Rendered via prism-react-renderer which uses React children
              (no dangerouslySetInnerHTML), so XSS is not a concern. */}
            <CodeBlock
              code={shown}
              language={language}
              label={`Generated ${tabs.find((t) => t.id === tabId)?.label ?? "code"}`}
              copyable={false}
              className="flex min-h-0 flex-1 flex-col"
              preClassName="min-h-0 max-h-none flex-1 rounded-none border-0 p-6"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
