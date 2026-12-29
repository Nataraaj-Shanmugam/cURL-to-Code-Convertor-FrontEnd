import { useEffect, useId, useMemo, useRef, useState } from "react";
import { AlertCircle, Loader2, RefreshCw, Settings2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { useSectionHeadingLevel } from "@/components/layout/PageHeading";
import { TARGETS, targetInfo, type TargetId } from "@/lib/codegen/targets/info";
import { setTargetChoice, useTargetChoice } from "@/lib/codegen/targetChoice";
import { generatePreview } from "@/lib/codegen/preview";
import {
  loadPreviewSettings,
  savePreviewSettings,
  type PreviewSettings,
} from "@/lib/codegen/previewSettings";
import { useWorkspaceApi } from "@/components/features/workspace/WorkspaceContext";
import { chosenSecretValues } from "@/lib/design/setValue";
import { collectSecretValues } from "@/lib/utils/redaction";
import { isHugeBody } from "@/lib/utils/bodySize";
import type { GeneratedResult } from "@/lib/utils/codeGeneration";
import type { ParsedCurl } from "@/types/curl";
import ResultPanel from "./codegen/ResultPanel";
import { SELECT_CLASS } from "./codegen/AdvancedSection";

/** Waits this long after the last edit before generating again. */
export const PREVIEW_DELAY_MS = 250;

interface LiveCodePreviewProps {
  parsed: ParsedCurl;
  /** Set when code cannot be generated yet (redacted values to re-enter); shown in place of code. */
  blockedReason?: string;
  /** The request's id in the suite, whose settings and names the code uses. */
  itemId?: string;
  onHide: () => void;
  /** Opens the Generate Code dialog, which has every option. */
  onMoreOptions: () => void;
}

/**
 * The code for the request being edited, generated in the browser a moment after each edit. A very large body
 * is generated on request only, so editing it stays quick.
 */
export default function LiveCodePreview({
  parsed,
  blockedReason,
  itemId,
  onHide,
  onMoreOptions,
}: LiveCodePreviewProps) {
  // Several editors can stand on the page, one of them shown.
  const targetId = useId();
  const Heading = useSectionHeadingLevel();
  const headingId = useId();
  const [ownSettings, setSettings] = useState<PreviewSettings>(loadPreviewSettings);
  const target = useTargetChoice();
  const settings = useMemo<PreviewSettings>(
    () => ({ ...ownSettings, target }),
    [ownSettings, target]
  );
  const [result, setResult] = useState<GeneratedResult | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // A huge body waits for "Update code"; the count of presses is part of what triggers a run.
  const manual = useMemo(() => isHugeBody(parsed.data), [parsed.data]);
  // In manual mode, the request (and the press) the code was last asked for; an edit after that waits for
  // another press. Each press is a new object, so pressing again regenerates.
  const [pressed, setPressed] = useState<{ parsed: ParsedCurl } | null>(null);
  const requestUpdate = () => setPressed({ parsed });
  const runRef = useRef(0);
  const secretValues = useMemo(
    () => [...collectSecretValues(parsed), ...chosenSecretValues(parsed)],
    [parsed]
  );
  const suite = useWorkspaceApi()?.workspace.suite;

  const update = (patch: Partial<PreviewSettings>) =>
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      savePreviewSettings(next);
      return next;
    });

  useEffect(() => {
    const run = ++runRef.current;
    if (blockedReason || (manual && pressed?.parsed !== parsed)) {
      setBusy(false);
      return;
    }
    setBusy(true);
    const timer = setTimeout(() => {
      generatePreview(parsed, settings, suite && itemId ? { id: itemId, suite } : undefined).then(
        (next) => {
          if (run !== runRef.current) return;
          setResult(next);
          setError("");
          setBusy(false);
        },
        (err: unknown) => {
          if (run !== runRef.current) return;
          setError(err instanceof Error && err.message ? `: ${err.message}` : ".");
          setBusy(false);
        }
      );
    }, PREVIEW_DELAY_MS);
    return () => clearTimeout(timer);
  }, [parsed, settings, blockedReason, manual, pressed, suite, itemId]);

  // A new request body that is huge waits for a press again.
  useEffect(() => setPressed(null), [manual]);

  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-3 rounded-lg border bg-card p-3 shadow-sm lg:sticky lg:top-[calc(5rem+var(--suite-bar,0px))] lg:h-[calc(100vh-7rem-var(--suite-bar,0px))]"
    >
      <div className="flex items-center justify-between gap-2">
        <Heading id={headingId} className="text-base font-semibold">
          Live code
        </Heading>
        <div className="flex items-center gap-1">
          <span role="status" aria-live="polite" className="text-xs text-muted-foreground">
            {busy ? (
              <span className="inline-flex items-center gap-1">
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                Updating…
              </span>
            ) : null}
          </span>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 gap-1 px-2 text-xs"
            onClick={onMoreOptions}
          >
            <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />
            More options
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            onClick={onHide}
            aria-label="Hide live code"
            title="Hide live code"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-[12rem] flex-1">
          <label htmlFor={targetId} className="mb-1 block text-xs text-muted-foreground">
            Language &amp; framework
          </label>
          <select
            id={targetId}
            className={SELECT_CLASS}
            value={settings.target}
            title={targetInfo(settings.target).description}
            onChange={(e) => setTargetChoice(e.target.value as TargetId)}
          >
            {TARGETS.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
        </div>
        <label className="flex cursor-pointer items-center gap-2 pb-2 text-xs">
          <Checkbox
            checked={settings.secretsAsEnv}
            onCheckedChange={(c) => update({ secretsAsEnv: !!c })}
            aria-label="Read secrets from environment variables"
          />
          Secrets from environment variables
        </label>
      </div>

      {blockedReason ? (
        <p className="rounded-md border bg-muted/40 p-3 text-sm text-muted-foreground">
          {blockedReason}
        </p>
      ) : manual && !pressed ? (
        <div className="space-y-2 rounded-md border bg-muted/40 p-3 text-sm">
          <p className="text-muted-foreground">
            This body is very large, so the code updates when you ask.
          </p>
          <Button size="sm" variant="outline" className="gap-1.5" onClick={requestUpdate}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Update code
          </Button>
        </div>
      ) : (
        <>
          {manual && (
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="outline" className="gap-1.5" onClick={requestUpdate}>
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Update code
              </Button>
              {pressed?.parsed !== parsed && (
                <span className="text-xs text-muted-foreground">
                  The request has changed since this code was made.
                </span>
              )}
            </div>
          )}
          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Code could not be generated{error}</span>
            </div>
          )}
          {result ? (
            <div className="flex min-h-0 flex-1 flex-col" aria-busy={busy || undefined}>
              <ResultPanel result={result} secretValues={secretValues} />
            </div>
          ) : (
            !error && <p className="text-sm text-muted-foreground">Generating…</p>
          )}
        </>
      )}
    </section>
  );
}
