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
import { isTargetId } from "@/lib/codegen/targets/info";
import { setTargetChoice } from "@/lib/codegen/targetChoice";
import { loadPreviewOpen, savePreviewOpen } from "@/lib/codegen/previewSettings";
import { readCommands, withEnvironment, type Incoming } from "@/lib/design/incoming";
import { readyList } from "@/lib/design/ready";
import { toRetype } from "@/lib/design/secretNames";
import type { SpecOperation } from "@/lib/design/spec";
import type { SuiteFileContent } from "@/lib/design/suiteFile";
import { readKept, type KeptHandle } from "@/lib/design/keptSuites";
import type { KeptSuiteApi } from "@/lib/hooks/useKeptSuite";
import { newId } from "@/lib/design/importDesign";
import type { ParsedCurl } from "@/types/curl";
import AddRequestsDialog from "./AddRequestsDialog";
import BulkActions from "./BulkActions";
import KeepQuestion from "./KeepQuestion";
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
const KeepDialog = lazy(() => import("./KeepDialog"));
const BrowserHeadersDialog = lazy(() => import("./BrowserHeadersDialog"));
const SourceDialog = lazy(() => import("./SourceDialog"));
const GenerateDialog = lazy(() => import("./GenerateDialog"));

/** The list, the editor and the live code need this much room side by side. */
const SUITE_SPLIT_QUERY = "(min-width: 1280px)";

export interface WorkspaceProps {
  workspace: WorkspaceState;
  /** The Generate settings, as a file or the last run left them. */
  settings: Record<string, unknown> | null;
  /** `book`: of the suite that is being opened, which isn't on screen yet. */
  onSettings: (settings: Record<string, unknown> | null, book?: string) => void;
  persistence?: PersistenceNote;
  /** Above the list: commands that could not be read. */
  banner?: ReactNode;
  loading: ReactNode;
  onBack: () => void;
  onActivity?: () => void;
  onPendingChange: (id: string, pending: boolean) => void;
  /** The suite with the values typed in open boxes: what code and files are made of. */
  drafted: WorkspaceDoc;
  onDraft: (id: string, parsed: ParsedCurl | null) => void;
  /** The suite was saved as a file: what is on screen is no longer unsaved. */
  onSaved: (doc: WorkspaceDoc) => void;
  /** The suite's copy in this browser. */
  kept?: KeptSuiteApi;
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
  drafted,
  onDraft,
  onSaved,
  kept,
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

  const { doc } = workspace;
  const draftedApi = useMemo<WorkspaceApi>(
    () =>
      drafted === doc
        ? api
        : { ...api, workspace: { ...workspace, doc: drafted, items: drafted.items } },
    [api, workspace, doc, drafted]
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
  const later = useDeferredValue(drafted);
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
    const item = drafted.items.find((i) => i.id === id);
    if (!item) return;
    // With what was typed in it and not saved yet.
    const { items: shown } = drafted;
    const before = workspace.doc;
    remove(new Set([id]));
    toast(`Removed ${item.name}`, {
      duration: 8000,
      action: { label: "Undo", onClick: () => bringBack(new Set([id]), before, shown) },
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
        ? (suite) => withEnvironment(suite, environment, bases, incoming.hosts)
        : undefined
    );
  };
  const [files, setFiles] = useState(0);
  const openFile = (
    { items: next, suite: nextSuite, settings: nextSettings }: SuiteFileContent,
    handle: KeptHandle | null = null,
    quiet = false
  ) => {
    const before = workspace.doc;
    // The suite on screen goes into its copy as it is, and the opened one never does.
    kept?.write();
    const book = newId("b");
    const doc = { items: next, suite: nextSuite, book };
    workspace.open(doc, book);
    setSettings(nextSettings, book);
    if (isTargetId(nextSettings?.target)) setTargetChoice(nextSettings.target);
    // The Generate dialog keeps what it was last given, so it starts again with the file's settings.
    setFiles((n) => n + 1);
    kept?.attach(book, handle, doc, nextSettings);
    if (quiet) return;
    toast.success(`Opened ${nextSuite.name || "the suite"}`, {
      action: { label: "Undo", onClick: () => undoTo(before) },
    });
  };

  // The page came back older than the copy in the browser, which another visit went on with.
  const older = useRef(kept?.behind);
  const reopen = useRef(openFile);
  reopen.current = openFile;
  useEffect(() => {
    const id = kept?.current()?.id;
    if (!older.current || !id) return;
    older.current = false;
    void import("@/lib/design/suiteFile").then(({ readSuiteFile }) => {
      // The user opened another suite meanwhile.
      if (kept?.current()?.id !== id) return;
      const copy = readKept(id);
      const file = copy && readSuiteFile(copy.text);
      if (!file || !("content" in file)) return kept?.goOn();
      reopen.current(file.content, file.content.newer ? null : copy.handle, true);
    }, kept?.goOn);
  }, [kept]);

  const keepNow = async () => {
    const { personalValues } = await import("@/lib/design/personal");
    // What may be a real person's is decided first.
    if (personalValues(drafted.items).length) setPanel({ kind: "keep" });
    else if (await kept!.start(drafted)) toast.success("This suite is kept in this browser");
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

  // The bar stays on top while the page scrolls; what sticks below it starts where the bar ends.
  const pageRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const page = pageRef.current;
    const bar = barRef.current;
    if (!page || !bar || !many || typeof ResizeObserver === "undefined") return;
    // What the keyboard moves to stops below the bar too.
    const root = document.documentElement.style;
    const measure = () => {
      page.style.setProperty("--suite-bar", `${bar.offsetHeight + 4}px`);
      root.scrollPaddingTop = `calc(5.5rem + ${bar.offsetHeight}px)`;
    };
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    measure();
    return () => {
      observer.disconnect();
      page.style.removeProperty("--suite-bar");
      root.scrollPaddingTop = "";
    };
  }, [many]);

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
            onDraft={onDraft}
            draftedApi={draftedApi}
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
          ref={pageRef}
          className={`relative ${many ? "flex flex-col gap-3" : "space-y-3"}`}
        >
          {dropping && (
            <div className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center rounded-xl border-2 border-dashed border-primary bg-background/80 text-lg font-semibold text-primary shadow-2xl backdrop-blur-sm">
              Drop to read the file
            </div>
          )}
          {banner && <div className="shrink-0">{banner}</div>}
          <SuiteBar
            ref={barRef}
            stops={stops.length}
            suite={many}
            blocked={retype > 0}
            blockedNoteId={retypeNoteId}
            onOpenFile={() => setImporting({})}
            kept={kept}
          />
          {/* The page is what scrolls: the editor is as long as it is, and the list stays in view beside it. One tree
              for one request and several, so an open box keeps what is typed in it when that changes. */}
          <div className={many ? "flex flex-col md:flex-row md:items-start" : undefined}>
            {many && (
              <div
                data-testid="batch-request-list"
                className="flex w-full shrink-0 flex-col overflow-hidden rounded-lg border bg-muted/20 shadow-sm md:sticky md:top-[calc(5rem+var(--suite-bar,0px))] md:max-h-[calc(100vh-6rem-var(--suite-bar,0px))] md:w-72"
              >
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
                    {drafted.items.map((item) => (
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
                <WorkspaceContext.Provider value={draftedApi}>
                  <RequestList
                    ticked={ticked}
                    onTick={onTick}
                    onRemove={handleRemove}
                    incomplete={incomplete}
                    unfolded={unfolded}
                  />
                </WorkspaceContext.Provider>
                {ticked.size > 0 && (
                  <BulkActions ticked={ticked} onClear={() => setTicked(new Set())} />
                )}
              </div>
            )}
            <div
              data-testid={many ? "batch-editor-panel" : undefined}
              className={many ? "w-full min-w-0 flex-1 pt-4 md:pl-4 md:pt-0" : undefined}
            >
              {editors}
            </div>
          </div>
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
            onOpenSuite={(file) => openFile(file)}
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
        <WorkspaceContext.Provider value={draftedApi}>
          {shown("ready") && <ReadyDialog onOpenChange={close} />}
          {shown("save") && (
            <SaveSuiteDialog
              onOpenChange={close}
              settings={settings}
              newer={!!workspace.suite.newer}
              onSaved={onSaved}
            />
          )}
          {shown("keep") && kept && (
            <KeepDialog kept={kept} onOpenChange={close} onOpenSuite={openFile} />
          )}
          {generateUsed && many && (
            <GenerateDialog
              key={`${files} ${doc.book ?? ""}`}
              open={shown("generate")}
              onOpenChange={close}
              settings={settings}
              onSettings={setSettings}
            />
          )}
        </WorkspaceContext.Provider>
        {shown("headers") && <BrowserHeadersDialog onOpenChange={close} />}
        {panel?.kind === "source" && (
          <SourceDialog
            onOpenChange={close}
            item={panel.item}
            place={panel.place}
            among={panel.among}
          />
        )}
      </Suspense>
      {kept && <KeepQuestion doc={doc} kept={kept} onKeep={() => void keepNow()} />}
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
  onPendingChange: (id: string, pending: boolean) => void;
  onDraft: (id: string, parsed: ParsedCurl | null) => void;
  /** The suite as the open boxes have it, for Generate. */
  draftedApi: WorkspaceApi;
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
  onDraft,
  draftedApi,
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
  const saved = useRef(item.parsed);
  saved.current = item.parsed;
  const onChange = useCallback(
    (next: ParsedCurl) => {
      onDraft(id, next === saved.current ? null : next);
      onActivity?.();
    },
    [id, onDraft, onActivity]
  );
  const onDirtyChange = useCallback(
    (pending: boolean) => onPendingChange(id, pending),
    [id, onPendingChange]
  );
  // What was typed goes with the boxes it was typed in.
  useEffect(
    () => () => {
      onDraft(id, null);
      onPendingChange(id, false);
    },
    [id, onDraft, onPendingChange]
  );
  const generate = useCallback(
    (props: { open: boolean; onOpenChange: (open: boolean) => void }) => (
      <WorkspaceContext.Provider value={draftedApi}>
        <GenerateDialog {...props} only={id} settings={settings} onSettings={onSettings} />
      </WorkspaceContext.Provider>
    ),
    [id, settings, onSettings, draftedApi]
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
      onChange={onChange}
      onDirtyChange={onDirtyChange}
      livePreview={livePreview}
      quietGenerate={many}
      tab={tab}
      onTabChange={onTabChange}
      renderGenerate={generate}
    />
  );
}
