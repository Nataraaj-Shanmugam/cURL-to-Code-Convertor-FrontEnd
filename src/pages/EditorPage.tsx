import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { ArrowRight, Clock, Terminal } from "lucide-react";
import { clearPlaygroundDraft } from "@/lib/utils/playgroundDraft";
import UnsavedChangesDialog from "@/components/features/curl/UnsavedChangesDialog";
import EmptySuite from "@/components/features/workspace/EmptySuite";
import EditorSkeleton from "@/components/features/workspace/EditorSkeleton";
import Workspace from "@/components/features/workspace/Workspace";
import { keptStamp } from "@/lib/design/keptSuites";
import { useUnsavedChangesGuard } from "@/lib/hooks/useUnsavedChangesGuard";
import { useWorkspacePage, type WorkingCopy } from "@/lib/hooks/useWorkspacePage";
import {
  EDITOR_STATE_TTL_MS,
  clearEditorRestore,
  redactHistoryState,
  rememberEditorRequest,
  resolveEditorRestore,
  saveEditorCopy,
  saveEditorState,
  touchEditorRestore,
  type EditorSnapshot,
} from "@/lib/utils/editorStorage";

/** Activity (keys, pointer, edits) restarts the saved copy's TTL at most this often. */
const ACTIVITY_THROTTLE_MS = 60 * 1000;

export default function EditorPage() {
  const location = useLocation();
  const navigate = useNavigate();

  // The router's fresh payload, else a redacted copy (history.state, then sessionStorage), upgraded to
  // the live values when they are still in memory. See resolveEditorRestore.
  const restore = useMemo(() => resolveEditorRestore(location.state), [location.state]);
  const snapshot = restore.snapshot;

  if (!snapshot && restore.source === "expired") {
    const hours = Math.round(EDITOR_STATE_TTL_MS / (60 * 60 * 1000));
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] p-8 text-center gap-6">
        <div className="rounded-full bg-muted p-5">
          <Clock className="w-10 h-10 text-muted-foreground" aria-hidden="true" />
        </div>
        <div className="space-y-2 max-w-sm">
          <h2 className="text-lg font-semibold">Your saved request has expired</h2>
          <p className="text-sm text-muted-foreground">
            A request is kept for {hours} hours after your last activity in this tab, then deleted.
            Paste the cURL command in the Playground again to continue.
          </p>
        </div>
        <button
          onClick={() => navigate("/playground")}
          className="inline-flex items-center gap-2 justify-center rounded-md text-sm font-medium bg-primary text-primary-foreground hover:bg-primary/90 h-10 px-5"
        >
          Go to Playground
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    );
  }

  if (!snapshot || !snapshot.parsed) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] p-8 text-center gap-6">
        <div className="rounded-full bg-muted p-5">
          <Terminal className="w-10 h-10 text-muted-foreground" />
        </div>
        <div className="space-y-2 max-w-sm">
          <h1 className="text-lg font-semibold">No cURL command parsed yet</h1>
          <p className="text-sm text-muted-foreground">
            Paste a cURL command in the Playground and hit <strong>Parse</strong> to open it here
            for editing.
          </p>
        </div>
        <button
          onClick={() => navigate("/playground")}
          className="inline-flex items-center gap-2 justify-center rounded-md text-sm font-medium bg-primary text-primary-foreground hover:bg-primary/90 h-10 px-5"
        >
          Go to Playground
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    );
  }

  // A new request (navigating to this page again) starts a new workspace.
  return <EditorWorkspace key={location.key} snapshot={snapshot} />;
}

function EditorWorkspace({ snapshot }: { snapshot: EditorSnapshot }) {
  const navigate = useNavigate();

  // Persistence: a redacted copy lives in sessionStorage so a reload can restore the request.
  const [savedCopy, setSavedCopy] = useState<"none" | "saved" | "cleared">("none");
  const clearOnLeaveRef = useRef(false);
  const savedCopyRef = useRef(savedCopy);
  savedCopyRef.current = savedCopy;

  // A layout effect, so the "saved copy" notice it shows is in the first paint: shown a frame
  // later, it pushed the whole editor down (layout shift 0.47 on the editor flow, FE-PERF-4).
  useLayoutEffect(() => {
    const { parsed, originalCurl, ...rest } = snapshot;
    setSavedCopy(saveEditorState(parsed, originalCurl, Date.now(), rest) ? "saved" : "none");
    // The live values stay in memory only, so in-app Back/Forward can restore them.
    rememberEditorRequest(snapshot);
    // The router's copy in history.state outlives a reload too: keep only the redacted one there.
    redactHistoryState();
  }, [snapshot]);

  const save = useCallback(({ items, suite, selectedId, settings, kept: copy }: WorkingCopy) => {
    // Once the user has cleared the saved copy, keep it cleared for the rest of this visit.
    // Turning the browser's copy on is a new yes.
    const keeps = !!copy && keptStamp(copy.id) !== null;
    if ((savedCopyRef.current === "cleared" && !keeps) || clearOnLeaveRef.current || !items.length)
      return;
    const [first, ...more] = items.map(({ id, originalCurl, parsed }) => ({
      id,
      originalCurl,
      parsed,
    }));
    const kept = saveEditorCopy({
      parsed: first!.parsed,
      originalCurl: first!.originalCurl || undefined,
      id: first!.id,
      suite,
      ...(more.length && { more }),
      ...(selectedId && { selectedId }),
      ...(settings && { settings }),
      ...(copy && { kept: copy }),
    });
    setSavedCopy(kept ? "saved" : "none");
  }, []);
  const [initial] = useState(() => {
    const { parsed, originalCurl = "", id, more = [], suite, selectedId, settings, kept } = snapshot;
    return { items: [{ id, parsed, originalCurl }, ...more], suite, selectedId, settings, kept };
  });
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
  } = useWorkspacePage(initial, save);

  // The TTL counts from the last activity, not from parse time.
  const lastTouchRef = useRef(0);
  const noteActivity = useCallback(() => {
    if (savedCopyRef.current === "cleared") return;
    const now = Date.now();
    if (now - lastTouchRef.current < ACTIVITY_THROTTLE_MS) return;
    lastTouchRef.current = now;
    touchEditorRestore(now);
  }, []);
  useEffect(() => {
    window.addEventListener("keydown", noteActivity);
    window.addEventListener("pointerdown", noteActivity);
    return () => {
      window.removeEventListener("keydown", noteActivity);
      window.removeEventListener("pointerdown", noteActivity);
    };
  }, [noteActivity]);

  // Unsaved edits: native prompt on unload and a confirm dialog on in-app navigation, both only
  // while the suite really differs from what was loaded or saved.
  const { isBlocked, stay, leave } = useUnsavedChangesGuard(dirty, settle);

  const handleClearSaved = () => {
    clearEditorRestore();
    clearPlaygroundDraft();
    setSavedCopy("cleared");
  };

  // Back clears the persisted editor state, but only once the user has actually left.
  const handleBack = () => {
    const safe = !dirty || settle();
    clearOnLeaveRef.current = true;
    if (safe) clearEditorRestore();
    navigate("/playground");
  };
  const handleStay = useCallback(() => {
    clearOnLeaveRef.current = false;
    stay();
  }, [stay]);
  const handleLeave = useCallback(() => {
    if (clearOnLeaveRef.current) clearEditorRestore();
    leave();
  }, [leave]);

  // The prompt stays: an emptied suite is an unsaved change like any other.
  if (!workspace.items.length)
    return (
      <>
        <EmptySuite workspace={workspace} />
        <UnsavedChangesDialog open={isBlocked} onStay={handleStay} onLeave={handleLeave} />
      </>
    );

  return (
    <>
      <Workspace
        workspace={workspace}
        settings={settings}
        onSettings={setSettings}
        persistence={
          // With a copy that outlives the visit, the suite's bar says what is kept.
          savedCopy === "none" || kept.on ? undefined : { state: savedCopy, onClear: handleClearSaved }
        }
        loading={<EditorSkeleton />}
        onBack={handleBack}
        onActivity={noteActivity}
        onPendingChange={setPending}
        drafted={drafted}
        onDraft={setDraft}
        onSaved={markSaved}
        kept={kept}
      />
      <UnsavedChangesDialog open={isBlocked} onStay={handleStay} onLeave={handleLeave} />
    </>
  );
}
