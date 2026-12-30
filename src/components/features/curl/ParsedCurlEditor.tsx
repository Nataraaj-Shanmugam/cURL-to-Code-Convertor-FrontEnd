import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardContent, CardTitle } from "@/components/ui/card";
import {
  Accordion,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
} from "@/components/ui/accordion";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { copyToClipboard, notifySaved } from "@/lib/utils/notify";
import { usePageHeadingLevel, useSectionHeadingLevel } from "@/components/layout/PageHeading";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useParsedCurlEditor, VALID_SECTIONS } from "@/lib/hooks/useParsedCurlEditor";
import { SECTION_KEYS } from "@/lib/hooks/useSectionManager";
import { fieldLabel } from "@/lib/utils/fieldLabels";
import {
  Trash2,
  Save,
  Download,
  Code,
  FolderPlus,
  Maximize2,
  Minimize2,
  RotateCcw,
  FileText,
  Undo2,
  Redo2,
  MoreHorizontal,
  Eye,
  GitCompare,
  ShieldAlert,
  PanelRight,
} from "lucide-react";
import {
  useState,
  useMemo,
  memo,
  useEffect,
  useLayoutEffect,
  useCallback,
  useId,
  useRef,
  lazy,
  Suspense,
} from "react";
import RequestPreviewDialog from "./RequestPreviewDialog";
import DiffViewDialog from "./DiffViewDialog";
import { SPLIT_PANE_QUERY, useMediaQuery } from "@/lib/hooks/useMediaQuery";
import ExportJsonDialog from "./ExportJsonDialog";
import {
  MASK,
  REDACTED_PLACEHOLDER,
  countRedactions,
  redactCurlForRequest,
  countVisibleRedactions,
  redactParsedCurl,
} from "@/lib/utils/redaction";
import type { ParsedCurl } from "@/types/curl";
import {
  EditorContext,
  createEditorStore,
  type EditorCallbacks,
  type EditorRowState,
} from "./editor/EditorContext";
import SectionRenderer from "./editor/SectionRenderer";
import { BodyChildList } from "./editor/BodyFieldNode";
import BodyTextField from "./editor/BodyTextField";
import RequestWarnings from "./editor/RequestWarnings";
import RawBodyView from "./editor/RawBodyView";
import OriginalRequestHeader, { type PersistenceNote } from "./editor/OriginalRequestHeader";
import { isHugeBody } from "@/lib/utils/bodySize";
import { chosenSecrets, chosenSecretValues, hideInOriginal } from "@/lib/design/setValue";
import { toRetype } from "@/lib/design/secretNames";
import { placeOfPath } from "@/lib/design/sources";
import type { EditorControl } from "@/lib/hooks/useEditorState";
import { useWorkspaceApi, type EditorTab } from "@/components/features/workspace/WorkspaceContext";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useMountedWhileOpen } from "@/lib/hooks/useMountedWhileOpen";
import { isBlockedByModal, isTextEntryTarget } from "@/lib/utils/shortcuts";

// Loaded on wide screens only, where the live code is shown.
const LiveCodePreview = lazy(() => import("./LiveCodePreview"));
// Loaded on first use; it stays mounted after that so a generated result survives closing it.
const CodeGenerationDialog = lazy(() => import("./CodeGenerationDialog"));
// The two design tabs, each loaded the first time it is opened.
const CasesTab = lazy(() => import("@/components/features/workspace/CasesTab"));
const ChecksTab = lazy(() => import("@/components/features/workspace/ChecksTab"));
const RequestExtras = lazy(() => import("@/components/features/workspace/RequestExtras"));

/** A value typed but not saved yet is reported to the owner this long after the last key. */
const PENDING_REPORT_MS = 200;

/** The example shown in Add Entry's key box, by section. */
const ENTRY_EXAMPLE: Record<string, string> = {
  headers: "Authorization",
  query_params: "page",
  cookies: "session_id",
  form_data: "username",
};

interface ParsedCurlEditorProps {
  initialData: ParsedCurl;
  originalCurl?: string;
  /** The saved-copy note (single-request editor): shown in the compact header with its Clear action. */
  persistence?: PersistenceNote;
  onBack?: () => void;
  onSave?: (data: ParsedCurl) => void;
  /** Called with the current parsed data every time it changes (not on first render). */
  onChange?: (data: ParsedCurl) => void;
  /**
   * Called whenever "has unsaved edits" changes (true only while the working copy differs from the
   * normalised original), and with false on unmount. The owner uses it to guard unload/navigation.
   */
  onDirtyChange?: (isDirty: boolean) => void;
  /**
   * When false, the editor ignores global keyboard shortcuts (Ctrl+Z / Ctrl+Y). The batch editor
   * keeps one editor mounted per visited request, and only the visible one should react.
   */
  isActive?: boolean;
  /**
   * The live code beside the editor (single-request editor). It is shown on wide screens only; on a narrow one
   * the Generate Code dialog stays the way to code.
   */
  livePreview?: { open: boolean; onOpenChange: (open: boolean) => void };
  /** The request held by a suite: its value, and the suite's own undo. */
  control?: EditorControl;
  /** The request's id in the suite. */
  itemId?: string;
  /** Which of Request, Data cases and Checks is shown; only in a suite. */
  tab?: EditorTab;
  onTabChange?: (tab: EditorTab) => void;
  /** The batch editor's main action is Generate All, so there this editor's Generate Code is not a second one. */
  quietGenerate?: boolean;
  /** The suite's own Generate dialog, in place of the one for a request on its own. */
  renderGenerate?: (props: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
  }) => React.ReactNode;
}

// Filter out default/empty values from config sections for display
function filterMeaningfulEntries(data: Record<string, unknown>): Record<string, unknown> {
  if (!data || typeof data !== "object") return data;
  if (Array.isArray(data)) return data;
  const filtered: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    if (v === null || v === undefined || v === false || v === 0) continue;
    if (typeof v === "string" && v.trim() === "") continue;
    if (Array.isArray(v) && v.length === 0) continue;
    if (typeof v === "object" && !Array.isArray(v) && Object.keys(v as object).length === 0)
      continue;
    filtered[k] = v;
  }
  return filtered;
}

function ParsedCurlEditor({
  initialData,
  originalCurl,
  persistence,
  onBack,
  onSave,
  onChange,
  onDirtyChange,
  isActive = true,
  livePreview,
  control,
  itemId,
  tab = "request",
  onTabChange,
  quietGenerate = false,
  renderGenerate,
}: ParsedCurlEditorProps) {
  const wide = useMediaQuery(SPLIT_PANE_QUERY);
  const headingLevel = usePageHeadingLevel();
  const sectionLevel = useSectionHeadingLevel();
  const {
    parsed,
    parsedWithEdits,
    setParsed,
    originalParsed,
    isDirty,
    selected,
    editing,
    editedValues,
    showAddDialog,
    addDialogSection,
    newKey,
    newValue,
    duplicateKey,
    addEntryError,
    showNewSectionDialog,
    newSectionName,
    openSections,
    bodyCollapsed,
    bodyCollapsedDefault,
    allExpanded,
    canUndo,
    canRedo,
    setNewKey,
    setNewValue,
    setShowAddDialog,
    setShowNewSectionDialog,
    setNewSectionName,
    setOpenSections,
    setSelected,
    handleReset,
    undo,
    redo,
    revertField,
    replaceBody,
    deleteSection,
    toggleSelect,
    toggleEdit,
    cancelEdit,
    addBody,
    deleteSelected,
    deleteSingle,
    handleEditChange,
    handleAddEntry,
    saveNewEntry,
    handleAddSection,
    saveNewSection,
    toggleBodyCollapse,
    handleBodyExpandCollapseAll,
    hasActiveFlags,
    getActiveFlags,
    getMissingSections,
    hasValidData,
  } = useParsedCurlEditor(initialData, control);
  const suite = useWorkspaceApi();

  const entryKeys = SECTION_KEYS[addDialogSection];
  const [newBody, setNewBody] = useState("");

  const [showCodeDialog, setShowCodeDialog] = useState(false);
  const [showPreviewDialog, setShowPreviewDialog] = useState(false);
  const [showDiffDialog, setShowDiffDialog] = useState(false);
  const [showExportDialog, setShowExportDialog] = useState(false);
  const [codeDialogUsed, setCodeDialogUsed] = useState(false);
  if (showCodeDialog && !codeDialogUsed) setCodeDialogUsed(true);
  const anyDialogOpen = showCodeDialog || showPreviewDialog || showDiffDialog || showExportDialog;
  // The code dialog stays mounted (it keeps the user's settings between opens), so it gets the
  // request only while open: given every edit, it re-stringified and re-scanned the whole request
  // for secrets each time even when closed. On reopen it sees the latest request (and drops a
  // result generated from an older one, as before).
  const codegenParsedRef = useRef<ParsedCurl | null>(null);
  if (showCodeDialog || codegenParsedRef.current === null)
    codegenParsedRef.current = parsedWithEdits;
  const previewMounted = useMountedWhileOpen(showPreviewDialog);
  const diffMounted = useMountedWhileOpen(showDiffDialog);
  const exportMounted = useMountedWhileOpen(showExportDialog);

  // Values redacted before this request was saved: the user must re-enter them before generating
  // code. Counted on the working copy only, so the warning goes once every field is filled in again
  // (the Original cURL card keeps its placeholders; it is labelled as such).
  // Memoized on identity: both walk the whole request (FE-PERF bottleneck 5).
  // A secret whose variable is known needs no value: the test reads it from the environment.
  const redactedCount = useMemo(() => toRetype(parsed), [parsed]);
  /** Values that are gone and whose variables have names: nothing has to be typed again. */
  const heldByName = useMemo(
    () => redactedCount === 0 && countVisibleRedactions(parsed) > 0,
    [parsed, redactedCount]
  );
  const originalCurlRedacted = useMemo(() => countRedactions(originalCurl) > 0, [originalCurl]);
  const redactedNoticeId = useId();
  const showLiveCode = !!livePreview?.open && wide;

  // Confirmation dialog state — replaces window.confirm
  type ConfirmAction = { type: "reset" } | { type: "deleteSection"; key: string };
  const [pendingConfirm, setPendingConfirm] = useState<ConfirmAction | null>(null);

  const requestConfirm = useCallback((action: ConfirmAction) => setPendingConfirm(action), []);
  const executeConfirm = () => {
    if (!pendingConfirm) return;
    if (pendingConfirm.type === "reset") handleReset();
    else deleteSection(pendingConfirm.key);
    setPendingConfirm(null);
  };

  // Report edits to the owner as they happen, so nothing is lost if this editor is hidden or
  // unmounted before the user presses Save. Comparing against the last value seen (instead of
  // skipping "the first run") keeps this correct under StrictMode's double-invoked effects.
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const lastReportedRef = useRef(parsed);
  useEffect(() => {
    if (parsedWithEdits === lastReportedRef.current) return;
    const report = () => {
      lastReportedRef.current = parsedWithEdits;
      onChangeRef.current?.(parsedWithEdits);
    };
    if (parsedWithEdits === parsed) return report();
    // A value still being typed: told once the typing pauses, not on every key.
    const timer = setTimeout(report, PENDING_REPORT_MS);
    return () => clearTimeout(timer);
  }, [parsed, parsedWithEdits]);

  const onDirtyChangeRef = useRef(onDirtyChange);
  onDirtyChangeRef.current = onDirtyChange;
  useEffect(() => {
    onDirtyChangeRef.current?.(isDirty);
  }, [isDirty]);
  useEffect(() => () => onDirtyChangeRef.current?.(false), []);

  // Keyboard shortcuts: Ctrl+Z = undo, Ctrl+Y / Ctrl+Shift+Z = redo, Ctrl+G = Generate Code.
  // None of them act behind an open dialog. Undo/redo also leave text fields alone, so the
  // browser's own text undo works while typing a value.
  useEffect(() => {
    if (!isActive) return;
    const handler = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      const key = e.key.toLowerCase();
      const isUndo = key === "z" && !e.shiftKey;
      const isRedo = key === "y" || (key === "z" && e.shiftKey);
      const isGenerate = key === "g" && !e.shiftKey;
      if (!isUndo && !isRedo && !isGenerate) return;
      if (isBlockedByModal(e)) return;
      if ((isUndo || isRedo) && isTextEntryTarget(e.target)) return;
      e.preventDefault();
      if (isUndo) undo();
      else if (isRedo) redo();
      // Same rule as the Generate button: no generating from redacted placeholders (T53).
      else if (redactedCount === 0) setShowCodeDialog(true);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [undo, redo, isActive, redactedCount]);

  const handleSave = () => {
    if (onSave) {
      onSave(parsedWithEdits);
      notifySaved();
    }
  };

  const getSectionDisplayName = (key: string): string => {
    if (VALID_SECTIONS[key as keyof typeof VALID_SECTIONS])
      return VALID_SECTIONS[key as keyof typeof VALID_SECTIONS];
    return key
      .split("_")
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(" ");
  };

  // Hooks must run on every render, so these memos sit above the empty-state early
  // return below (rules-of-hooks). Their results are unused while `parsed` is
  // empty, so they short-circuit in that case.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const missingSections = useMemo(() => (parsed ? getMissingSections() : []), [parsed]);

  const sectionsToRender = useMemo(() => {
    const sections: Array<{ key: string; title: string; data: unknown; isFlags?: boolean }> = [];
    if (!parsed) return sections;

    const fixedSections = ["method", "url", "base_url", "endpoint", "path_template"];
    const parsedRecord = parsed as unknown as Record<string, unknown>;
    const requestData: Record<string, unknown> = {};
    // The address is shown once: as its parts, which is what the code is made of. The whole URL is a row only
    // where the parts are missing.
    const hasParts = !!parsed.base_url && !!parsed.endpoint;
    fixedSections.forEach((key) => {
      if (key === "url" && hasParts) return;
      const value = parsedRecord[key];
      if (value !== undefined && value !== null && value !== "") requestData[key] = value;
    });

    if (Object.keys(requestData).length > 0)
      sections.push({ key: "request", title: "Request Details", data: requestData });

    const flagSections = ["flags", "misc_flags"];
    const skipKeys = [
      ...fixedSections,
      "data",
      "warnings",
      "raw_data",
      "data_raw",
      "data_type",
      "form_data_literal",
      "data_binary_files",
      "all_options",
      "meta",
      "user_agent",
      "referer",
      "proxy",
      // Cases, checks and names have tabs of their own.
      "test_design",
    ];

    Object.keys(parsedRecord).forEach((key) => {
      if (skipKeys.includes(key)) return;
      const value = parsedRecord[key];

      if ((value === null || value === undefined) && !openSections.includes(key)) return;

      if (flagSections.includes(key)) {
        if (hasActiveFlags(value) || openSections.includes(key))
          sections.push({
            key,
            title: getSectionDisplayName(key),
            data: value || {},
            isFlags: true,
          });
        return;
      }

      if (key === "ssl_config") {
        if (hasValidData(value) || openSections.includes(key))
          sections.push({
            key,
            title: getSectionDisplayName(key),
            data: value || {},
            isFlags: false,
          });
        return;
      }

      if (key === "path_parameters") {
        if ((Array.isArray(value) && value.length > 0) || openSections.includes(key))
          sections.push({ key, title: getSectionDisplayName(key), data: value || [] });
        return;
      }

      if (typeof value === "object") {
        if (hasValidData(value) || openSections.includes(key))
          sections.push({
            key,
            title: getSectionDisplayName(key),
            data: filterMeaningfulEntries(value as Record<string, unknown>),
          });
      } else if (value || openSections.includes(key)) {
        sections.push({ key, title: getSectionDisplayName(key), data: value });
      }
    });

    return sections;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parsed, openSections]);

  // Per-field state goes through an external store and the context value never changes, so a
  // keystroke in one field re-renders that field only, not every row of the editor (FE-PERF-2).
  // The store's state is replaced during render (so rows rendering in the same pass read the new
  // values) and subscribers are notified before paint.
  const rowState = useMemo<EditorRowState>(
    () => ({
      editing,
      editedValues,
      selected,
      bodyCollapsed,
      bodyCollapsedDefault,
      ...(suite && { parsed }),
    }),
    [editing, editedValues, selected, bodyCollapsed, bodyCollapsedDefault, suite, parsed]
  );
  const [store] = useState(() => createEditorStore(rowState));
  store.replace(rowState);
  useLayoutEffect(() => store.notify(), [store, rowState]);

  // Callbacks change identity with the state they close over; rows call the latest one through
  // stable wrappers.
  const latest = {
    toggleSelect,
    toggleEdit,
    cancelEdit,
    handleEditChange,
    deleteSingle,
    toggleBodyCollapse,
    handleAddEntry,
    handleBodyExpandCollapseAll,
    hasActiveFlags,
    getActiveFlags,
    hasValidData,
    requestConfirm,
    parsed,
  };
  const latestRef = useRef(latest);
  latestRef.current = latest;
  const openSuite = suite?.open;
  const editorCtx = useMemo<EditorCallbacks>(
    () => ({
      store,
      toggleSelect: (path) => latestRef.current.toggleSelect(path),
      toggleEdit: (path, value) => void latestRef.current.toggleEdit(path, value),
      cancelEdit: (path) => latestRef.current.cancelEdit(path),
      handleEditChange: (path, value) => latestRef.current.handleEditChange(path, value),
      deleteSingle: (path) => latestRef.current.deleteSingle(path),
      toggleBodyCollapse: (path) => latestRef.current.toggleBodyCollapse(path),
      handleAddEntry: (section) => latestRef.current.handleAddEntry(section),
      handleBodyExpandCollapseAll: () => latestRef.current.handleBodyExpandCollapseAll(),
      hasActiveFlags: (v) => latestRef.current.hasActiveFlags(v),
      getActiveFlags: (v) => latestRef.current.getActiveFlags(v),
      hasValidData: (v) => latestRef.current.hasValidData(v),
      requestConfirm: (action) => latestRef.current.requestConfirm(action),
      ...(openSuite &&
        itemId && {
          openSource: (path) => {
            const place = placeOfPath(latestRef.current.parsed, path);
            if (place) openSuite({ kind: "source", item: itemId, place });
          },
        }),
    }),
    [store, openSuite, itemId]
  );

  // Very large bodies open as raw JSON; the tree (collapsed, paged) is one click away.
  const [bodyView, setBodyView] = useState<"tree" | "raw">(() =>
    isHugeBody(parsed?.data) ? "raw" : "tree"
  );
  const bodyIsHuge = useMemo(() => isHugeBody(parsed?.data), [parsed?.data]);
  const showRawBody =
    bodyView === "raw" && bodyIsHuge && typeof parsed?.data === "object" && parsed.data !== null;

  // What the Original cURL card shows while masked; Copy puts the redacted form on the clipboard
  // (never the secrets, whether or not the card is currently revealed).
  const chosenKey = useMemo(
    () =>
      parsed
        ? JSON.stringify([
            chosenSecretValues(parsed),
            chosenSecrets(parsed),
            parsed.path_template ?? "",
          ])
        : "",
    [parsed]
  );
  // Masked by pattern and by the secret values of the request it was parsed into, which also covers
  // shell shapes the patterns miss (PowerShell cookie objects, cmd `^"` quoting).
  const maskedOriginal = useMemo(
    () =>
      originalCurl
        ? (hideInOriginal(
            (command) => redactCurlForRequest(command, initialData, { placeholder: MASK }),
            originalCurl,
            parsed ?? initialData,
            MASK
          ) ?? MASK)
        : "",
    // Only what is secret changes the text, not every edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [originalCurl, initialData, chosenKey]
  );
  const originalHasSecret = Boolean(originalCurl) && maskedOriginal !== originalCurl;
  // Whether the saved copy leaves something out that a reload would ask for again.
  const savedWithoutSecrets = useMemo(
    () => !!persistence && countVisibleRedactions(redactParsedCurl(initialData)) > 0,
    [persistence, initialData]
  );

  if (!parsed || Object.keys(parsed).length === 0) {
    return (
      <div className="p-8 text-center space-y-4">
        <p className="text-muted-foreground">No parsed data available</p>
        {onBack && (
          <Button onClick={onBack} variant="outline">
            Back to Playground
          </Button>
        )}
      </div>
    );
  }

  const bodyCount =
    parsed.data && typeof parsed.data === "object"
      ? Array.isArray(parsed.data)
        ? parsed.data.length
        : Object.keys(parsed.data).length
      : 1;

  return (
    <EditorContext.Provider value={editorCtx}>
      <div className="space-y-3 bg-grid min-h-[calc(100vh-12rem)]">
        <OriginalRequestHeader
          originalCurl={originalCurl}
          originalCurlRedacted={originalCurlRedacted}
          originalHasSecret={originalHasSecret}
          maskedOriginal={maskedOriginal}
          persistence={persistence}
          savedWithoutSecrets={savedWithoutSecrets}
          onCopy={() =>
            void copyToClipboard(
              originalHasSecret
                ? maskedOriginal.replace(new RegExp(MASK, "g"), REDACTED_PLACEHOLDER)
                : (originalCurl ?? ""),
              originalHasSecret ? "Redacted cURL command" : "cURL command"
            )
          }
        />

        {redactedCount > 0 && (
          // role="alert" is kept on purpose: the user has to act (re-enter the values) before generating code.
          <Alert
            variant="warning"
            role="alert"
            id={redactedNoticeId}
            icon={<ShieldAlert className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />}
          >
            <span>
              Secret values in this request were redacted when it was saved.{" "}
              <strong>
                Re-enter {redactedCount} redacted value{redactedCount === 1 ? "" : "s"} to generate
                code.
              </strong>
            </span>
          </Alert>
        )}

        {heldByName && (
          <Alert icon={<ShieldAlert className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />}>
            Secret values were left out when this was saved. The tests read them from environment
            variables, so code can be generated as it is.
          </Alert>
        )}

        <RequestWarnings parsed={parsed} />

        {/* Toolbar */}
        <div className="flex items-center justify-between flex-wrap gap-3 px-3 py-2 rounded-lg border bg-muted/30">
          {/* Left: Navigation + Undo/Redo */}
          <div className="flex gap-2 items-center">
            {onBack && (
              <Button variant="ghost" size="sm" onClick={onBack} className="gap-1.5">
                ← Back
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              onClick={() => requestConfirm({ type: "reset" })}
              className="gap-1.5 text-muted-foreground hover:text-foreground"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset
            </Button>
            <div className="w-px h-5 bg-border" />
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8"
              onClick={undo}
              disabled={!canUndo}
              title="Undo (Ctrl+Z)"
              aria-label="Undo"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8"
              onClick={redo}
              disabled={!canRedo}
              title="Redo (Ctrl+Y)"
              aria-label="Redo"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </Button>
          </div>

          {/* Right: Actions */}
          <div className="flex items-center gap-1.5 flex-wrap">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setShowPreviewDialog(true)}
              className="gap-1.5"
              title="Preview request"
            >
              <Eye className="w-3.5 h-3.5" />
              Preview
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setShowDiffDialog(true)}
              disabled={!canUndo}
              className="gap-1.5"
              title="Review changes"
            >
              <GitCompare className="w-3.5 h-3.5" />
              Changes
            </Button>
            {livePreview && wide && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => livePreview.onOpenChange(!livePreview.open)}
                className={
                  livePreview.open ? "gap-1.5 bg-accent text-accent-foreground" : "gap-1.5"
                }
                aria-pressed={livePreview.open}
                title={livePreview.open ? "Hide the live code" : "Show the code beside the editor"}
              >
                <PanelRight className="w-3.5 h-3.5" />
                Live code
              </Button>
            )}
            {/* Primary action — always visible */}
            <Button
              onClick={() => setShowCodeDialog(true)}
              size="sm"
              variant={quietGenerate ? "outline" : "default"}
              className="gap-1.5"
              disabled={redactedCount > 0}
              aria-describedby={redactedCount > 0 ? redactedNoticeId : undefined}
              title={
                redactedCount > 0
                  ? `Re-enter ${redactedCount} redacted value${redactedCount === 1 ? "" : "s"} to generate code`
                  : "Generate Code (Ctrl+G)"
              }
            >
              <Code className="w-3.5 h-3.5" />
              Generate Code
            </Button>

            {/* Secondary actions — visible on sm+, collapse to dropdown on mobile */}
            <div className="hidden sm:flex items-center gap-1.5">
              <div className="w-px h-6 bg-border mx-0.5" />
              <Button
                variant="outline"
                size="sm"
                onClick={handleAddSection}
                disabled={missingSections.length === 0}
                className="gap-1.5"
              >
                <FolderPlus className="w-3.5 h-3.5" />
                Add Section
                {missingSections.length > 0 && (
                  <span className="text-xs text-muted-foreground">({missingSections.length})</span>
                )}
              </Button>
              {onSave && (
                <Button variant="outline" size="sm" onClick={handleSave} className="gap-1.5">
                  <Save className="w-3.5 h-3.5" />
                  Save
                </Button>
              )}
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowExportDialog(true)}
                className="gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                Export
              </Button>
            </div>

            {/* Mobile overflow dropdown */}
            <div className="sm:hidden">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="outline"
                    size="icon"
                    className="h-8 w-8"
                    aria-label="More actions"
                  >
                    <MoreHorizontal className="w-4 h-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem
                    onClick={handleAddSection}
                    disabled={missingSections.length === 0}
                  >
                    <FolderPlus className="w-4 h-4 mr-2" />
                    Add Section
                    {missingSections.length > 0 && (
                      <span className="ml-1 text-xs text-muted-foreground">
                        ({missingSections.length})
                      </span>
                    )}
                  </DropdownMenuItem>
                  {onSave && (
                    <DropdownMenuItem onClick={handleSave}>
                      <Save className="w-4 h-4 mr-2" />
                      Save
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => setShowExportDialog(true)}>
                    <Download className="w-4 h-4 mr-2" />
                    Export JSON
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>

            {/* Selection actions: only once something is ticked. A disabled, salmon "Delete (0)" on screen the
                whole time read as a warning and took toolbar space for nothing (D-12). */}
            {selected.size > 0 && (
              <>
                <div className="w-px h-6 bg-border mx-1" />
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setSelected(new Set())}
                  className="gap-1.5 text-muted-foreground"
                >
                  Clear ({selected.size})
                </Button>
                <Button
                  variant="destructive"
                  size="sm"
                  onClick={deleteSelected}
                  className="gap-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete ({selected.size})
                </Button>
              </>
            )}
          </div>
        </div>

        {/* Code Generation Dialog */}
        {codeDialogUsed && !renderGenerate && (
          <Suspense fallback={null}>
            <CodeGenerationDialog
              open={showCodeDialog}
              onOpenChange={setShowCodeDialog}
              parsedData={codegenParsedRef.current ?? parsedWithEdits}
            />
          </Suspense>
        )}
        {codeDialogUsed && renderGenerate && (
          <Suspense fallback={null}>
            {renderGenerate({ open: showCodeDialog, onOpenChange: setShowCodeDialog })}
          </Suspense>
        )}

        {/* The dialogs below are mounted only while open (or closing): see useMountedWhileOpen. */}
        {/* Request Preview Dialog */}
        {previewMounted && (
          <RequestPreviewDialog
            open={showPreviewDialog}
            onOpenChange={setShowPreviewDialog}
            parsedData={parsedWithEdits}
          />
        )}

        {/* Export JSON Dialog */}
        {exportMounted && (
          <ExportJsonDialog
            open={showExportDialog}
            onOpenChange={setShowExportDialog}
            parsedData={parsedWithEdits}
          />
        )}

        {/* Diff View Dialog */}
        {diffMounted && (
          <DiffViewDialog
            open={showDiffDialog}
            onOpenChange={setShowDiffDialog}
            originalParsed={originalParsed as import("@/types/curl").ParsedCurl}
            currentParsed={parsed}
            onRevert={revertField}
          />
        )}

        {/* Confirmation Dialog */}
        <Dialog
          open={pendingConfirm !== null}
          onOpenChange={(open) => !open && setPendingConfirm(null)}
        >
          <DialogContent className="max-w-sm">
            <DialogHeader>
              <DialogTitle>
                {pendingConfirm?.type === "reset" ? "Reset all changes?" : "Delete section?"}
              </DialogTitle>
              <DialogDescription>
                {pendingConfirm?.type === "reset"
                  ? "This will restore all fields to their original parsed values. Any edits you made will be lost."
                  : `The "${
                      pendingConfirm?.type === "deleteSection"
                        ? VALID_SECTIONS[pendingConfirm.key as keyof typeof VALID_SECTIONS] ||
                          pendingConfirm.key
                        : ""
                    }" section and all its entries will be permanently removed.`}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setPendingConfirm(null)}>
                Cancel
              </Button>
              <Button variant="destructive" onClick={executeConfirm}>
                {pendingConfirm?.type === "reset" ? "Reset" : "Delete"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Add Entry Dialog */}
        <Dialog open={showAddDialog} onOpenChange={setShowAddDialog}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                {addDialogSection === "flags" || addDialogSection === "ssl_config"
                  ? "Add Flag"
                  : "Add New Entry"}
              </DialogTitle>
              <DialogDescription className="sr-only">
                Enter the details of the entry to add to this section.
              </DialogDescription>
            </DialogHeader>
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                // Replacing a value takes a press on Replace; Enter alone does not do it.
                if (duplicateKey === null) saveNewEntry();
              }}
            >
              <div>
                <label htmlFor="add-entry-key" className="text-sm font-medium mb-2 block">
                  {addDialogSection === "flags" || addDialogSection === "ssl_config"
                    ? "Flag Name"
                    : "Key"}
                </label>
                <Input
                  id="add-entry-key"
                  value={newKey}
                  onChange={(e) => setNewKey(e.target.value)}
                  autoComplete="off"
                  list={entryKeys ? "add-entry-keys" : undefined}
                  placeholder={`e.g., ${
                    entryKeys?.[0] ?? (addDialogSection === "flags" ? "insecure" : ENTRY_EXAMPLE[addDialogSection] ?? "name")
                  }`}
                />
                {entryKeys && (
                  <>
                    <datalist id="add-entry-keys">
                      {entryKeys.map((key) => (
                        <option key={key} value={key}>
                          {fieldLabel(key)}
                        </option>
                      ))}
                    </datalist>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Used by the generated code: {entryKeys.join(", ")}
                    </p>
                  </>
                )}
              </div>
              {addDialogSection !== "flags" && addDialogSection !== "ssl_config" && (
                <div>
                  <label htmlFor="add-entry-value" className="text-sm font-medium mb-2 block">
                    Value
                  </label>
                  <Input
                    id="add-entry-value"
                    value={newValue}
                    onChange={(e) => setNewValue(e.target.value)}
                    placeholder="Enter value"
                  />
                </div>
              )}
              {addEntryError && (
                <p role="alert" className="text-sm text-destructive">
                  {addEntryError}
                </p>
              )}
              {duplicateKey !== null && (
                <p
                  role="alert"
                  className="text-sm p-2 rounded-md border border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-200"
                >
                  {duplicateKey === newKey.trim()
                    ? `"${duplicateKey}" already exists. Replace its value?`
                    : `"${duplicateKey}" already exists (header names ignore case). Replace it with "${newKey.trim()}"?`}
                </p>
              )}
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setShowAddDialog(false)}>
                  Cancel
                </Button>
                {duplicateKey !== null ? (
                  <Button
                    type="button"
                    variant="destructive"
                    onClick={() => saveNewEntry({ overwrite: true })}
                  >
                    Replace
                  </Button>
                ) : (
                  <Button type="submit" disabled={!newKey.trim()}>
                    {addDialogSection === "flags" || addDialogSection === "ssl_config"
                      ? "Add Flag"
                      : "Add Entry"}
                  </Button>
                )}
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        {/* Add Section Dialog */}
        <Dialog open={showNewSectionDialog} onOpenChange={setShowNewSectionDialog}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Add Missing Section</DialogTitle>
              <DialogDescription className="sr-only">
                Choose a section to add to this request.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
              <div>
                <label htmlFor="add-section-select" className="text-sm font-medium mb-2 block">
                  Select Section
                </label>
                <Select value={newSectionName} onValueChange={setNewSectionName}>
                  <SelectTrigger id="add-section-select">
                    <SelectValue placeholder="Choose a section" />
                  </SelectTrigger>
                  <SelectContent>
                    {missingSections.map(([key, label]) => (
                      <SelectItem key={key} value={key}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {newSectionName === "data" && (
                <div>
                  <label htmlFor="add-section-body" className="text-sm font-medium mb-2 block">
                    Body
                  </label>
                  <Textarea
                    id="add-section-body"
                    value={newBody}
                    onChange={(e) => setNewBody(e.target.value)}
                    placeholder='{"name": "John"}'
                    spellCheck={false}
                    className="min-h-[120px] font-mono text-xs"
                  />
                </div>
              )}
              <DialogFooter>
                <Button variant="outline" onClick={() => setShowNewSectionDialog(false)}>
                  Cancel
                </Button>
                <Button
                  onClick={() => {
                    if (newSectionName !== "data") return saveNewSection();
                    addBody(newBody);
                    setShowNewSectionDialog(false);
                    setNewBody("");
                  }}
                  disabled={!newSectionName || (newSectionName === "data" && !newBody.trim())}
                >
                  Add Section
                </Button>
              </DialogFooter>
            </div>
          </DialogContent>
        </Dialog>

        <div
          className={
            showLiveCode
              ? "grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-4 items-start"
              : undefined
          }
        >
          <DesignTabs
            shown={suite !== null && itemId !== undefined && isActive}
            tab={tab}
            onTabChange={onTabChange}
            parsed={parsed}
            itemId={itemId ?? ""}
            onChange={setParsed}
          >
            <Card className="max-sm:rounded-none max-sm:border-x-0 max-sm:bg-transparent max-sm:shadow-none sm:shadow-md">
              <CardHeader className="flex-row flex-wrap items-baseline gap-x-3 space-y-0 pb-3 pt-4 max-sm:px-0">
                {/* The page title: an <h1> (the batch route renders its own, so there it is an <h2>). */}
                <CardTitle as={headingLevel} className="text-xl sm:text-2xl text-primary">
                  Edit Parsed Request
                </CardTitle>
                <p className="text-sm text-muted-foreground">
                  Edit values, manage sections, and generate code
                </p>
              </CardHeader>
              <CardContent className="max-sm:px-0">
                {suite !== null && itemId !== undefined && isActive && (
                  <Suspense fallback={null}>
                    <RequestExtras parsed={parsed} itemId={itemId} onChange={setParsed} />
                  </Suspense>
                )}
                <Accordion
                  type="multiple"
                  value={openSections}
                  onValueChange={setOpenSections}
                  className="space-y-3"
                >
                  {sectionsToRender.map((section) => (
                    <SectionRenderer
                      key={section.key}
                      title={section.title}
                      sectionKey={section.key}
                      data={section.data}
                      isTopLevel={section.key === "request"}
                      isFlagsSection={section.isFlags}
                    />
                  ))}

                  {/* Request Body */}
                  {parsed.data &&
                    (typeof parsed.data === "object"
                      ? Array.isArray(parsed.data)
                        ? parsed.data.length > 0
                        : Object.keys(parsed.data).length > 0
                      : parsed.data) && (
                      <AccordionItem value="data" className="border-l-2 border-l-indigo-500 pl-2">
                        <AccordionTrigger
                          headingLevel={sectionLevel}
                          actions={
                            showRawBody ? undefined : (
                              <button
                                type="button"
                                className="h-7 px-3 inline-flex items-center justify-center rounded-md text-xs font-medium hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                aria-label={
                                  allExpanded ? "Collapse all body nodes" : "Expand all body nodes"
                                }
                                onClick={handleBodyExpandCollapseAll}
                              >
                                {allExpanded ? (
                                  <>
                                    <Minimize2 className="h-3 w-3 mr-1" aria-hidden="true" />
                                    Collapse All
                                  </>
                                ) : (
                                  <>
                                    <Maximize2 className="h-3 w-3 mr-1" aria-hidden="true" />
                                    Expand All
                                  </>
                                )}
                              </button>
                            )
                          }
                        >
                          <span className="flex items-center gap-2">
                            <FileText
                              className="w-4 h-4 text-muted-foreground"
                              aria-hidden="true"
                            />
                            Request Body
                            {/* Decorative count: kept out of the trigger's accessible name (QU-3). */}
                            <Badge
                              variant="secondary"
                              aria-hidden="true"
                              aria-label={`${bodyCount} ${bodyCount === 1 ? "entry" : "entries"}`}
                            >
                              {bodyCount}
                            </Badge>
                          </span>
                        </AccordionTrigger>
                        <AccordionContent>
                          <div className="bg-muted/30 rounded-md p-3 font-mono text-sm overflow-x-auto">
                            {showRawBody ? (
                              <RawBodyView
                                data={parsed.data}
                                onApply={replaceBody}
                                onShowTree={() => setBodyView("tree")}
                              />
                            ) : typeof parsed.data === "object" && parsed.data !== null ? (
                              <>
                                {bodyIsHuge && (
                                  <div className="mb-2 flex justify-end font-sans">
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      className="h-7 text-xs"
                                      onClick={() => setBodyView("raw")}
                                    >
                                      Show as raw JSON
                                    </Button>
                                  </div>
                                )}
                                <BodyChildList
                                  value={parsed.data as Record<string, unknown> | unknown[]}
                                  path="data"
                                  level={0}
                                  bracketIndices={false}
                                />
                              </>
                            ) : (
                              <BodyTextField text={String(parsed.data)} />
                            )}
                          </div>
                        </AccordionContent>
                      </AccordionItem>
                    )}

                  {/* Client Context */}
                  {((parsed.user_agent && parsed.user_agent.trim() !== "") ||
                    (parsed.referer && parsed.referer.trim() !== "") ||
                    parsed.proxy) && (
                    <SectionRenderer
                      title="Client Context"
                      sectionKey="context"
                      isTopLevel
                      data={{
                        ...(parsed.user_agent &&
                          parsed.user_agent.trim() !== "" && { user_agent: parsed.user_agent }),
                        ...(parsed.referer &&
                          parsed.referer.trim() !== "" && { referer: parsed.referer }),
                        ...(parsed.proxy && { proxy: parsed.proxy }),
                      }}
                    />
                  )}
                </Accordion>
              </CardContent>
            </Card>
          </DesignTabs>
          {showLiveCode && (
            <Suspense fallback={null}>
              {/* While a dialog is open the preview is inert: it may re-render after the dialog hid the
                  page, and its copy/download buttons would otherwise be reachable behind the dialog. */}
              {/* As tall as the editor, so the preview, which sticks to the top, stays on screen all the way down. */}
              <div
                className="self-stretch"
                {...(anyDialogOpen ? { inert: "", "aria-hidden": true } : {})}
              >
                <LiveCodePreview
                  parsed={parsedWithEdits}
                  blockedReason={
                    redactedCount > 0
                      ? `Re-enter ${redactedCount} redacted value${redactedCount === 1 ? "" : "s"} to see the code.`
                      : undefined
                  }
                  itemId={itemId}
                  onHide={() => livePreview?.onOpenChange(false)}
                  onMoreOptions={() => setShowCodeDialog(true)}
                />
              </div>
            </Suspense>
          )}
        </div>
      </div>
    </EditorContext.Provider>
  );
}

interface DesignTabsProps {
  /** False where the editor stands alone or is hidden: then only the request is drawn. */
  shown: boolean;
  tab: EditorTab;
  onTabChange?: (tab: EditorTab) => void;
  parsed: ParsedCurl;
  itemId: string;
  onChange: (parsed: ParsedCurl) => void;
  children: React.ReactNode;
}

/** Request, Data cases, Checks: the request itself and what is tested about it. */
function DesignTabs({
  shown,
  tab,
  onTabChange,
  parsed,
  itemId,
  onChange,
  children,
}: DesignTabsProps) {
  if (!shown) return <>{children}</>;
  const design = parsed.test_design;
  const fields = design?.cases?.fields.length ?? 0;
  const checks = design?.checks?.length ?? 0;
  const count = (n: number) =>
    n > 0 ? (
      <span
        aria-hidden="true"
        className="ml-1.5 rounded-full bg-primary/15 px-1.5 text-[11px] leading-4 text-primary"
      >
        {n}
      </span>
    ) : null;
  return (
    <Tabs
      value={tab}
      onValueChange={(next) => onTabChange?.(next as EditorTab)}
      className="min-w-0"
    >
      <TabsList aria-label="Parts of the request" className="shadow-inner">
        <TabsTrigger value="request">Request</TabsTrigger>
        <TabsTrigger value="cases">Data cases{count(fields)}</TabsTrigger>
        <TabsTrigger value="checks">Checks{count(checks)}</TabsTrigger>
      </TabsList>
      <TabsContent value="request">{children}</TabsContent>
      <Suspense fallback={<div className="mt-2 h-40 animate-pulse rounded-lg bg-muted" />}>
        <TabsContent value="cases">
          <CasesTab parsed={parsed} itemId={itemId} onChange={onChange} />
        </TabsContent>
        <TabsContent value="checks">
          <ChecksTab parsed={parsed} itemId={itemId} onChange={onChange} />
        </TabsContent>
      </Suspense>
    </Tabs>
  );
}

export default memo(ParsedCurlEditor);
