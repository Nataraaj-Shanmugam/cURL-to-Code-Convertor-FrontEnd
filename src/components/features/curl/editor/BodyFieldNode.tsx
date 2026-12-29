import { memo, useId, useState } from "react";
import { BODY_CHILD_PAGE } from "@/lib/utils/bodySize";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Edit2, Trash2, Save, ChevronDown, ChevronRight } from "lucide-react";
import { maskValues } from "@/lib/design/setValue";
import { useChosenValues, useEditorContext, useFieldState, useValueSource } from "./EditorContext";
import { ROW_ACTION, ROW_DELETE } from "./rowActions";
import { useEditKeys } from "./useEditKeys";
import { RevealToggle, MaskedString } from "./SecretValue";
import SourceButton, { CHOSEN_REASON, RedactedBadge, SourceChip } from "./SourceButton";
import {
  MASK,
  countRedactions,
  isSecretField,
  redactFieldValue,
  redactText,
  secretReason,
} from "@/lib/utils/redaction";
import { jsonLosesDigits } from "@/lib/codegen/values";
import { decodePath, encodePath, toDisplayPath } from "@/lib/utils/fieldPath";

interface BodyFieldNodeProps {
  fieldKey: string;
  value: unknown;
  /** Escaped path id (see fieldPath.ts), e.g. `data.items.0.sku`. */
  path: string;
  level?: number;
}

interface BodyChildListProps {
  value: Record<string, unknown> | unknown[];
  /** Path id of the container (`data` for the body root). */
  path: string;
  level: number;
  /** Label array items `[0]` (nested) or `0` (the body root, as before). */
  bracketIndices?: boolean;
}

/**
 * The children of a body object/array, a page at a time: a container with thousands of entries
 * (a bulk payload) shows the first BODY_CHILD_PAGE and a "Show more" button instead of mounting
 * every row (FE-PERF-1).
 */
function BodyChildListImpl({ value, path, level, bracketIndices = true }: BodyChildListProps) {
  const [limit, setLimit] = useState(BODY_CHILD_PAGE);
  const isArray = Array.isArray(value);
  const entries: Array<[string, unknown]> = isArray
    ? (value as unknown[]).slice(0, limit).map((item, idx) => [String(idx), item])
    : Object.entries(value as Record<string, unknown>).slice(0, limit);
  const total = isArray ? (value as unknown[]).length : Object.keys(value).length;
  const remaining = total - entries.length;
  return (
    <div>
      {entries.map(([key, child]) => (
        <MemoBodyFieldNode
          key={key}
          fieldKey={isArray && bracketIndices ? `[${key}]` : key}
          value={child}
          path={`${path}.${encodePath([key])}`}
          level={level}
        />
      ))}
      {remaining > 0 && (
        <div style={{ marginLeft: `${Math.min(level * 24, 120)}px` }} className="p-1.5">
          <Button
            variant="ghost"
            size="sm"
            className="h-7 text-xs text-muted-foreground"
            onClick={() => setLimit((l) => l + BODY_CHILD_PAGE)}
          >
            Show {Math.min(BODY_CHILD_PAGE, remaining)} more ({remaining.toLocaleString()} not
            shown)
          </Button>
        </div>
      )}
    </div>
  );
}

export const BodyChildList = memo(BodyChildListImpl);

/** Why the JSON typed for an object or list can't be saved; null when it can. */
function jsonProblem(text: string): string | null {
  try {
    JSON.parse(text);
  } catch {
    return "This is not valid JSON. Correct it to save.";
  }
  return jsonLosesDigits(text)
    ? "Saving would change what you typed: a number with too many digits, one like 10.0 or 1e2, or numeric names out of order."
    : null;
}

interface JsonEditorProps {
  /** Id for the message under the box. */
  errorId: string;
  label: string;
  keyPath: string;
  text: string;
  problem: string | null;
  onChange: (text: string) => void;
}

/** A whole object or list of the body as JSON. Secret values in it stay masked, and it read-only, until revealed. */
function JsonEditor({ errorId, label, keyPath, text, problem, onChange }: JsonEditorProps) {
  const [revealed, setRevealed] = useState(false);
  let masked = text;
  try {
    const value = JSON.parse(text) as unknown;
    if (isSecretField(keyPath, value))
      masked = JSON.stringify(redactFieldValue(keyPath, value, { placeholder: MASK }), null, 2);
  } catch {
    masked = redactText(text, { placeholder: MASK });
  }
  masked = maskValues(masked, useChosenValues(true), MASK);
  // Decided when the editor opens: typing a password into it must not turn the box read-only half way.
  const [hadSecrets] = useState(masked !== text);
  const hidden = hadSecrets && !revealed;
  return (
    <div className="space-y-1 py-1">
      <div className="flex items-start gap-2">
        <Textarea
          value={hidden ? masked : text}
          readOnly={hidden}
          onChange={(e) => onChange(e.target.value)}
          rows={Math.min(16, Math.max(3, text.split("\n").length))}
          spellCheck={false}
          aria-label={`Value of ${label}`}
          aria-invalid={problem !== null}
          aria-describedby={problem !== null || hidden ? errorId : undefined}
          className="font-mono text-xs"
        />
        {hadSecrets && (
          <RevealToggle
            label={label}
            revealed={revealed}
            onToggle={() => setRevealed((r) => !r)}
          />
        )}
      </div>
      {(problem !== null || hidden) && (
        <div id={errorId} className="text-xs">
          {problem !== null && (
            <p role="alert" className="text-destructive">
              {problem}
            </p>
          )}
          {hidden && (
            <p className="text-muted-foreground">Reveal the hidden values to edit this.</p>
          )}
        </div>
      )}
    </div>
  );
}

function BodyFieldNode({ fieldKey, value, path, level = 0 }: BodyFieldNodeProps) {
  const { toggleBodyCollapse, toggleEdit, cancelEdit, handleEditChange, deleteSingle } =
    useEditorContext();
  const { isEditing, editedValue, isCollapsed } = useFieldState(path);

  const currentValue = isEditing && editedValue !== undefined ? editedValue : value;
  const isComplex = typeof value === "object" && value !== null;
  const indent = Math.min(level * 24, 120); // cap at 5 levels to prevent mobile overflow

  // Leaf values under a secret-named key (password, token, ...) are masked until revealed.
  const [revealed, setRevealed] = useState(false);
  const keyPath = toDisplayPath(decodePath(path));
  const source = useValueSource(path);
  const chosen = source?.secret ?? false;
  const isSecret = !isComplex && (chosen || isSecretField(keyPath, value));
  const needsReentry = !isComplex && countRedactions(value) > 0;
  const hidden = isSecret && !revealed;
  const errorId = useId();
  const editsJson = isComplex && isEditing;
  const jsonText = !editsJson
    ? ""
    : typeof currentValue === "string"
      ? currentValue
      : JSON.stringify(currentValue, null, 2);
  const problem = editsJson ? jsonProblem(jsonText) : null;
  const { rowRef, buttonRef, onKeyDown } = useEditKeys({
    isEditing,
    canSave: problem === null,
    onSave: () => toggleEdit(path, value),
    onCancel: () => cancelEdit(path),
  });

  if (isComplex) {
    const isArray = Array.isArray(value);
    const complexValue = value as Record<string, unknown> | unknown[];

    return (
      <div className="my-1" ref={rowRef} onKeyDown={onKeyDown}>
        <div
          className="flex items-center gap-2 p-1.5 hover:bg-accent/30 rounded transition-colors"
          style={{ marginLeft: `${indent}px` }}
        >
          <Button
            variant="ghost"
            size="icon"
            className="h-6 w-6 p-0"
            onClick={() => toggleBodyCollapse(path)}
            aria-label={isCollapsed ? `Expand ${fieldKey}` : `Collapse ${fieldKey}`}
          >
            {isCollapsed ? (
              <ChevronRight className="h-3 w-3" />
            ) : (
              <ChevronDown className="h-3 w-3" />
            )}
          </Button>

          <span className="font-mono text-sm font-semibold text-foreground">
            {fieldKey}
            <Badge variant="secondary" className="ml-2 font-mono text-[11px]">
              {isArray
                ? `Array[${(complexValue as unknown[]).length}]`
                : `Object{${Object.keys(complexValue as Record<string, unknown>).length}}`}
            </Badge>
          </span>

          <div className="ml-auto flex gap-0.5">
            <Button
              ref={buttonRef}
              variant="ghost"
              size="icon"
              className={`h-6 w-6 ${ROW_ACTION}`}
              title={isEditing ? "Save (Ctrl+Enter). Esc cancels." : "Edit"}
              onClick={() => toggleEdit(path, value)}
              disabled={problem !== null}
              aria-label={isEditing ? `Save ${fieldKey}` : `Edit ${fieldKey}`}
            >
              {isEditing ? <Save className="h-3 w-3" /> : <Edit2 className="h-3 w-3" />}
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className={`h-6 w-6 ${ROW_DELETE}`}
              onClick={() => deleteSingle(path)}
              aria-label={`Delete ${fieldKey}`}
            >
              <Trash2 className="h-3 w-3" />
            </Button>
          </div>
        </div>

        {/* The JSON editor takes the children's place; they mount only while expanded. */}
        {isEditing ? (
          <div style={{ marginLeft: `${Math.min((level + 1) * 24, 120)}px` }}>
            <JsonEditor
              errorId={errorId}
              label={fieldKey}
              keyPath={keyPath}
              text={jsonText}
              problem={problem}
              onChange={(text) => handleEditChange(path, text)}
            />
          </div>
        ) : (
          !isCollapsed && <BodyChildList value={complexValue} path={path} level={level + 1} />
        )}
      </div>
    );
  }

  return (
    <div
      ref={rowRef}
      onKeyDown={onKeyDown}
      className="flex items-center gap-2 p-1.5 hover:bg-accent/30 rounded transition-colors"
      style={{ marginLeft: `${indent}px` }}
    >
      <div className="flex-1 min-w-0 flex items-center gap-2">
        <span className="font-mono text-sm font-medium text-muted-foreground min-w-[120px]">
          {fieldKey}:
        </span>
        {isEditing ? (
          <Input
            value={String(currentValue ?? "")}
            onChange={(e) => handleEditChange(path, e.target.value)}
            type={hidden ? "password" : "text"}
            autoComplete="off"
            onFocus={needsReentry ? (e) => e.target.select() : undefined}
            aria-label={`Value of ${fieldKey}`}
            className="font-mono text-xs h-7"
          />
        ) : (
          <span className="font-mono text-sm text-foreground">
            {hidden ? (
              <MaskedString
                text={`"${chosen ? MASK : String(redactFieldValue(keyPath, value, { placeholder: MASK }))}"`}
              />
            ) : typeof value === "string" ? (
              `"${value}"`
            ) : (
              String(value ?? "null")
            )}
          </span>
        )}
        {needsReentry && (
          <RedactedBadge heldBy={source?.heldBy} />
        )}
        {isSecret && (
          <RevealToggle
            label={fieldKey}
            reason={chosen ? CHOSEN_REASON : secretReason(keyPath, value)}
            revealed={revealed}
            onToggle={() => setRevealed((r) => !r)}
          />
        )}
        <SourceChip path={path} />
      </div>

      <div className="flex gap-0.5">
        <SourceButton path={path} label={fieldKey} className={`h-6 w-6 ${ROW_ACTION}`} />
        <Button
          ref={buttonRef}
          variant="ghost"
          size="icon"
          className={`h-6 w-6 ${ROW_ACTION}`}
          title={isEditing ? "Save (Enter). Esc cancels." : "Edit"}
          onClick={() => toggleEdit(path, value)}
          aria-label={isEditing ? `Save ${fieldKey}` : `Edit ${fieldKey}`}
        >
          {isEditing ? <Save className="h-3 w-3" /> : <Edit2 className="h-3 w-3" />}
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className={`h-6 w-6 ${ROW_DELETE}`}
          onClick={() => deleteSingle(path)}
          aria-label={`Delete ${fieldKey}`}
        >
          <Trash2 className="h-3 w-3" />
        </Button>
      </div>
    </div>
  );
}

const MemoBodyFieldNode = memo(BodyFieldNode);
export default MemoBodyFieldNode;
