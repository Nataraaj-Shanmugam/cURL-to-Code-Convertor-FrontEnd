import {
  Suspense,
  lazy,
  useCallback,
  useDeferredValue,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ArrowLeft, ListOrdered, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import EditorShell from "@/components/layout/EditorShell";
import type { PersistenceNote } from "@/components/features/curl/editor/OriginalRequestHeader";
import type { ImportExtras } from "@/components/features/import/ImportDialog";
import { isItemEdited } from "@/lib/hooks/useBatchEditor";
import { SPLIT_PANE_QUERY, useMediaQuery } from "@/lib/hooks/useMediaQuery";
import { useMountedWhileOpen } from "@/lib/hooks/useMountedWhileOpen";
import type { Workspace as WorkspaceState, WorkspaceDoc } from "@/lib/hooks/useWorkspace";
import type { SuiteDesign } from "@/types/design";
import { loadPreviewOpen, savePreviewOpen } from "@/lib/codegen/previewSettings";
import { readCommands, withEnvironment, type Incoming } from "@/lib/design/incoming";
import { readyList } from "@/lib/design/ready";
import { toRetype } from "@/lib/design/secretNames";
import type { SpecOperation } from "@/lib/design/spec";
import type { SuiteFileContent } from "@/lib/design/suiteFile";
import type { ParsedCurl } from "@/types/curl";
import AddRequestsDialog from "./AddRequestsDialog";
import BulkActions from "./BulkActions";
import RequestList from "./RequestList";
import SuiteBar from "./SuiteBar";
import {
  WorkspaceContext,
  type EditorTab,
  type Panel,
  type WorkspaceApi,
} from "./WorkspaceContext";

const ParsedCurlEditor = lazy(() => import("@/components/features/curl/ParsedCurlEditor"));
const ImportDialog = lazy(() => import("@/components/features/import/ImportDialog"));
const EnvironmentsDialog = lazy(() => import("./EnvironmentsDialog"));
const FlowsDialog = lazy(() => import("./FlowsDialog"));
const CompareDialog = lazy(() => import("./CompareDialog"));
const SpecDialog = lazy(() => import("./SpecDialog"));
const ReadyDialog = lazy(() => import("./ReadyDialog"));
const SaveSuiteDialog = lazy(() => import("./SaveSuiteDialog"));
const BrowserHeadersDialog = lazy(() => import("./BrowserHeadersDialog"));
const SourceDialog = lazy(() => import("./SourceDialog"));
const GenerateDialog = lazy(() => import("./GenerateDialog"));

/** The list, the editor and the live code need this much room side by side. */
const SUITE_SPLIT_QUERY = "(min-width: 1280px)";

export interface WorkspaceProps {
  workspace: WorkspaceState;
  /** The Generate settings, as a file or the last run left them. */
  settings: Record<string, unknown> | null;
  onSettings: (settings: Record<string, unknown> | null) => void;
  persistence?: PersistenceNote;
  /** Above the list: commands that could not be read. */
  banner?: ReactNode;
  loading: ReactNode;
  onBack: () => void;
  onActivity?: () => void;
  onPendingChange: (pending: boolean) => void;
  /** The suite was saved as a file: what is on screen is no longer unsaved. */
  onSaved: (doc: WorkspaceDoc) => void;
}

/** One page for a suite of any size: a single request looks like the plain editor, with the suite's strip above it. */
export default function Workspace({
  workspace,
  settings,
  onSettings: setSettings,
  persistence,
  banner,
  loading,
  onBack,
  onActivity,
  onPendingChange,
  onSaved,
}: WorkspaceProps) {
  const { items, selectedId, selected } = workspace;
  const many = items.length > 1;
  const [panel, setPanel] = useState<Panel | null>(null);
  const [importing, setImporting] = useState<{ text?: string } | null>(null);
  const [tab, setTab] = useState<EditorTab>("request");
  const [note, setNote] = useState({ text: "", n: 0 });
  const [operations, setOperations] = useState<SpecOperation[] | null>(null);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [unfolded, setUnfolded] = useState(false);
  const lastTicked = useRef<string | null>(null);

  const announce = useCallback((text: string) => setNote((p) => ({ text, n: p.n + 1 })), []);
  const { select } = workspace;
  const goTo = useCallback<WorkspaceApi["goTo"]>(
    (at) => {
      if ("suite" in at) {
        setPanel({ kind: at.suite });
        return;
      }
      setPanel(null);
      select(at.item);
      setTab(at.tab);
    },
    [select]
  );
  const api = useMemo<WorkspaceApi>(
    () => ({ workspace, open: setPanel, goTo, announce }),
    [workspace, goTo, announce]
  );

  // Editors hold the values being typed and what is folded, so one stays mounted, hidden, once it was opened.
  const [visited, setVisited] = useState<ReadonlySet<string>>(
    () => new Set(selectedId ? [selectedId] : [])
  );
  useEffect(() => {
    if (selectedId && !visited.has(selectedId)) setVisited((prev) => new Set(prev).add(selectedId));
  }, [selectedId, visited]);

  // Ticks of requests that are gone go with them.
  useEffect(() => {
    setTicked((prev) => {
      const next = new Set([...prev].filter((id) => items.some((i) => i.id === id)));
      return next.size === prev.size ? prev : next;
    });
  }, [items]);

  const onTick = (id: string, range: boolean) => {
    setTicked((prev) => {
      const next = new Set(prev);
      const on = !prev.has(id);
      const from = items.findIndex((i) => i.id === lastTicked.current);
      const to = items.findIndex((i) => i.id === id);
      const ids =
        range && from >= 0
          ? items.slice(Math.min(from, to), Math.max(from, to) + 1).map((i) => i.id)
          : [id];
      for (const one of ids)
        if (on) next.add(one);
        else next.delete(one);
      return next;
    });
    lastTicked.current = id;
  };

  // What is still missing is worked out a moment after an edit, so typing stays quick.
  const later = useDeferredValue(workspace.doc);
  const stops = useMemo(
    () =>
      readyList(
        later.items.filter((i) => !i.parsed.test_design?.off),
        later.suite,
        null
      ).filter((l) => l.kind === "stops"),
    [later]
  );
  const incomplete = useMemo(
    () => new Set(stops.flatMap((l) => (l.at && "item" in l.at ? [l.at.item] : []))),
    [stops]
  );
  const retype = useMemo(() => items.reduce((n, i) => n + toRetype(i.parsed), 0), [items]);
  const retypeNoteId = useId();

  const { undoTo, bringBack, remove, add } = workspace;
  const handleRemove = (id: string) => {
    const item = items.find((i) => i.id === id);
    if (!item) return;
    const before = workspace.doc;
    remove(new Set([id]));
    toast(`Removed ${item.name}`, {
      duration: 8000,
      action: { label: "Undo", onClick: () => bringBack(new Set([id]), before) },
    });
  };

  const addIncoming = useCallback(
    ({ items: fresh, failures, flows }: Incoming, also?: (suite: SuiteDesign) => SuiteDesign) => {
      add(fresh, flows, also);
      const added = `Added ${fresh.length} ${fresh.length === 1 ? "request" : "requests"}`;
      if (failures.length)
        toast.warning(`${added}. ${failures.length} could not be read: ${failures[0]!.message}`);
      else toast.success(added);
    },
    [add]
  );
  const importCurls = (curls: string[], { requests, environment }: ImportExtras) => {
    const incoming = readCommands(curls.map((curl, i) => ({ curl, from: requests[i] })));
    const bases = [...items, ...incoming.items].map((i) => i.parsed.base_url ?? "");
    addIncoming(
      incoming,
      environment
        ? (suite) => withEnvironment(suite, environment, bases, incoming.hosts, incoming.items)
        : undefined
    );
  };
  const [files, setFiles] = useState(0);
  const openFile = ({
    items: next,
    suite: nextSuite,
    settings: nextSettings,
  }: SuiteFileContent) => {
    const before = workspace.doc;
    workspace.open({ items: next, suite: nextSuite });
    setSettings(nextSettings);
    // The Generate dialog keeps what it was last given, so it starts again with the file's settings.
    setFiles((n) => n + 1);
    toast.success(`Opened ${nextSuite.name || "the suite"}`, {
      action: { label: "Undo", onClick: () => undoTo(before) },
    });
  };

  // Any file the import dialog reads can be dropped anywhere on the page.
  const [dropping, setDropping] = useState(false);
  const drop = {
    onDragOver: (e: React.DragEvent) => {
      if (![...e.dataTransfer.types].includes("Files")) return;
      e.preventDefault();
      setDropping(true);
    },
    onDragLeave: (e: React.DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false);
    },
    onDrop: (e: React.DragEvent) => {
      const file = e.dataTransfer.files?.[0];
      if (!file) return;
      e.preventDefault();
      setDropping(false);
      if (file.size > 5 * 1024 * 1024) toast.error("The file is too large (max 5 MB).");
      else void file.text().then((text) => setImporting({ text }));
    },
  };

  const wide = useMediaQuery(many ? SUITE_SPLIT_QUERY : SPLIT_PANE_QUERY);
  const [previewOpen, setPreviewOpen] = useState(loadPreviewOpen);
  const livePreview = useMemo(
    () => ({
      open: previewOpen,
      onOpenChange: (open: boolean) => {
        setPreviewOpen(open);
        savePreviewOpen(open);
      },
    }),
    [previewOpen]
  );

  const shown = (kind: Panel["kind"]) => panel?.kind === kind;
  const close = useCallback((open: boolean) => !open && setPanel(null), []);
  // The Generate dialog keeps its settings and result between openings.
  const [generateUsed, setGenerateUsed] = useState(false);
  if (shown("generate") && !generateUsed) setGenerateUsed(true);
  const importMounted = useMountedWhileOpen(importing !== null);

  const editors = items.map((item) =>
    visited.has(item.id) || item.id === selectedId ? (
      // An opened file starts every editor again, also when it holds the same requests.
      <div key={`${files} ${item.id}`} hidden={item.id !== selectedId}>
        <Suspense fallback={item.id === selectedId ? loading : null}>
          <SuiteEditor
            id={item.id}
            workspace={workspace}
            isActive={item.id === selectedId}
            many={many}
            persistence={many ? undefined : persistence}
            onBack={many ? undefined : onBack}
            onActivity={onActivity}
            onPendingChange={onPendingChange}
            livePreview={wide ? livePreview : undefined}
            tab={tab}
            onTabChange={setTab}
            settings={settings}
            onSettings={setSettings}
          />
        </Suspense>
      </div>
    ) : null
  );

  return (
    <WorkspaceContext.Provider value={api}>
      <EditorShell className={wide && previewOpen ? "max-w-[96rem]" : undefined}>
        <div
          {...drop}
          className={`relative ${
            many ? "flex flex-col gap-3 md:h-[calc(100vh-8rem)] md:overflow-hidden" : "space-y-3"
          }`}
        >
          {dropping && (
            <div className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center rounded-xl border-2 border-dashed border-primary bg-background/80 text-lg font-semibold text-primary shadow-2xl backdrop-blur-sm">
              Drop to read the file
            </div>
          )}
          {banner && <div className="shrink-0">{banner}</div>}
          <SuiteBar
            stops={stops.length}
            suite={many}
            blocked={retype > 0}
            blockedNoteId={retypeNoteId}
            onOpenFile={() => setImporting({})}
          />
          {many ? (
            <div className="flex min-h-0 flex-1 flex-col gap-0 md:flex-row md:overflow-hidden">
              <div className="flex w-full shrink-0 flex-col overflow-hidden rounded-lg border bg-muted/20 shadow-sm md:w-72">
                {retype > 0 && (
                  <p
                    id={retypeNoteId}
                    role="status"
                    className="border-b bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200"
                  >
                    Re-enter {retype} redacted value{retype === 1 ? "" : "s"} to generate code.
                  </p>
                )}
                <div className="border-b px-2 py-1.5">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={onBack}
                    className="h-7 w-full justify-start gap-2 text-xs"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    Back to Playground
                  </Button>
                </div>
                {/* Small screens: a native select picks the request, and a button unfolds the list to work on it. */}
                <div className="flex items-center gap-2 px-3 py-2 md:hidden">
                  <label htmlFor="batch-request-select" className="sr-only">
                    Request
                  </label>
                  <select
                    id="batch-request-select"
                    value={selectedId ?? ""}
                    onChange={(e) => select(e.target.value)}
                    className="h-10 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-sm"
                  >
                    {items.map((item) => (
                      <option key={item.id} value={item.id}>
                        {isItemEdited(item) ? "• " : ""}
                        {item.name}
                      </option>
                    ))}
                  </select>
                  {selected && (
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      className="h-10 w-10 shrink-0"
                      onClick={() => handleRemove(selected.id)}
                      aria-label="Remove selected request"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant={unfolded ? "default" : "outline"}
                    size="icon"
                    className="h-10 w-10 shrink-0"
                    aria-expanded={unfolded}
                    aria-controls="request-list"
                    aria-label="Arrange the requests"
                    onClick={() => setUnfolded(!unfolded)}
                  >
                    <ListOrdered className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </div>
                <RequestList
                  ticked={ticked}
                  onTick={onTick}
                  onRemove={handleRemove}
                  incomplete={incomplete}
                  unfolded={unfolded}
                />
                {ticked.size > 0 && (
                  <BulkActions ticked={ticked} onClear={() => setTicked(new Set())} />
                )}
              </div>
              <div
                data-testid="batch-editor-panel"
                className="min-w-0 flex-1 pt-4 md:overflow-y-auto md:pl-4 md:pt-0"
              >
                {editors}
              </div>
            </div>
          ) : (
            editors
          )}
        </div>
      </EditorShell>

      <AddRequestsDialog
        open={shown("add")}
        onOpenChange={close}
        onAdd={addIncoming}
        onImport={() => setImporting({})}
      />
      <Suspense fallback={null}>
        {importMounted && (
          <ImportDialog
            open={importing !== null}
            initialText={importing?.text}
            onOpenChange={(open) => !open && setImporting(null)}
            onImportSingle={(curl, extras) => importCurls([curl], extras)}
            onImportMultiple={importCurls}
            onOpenSuite={openFile}
          />
        )}
        {shown("environments") && <EnvironmentsDialog onOpenChange={close} />}
        {panel?.kind === "flows" && (
          <FlowsDialog onOpenChange={close} flow={panel.flow} make={panel.make} />
        )}
        {shown("compare") && <CompareDialog onOpenChange={close} />}
        {shown("spec") && (
          <SpecDialog onOpenChange={close} operations={operations} onOperations={setOperations} />
        )}
        {shown("ready") && <ReadyDialog onOpenChange={close} settings={settings} />}
        {shown("save") && (
          <SaveSuiteDialog
            onOpenChange={close}
            settings={settings}
            newer={!!workspace.suite.newer}
            onSaved={onSaved}
          />
        )}
        {shown("headers") && <BrowserHeadersDialog onOpenChange={close} />}
        {panel?.kind === "source" && (
          <SourceDialog
            onOpenChange={close}
            item={panel.item}
            place={panel.place}
            among={panel.among}
          />
        )}
        {generateUsed && many && (
          <GenerateDialog
            key={files}
            open={shown("generate")}
            onOpenChange={close}
            settings={settings}
            onSettings={setSettings}
          />
        )}
      </Suspense>
      <p className="sr-only" aria-live="polite" data-testid="workspace-note">
        {note.text}
        {note.text && note.n % 2 ? "\u00a0" : ""}
      </p>
    </WorkspaceContext.Provider>
  );
}

interface SuiteEditorProps {
  id: string;
  workspace: WorkspaceState;
  isActive: boolean;
  many: boolean;
  persistence?: PersistenceNote;
  onBack?: () => void;
  onActivity?: () => void;
  onPendingChange: (pending: boolean) => void;
  livePreview?: { open: boolean; onOpenChange: (open: boolean) => void };
  tab: EditorTab;
  onTabChange: (tab: EditorTab) => void;
  settings: Record<string, unknown> | null;
  onSettings: (settings: Record<string, unknown>) => void;
}

/** The editor of one request, with its value and its undo held by the suite. */
function SuiteEditor({
  id,
  workspace,
  isActive,
  many,
  persistence,
  onBack,
  onActivity,
  onPendingChange,
  livePreview,
  tab,
  onTabChange,
  settings,
  onSettings,
}: SuiteEditorProps) {
  const item = workspace.items.find((i) => i.id === id)!;
  const { setRequest, undo, redo, canUndo, canRedo } = workspace;
  const set = useCallback((next: ParsedCurl) => setRequest(id, next), [setRequest, id]);
  const control = useMemo(
    () => ({ value: item.parsed, set, undo, redo, canUndo, canRedo }),
    [item.parsed, set, undo, redo, canUndo, canRedo]
  );
  const generate = useCallback(
    (props: { open: boolean; onOpenChange: (open: boolean) => void }) => (
      <GenerateDialog {...props} only={id} settings={settings} onSettings={onSettings} />
    ),
    [id, settings, onSettings]
  );
  return (
    <ParsedCurlEditor
      initialData={item.baseline ?? item.parsed}
      originalCurl={item.originalCurl || undefined}
      control={control}
      itemId={id}
      isActive={isActive}
      persistence={persistence}
      onBack={onBack}
      onChange={onActivity}
      onDirtyChange={onPendingChange}
      livePreview={livePreview}
      previewInPanel={many}
      tab={tab}
      onTabChange={onTabChange}
      renderGenerate={generate}
    />
  );
}
