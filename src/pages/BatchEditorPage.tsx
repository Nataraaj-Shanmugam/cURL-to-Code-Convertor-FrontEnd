import { useCallback, useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import UnsavedChangesDialog from "@/components/features/curl/UnsavedChangesDialog";
import EmptySuite from "@/components/features/workspace/EmptySuite";
import EditorSkeleton from "@/components/features/workspace/EditorSkeleton";
import ParseFailureBanner from "@/components/features/workspace/ParseFailureBanner";
import Workspace from "@/components/features/workspace/Workspace";
import { useUnsavedChangesGuard } from "@/lib/hooks/useUnsavedChangesGuard";
import { useWorkspacePage, type WorkingCopy } from "@/lib/hooks/useWorkspacePage";
import {
  redactBatchHistoryState,
  rememberBatchRequest,
  resolveBatchRestore,
  saveBatchCopy,
} from "@/lib/utils/batchStorage";
import { failureNumber } from "@/lib/utils/parseCurlBatch";
import type { BatchParseFailure, ParsedCurlEntry } from "@/types/batch";

/** A suite that came as several requests, or from a file. The Editor page is the same workspace with one request. */
export default function BatchEditorPage() {
  const location = useLocation();
  const navigate = useNavigate();
  // Route state written by the Playground (parsing happens there, before navigation, so the items
  // are finished). On a reload or Back/Forward it comes back from history.state, redacted; the live
  // values are taken from memory when they are still there. Read once: the workspace is seeded once.
  const [restore] = useState(() => resolveBatchRestore(location.state));
  const [failures, setFailures] = useState<BatchParseFailure[]>(restore.failures);

  // history.state outlives a reload and can be written to disk: keep only a redacted copy there,
  // and the live values in memory for in-app Back/Forward.
  useEffect(() => {
    if (restore.source === "none") return;
    if (restore.source === "live") {
      const { source: _source, ...snapshot } = restore;
      rememberBatchRequest(snapshot);
    }
    redactBatchHistoryState();
  }, [restore]);

  const { opened } = restore;
  const save = useCallback(
    ({ items, suite, selectedId, settings, kept }: WorkingCopy) =>
      saveBatchCopy({
        items: items.map(({ id, originalCurl, parsed }) => ({ id, originalCurl, parsed })),
        failures,
        suite,
        ...(selectedId && { selectedId }),
        ...(settings && { settings }),
        ...(opened && { opened }),
        ...(kept && { kept }),
      }),
    [failures, opened]
  );
  const {
    workspace,
    settings,
    setSettings,
    dirty,
    settle,
    setPending,
    setDraft,
    drafted,
    markSaved,
    kept,
  } = useWorkspacePage(restore, save);
  const { isBlocked, stay, leave } = useUnsavedChangesGuard(dirty, settle);

  const handleParsed = (failure: BatchParseFailure, entries: ParsedCurlEntry[]) => {
    workspace.add(entries);
    setFailures((prev) => prev.filter((f) => f !== failure));
    toast.success(`Command ${failureNumber(failure)} parsed and added to the batch`);
  };
  const banner =
    failures.length > 0 ? (
      <ParseFailureBanner
        failures={failures}
        onDismiss={() => setFailures([])}
        onParsed={handleParsed}
      />
    ) : null;

  // The prompt stays: an emptied suite is an unsaved change like any other.
  if (workspace.items.length === 0)
    return (
      <>
        <EmptySuite workspace={workspace} banner={banner} />
        <UnsavedChangesDialog open={isBlocked} onStay={stay} onLeave={leave} />
      </>
    );

  return (
    <>
      <Workspace
        workspace={workspace}
        settings={settings}
        onSettings={setSettings}
        banner={banner}
        loading={<EditorSkeleton />}
        onBack={() => navigate("/playground")}
        onPendingChange={setPending}
        drafted={drafted}
        onDraft={setDraft}
        onSaved={markSaved}
        kept={kept}
      />
      <UnsavedChangesDialog open={isBlocked} onStay={stay} onLeave={leave} />
    </>
  );
}
