import { useCallback, useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { ArrowLeft, Layers, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import UnsavedChangesDialog from "@/components/features/curl/UnsavedChangesDialog";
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
    ({ items, suite, selectedId, settings }: WorkingCopy) =>
      saveBatchCopy({
        items: items.map(({ id, originalCurl, parsed }) => ({ id, originalCurl, parsed })),
        failures,
        suite,
        ...(selectedId && { selectedId }),
        ...(settings && { settings }),
        ...(opened && { opened }),
      }),
    [failures, opened]
  );
  const { workspace, settings, setSettings, dirty, setPending, markSaved } = useWorkspacePage(
    restore,
    save
  );
  const { isBlocked, stay, leave } = useUnsavedChangesGuard(dirty);

  const handleParsed = (failure: BatchParseFailure, entries: ParsedCurlEntry[]) => {
    workspace.add(entries);
    setFailures((prev) => prev.filter((f) => f.index !== failure.index));
    toast.success(`Command ${failure.index + 1} parsed and added to the batch`);
  };
  const banner =
    failures.length > 0 ? (
      <ParseFailureBanner
        failures={failures}
        onDismiss={() => setFailures([])}
        onParsed={handleParsed}
      />
    ) : null;

  if (workspace.items.length === 0)
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-4 px-4">
        {banner && <div className="w-full max-w-2xl">{banner}</div>}
        <Layers className="h-16 w-16 text-muted-foreground" />
        <h2 className="text-2xl font-bold">No Requests</h2>
        <p className="text-sm text-muted-foreground">
          Import multiple cURL commands to use the Batch Editor.
        </p>
        <div className="flex flex-wrap justify-center gap-2">
          {workspace.canUndo && (
            <Button variant="outline" onClick={workspace.undo} className="gap-2">
              <Undo2 className="h-4 w-4" aria-hidden="true" />
              Bring them back
            </Button>
          )}
          <Button onClick={() => navigate("/playground")} className="gap-2">
            <ArrowLeft className="h-4 w-4" />
            Go to Playground
          </Button>
        </div>
      </div>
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
        onSaved={markSaved}
      />
      <UnsavedChangesDialog open={isBlocked} onStay={stay} onLeave={leave} />
    </>
  );
}
