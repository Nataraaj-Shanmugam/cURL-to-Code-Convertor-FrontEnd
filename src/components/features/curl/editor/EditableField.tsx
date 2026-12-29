import { memo, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Edit2, Trash2, Save } from "lucide-react";
import { maskValues } from "@/lib/design/setValue";
import { useChosenValues, useEditorContext, useFieldState, useValueSource } from "./EditorContext";
import { ROW_ACTION, ROW_DELETE } from "./rowActions";
import { useEditKeys } from "./useEditKeys";
import { MaskedString, RevealToggle } from "./SecretValue";
import SourceButton, { CHOSEN_REASON, RedactedBadge, SourceChip } from "./SourceButton";
import {
  MASK,
  countRedactions,
  isSecretField,
  redactFieldValue,
  secretReason,
} from "@/lib/utils/redaction";
import ProxyValue from "./ProxyValue";
import { decodePath, toDisplayPath } from "@/lib/utils/fieldPath";

interface EditableFieldProps {
  /** What is shown, e.g. "Base URL". */
  label: string;
  /** The key itself, e.g. "base_url"; defaults to `label`. */
  name?: string;
  value: unknown;
  /** Escaped path id (see fieldPath.ts), e.g. `query_params.filter\.name`. */
  path: string;
  /** basePath used to build `fieldPath` when isTopLevel */
  basePath?: string;
  isTopLevel?: boolean;
}

function EditableField({ label, name = label, value, path }: EditableFieldProps) {
  const { toggleSelect, toggleEdit, cancelEdit, handleEditChange, deleteSingle } =
    useEditorContext();
  const { isEditing, editedValue, isSelected } = useFieldState(path);

  const currentValue = isEditing && editedValue !== undefined ? editedValue : value;
  const isComplex = typeof value === "object" && value !== null;
  const isNonDeletable = ["method", "url", "base_url", "endpoint"].includes(name);
  const isProxy = name === "proxy" && typeof value === "string";

  // Secrets are masked until the user reveals them. A value restored from a saved session arrives
  // already redacted: it is flagged so the user re-enters it instead of generating code with a placeholder.
  const [revealed, setRevealed] = useState(false);
  // Redaction rules match on the plain `section.key` form.
  const keyPath = toDisplayPath(decodePath(path));
  const source = useValueSource(path);
  const chosen = source?.secret ?? false;
  const repeated = useChosenValues(["url", "endpoint"].includes(name));
  const holdsChosen =
    typeof value === "string" && repeated.length > 0 && maskValues(value, repeated) !== value;
  const isSecret = chosen || holdsChosen || isSecretField(keyPath, value);
  const needsReentry = countRedactions(value) > 0;
  const hidden = isSecret && !revealed;
  const displayValue = !hidden
    ? value
    : chosen
      ? MASK
      : holdsChosen
        ? maskValues(String(redactFieldValue(keyPath, value, { placeholder: MASK })), repeated, MASK)
        : redactFieldValue(keyPath, value, { placeholder: MASK });
  const reason = chosen || holdsChosen ? CHOSEN_REASON : isSecret ? secretReason(keyPath, value) : "";

  // An object or a list is saved as JSON or not at all; as text it would not be the same request any more.
  const notJson = isEditing && isComplex && typeof currentValue === "string";
  const errorId = useId();
  const { rowRef, buttonRef, onKeyDown } = useEditKeys({
    isEditing,
    canSave: !notJson,
    onSave: () => toggleEdit(path, value),
    onCancel: () => cancelEdit(path),
  });

  return (
    // A grid so that below 640px the value box takes the full row under the label (checkbox, label and
    // actions share the first row), and from sm up it sits in the middle column beside the actions.
    <div
      ref={rowRef}
      onKeyDown={onKeyDown}
      className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 rounded-md p-1 transition-colors hover:bg-accent/30 sm:items-start sm:gap-x-3 sm:p-2"
    >
      {/* A request can't do without its method or address, so those rows have nothing to tick. */}
      {!isNonDeletable && (
        <Checkbox
          checked={isSelected}
          onCheckedChange={() => toggleSelect(path)}
          className="col-start-1 row-start-1 sm:mt-1"
          aria-label={`Select ${label} for deletion`}
        />
      )}

      <div className="col-start-2 row-start-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <span className="font-semibold text-sm text-foreground break-words [overflow-wrap:anywhere]">
          {label}
        </span>
        {isNonDeletable && (
          <span className="text-xs px-1.5 py-0.5 bg-accent text-accent-foreground rounded">
            Required
          </span>
        )}
        {needsReentry && (
          <RedactedBadge heldBy={source?.heldBy} />
        )}
        {isSecret && (
          <RevealToggle
            label={label}
            reason={reason}
            revealed={revealed}
            onToggle={() => setRevealed((r) => !r)}
          />
        )}
        {hidden && <span className="text-xs text-muted-foreground">Hidden: {reason}</span>}
        <SourceChip path={path} />
      </div>

      <div className="col-span-3 row-start-2 min-w-0 sm:col-span-1 sm:col-start-2">
        {isProxy ? (
          <ProxyValue
            value={String(currentValue ?? "")}
            editing={isEditing}
            revealed={!hidden}
            onChange={(next) => handleEditChange(path, next)}
          />
        ) : isEditing ? (
          isComplex ? (
            <>
              <Textarea
                aria-invalid={notJson}
                aria-describedby={notJson ? errorId : undefined}
                value={
                  typeof currentValue === "string"
                    ? currentValue
                    : JSON.stringify(currentValue, null, 2)
                }
                onChange={(e) => {
                  try {
                    const parsed = JSON.parse(e.target.value) as unknown;
                    handleEditChange(
                      path,
                      typeof parsed === "object" && parsed !== null ? parsed : e.target.value
                    );
                  } catch {
                    handleEditChange(path, e.target.value);
                  }
                }}
                aria-label={`Value of ${label}`}
                className="font-mono text-xs min-h-[100px] resize-y"
              />
              {notJson && (
                <p id={errorId} role="alert" className="mt-1 text-xs text-destructive">
                  This is not valid JSON for a list or an object. Correct it to save.
                </p>
              )}
            </>
          ) : (
            <Input
              value={String(currentValue ?? "")}
              onChange={(e) => handleEditChange(path, e.target.value)}
              type={hidden ? "password" : "text"}
              autoComplete="off"
              onFocus={needsReentry ? (e) => e.target.select() : undefined}
              aria-label={`Value of ${label}`}
              className="font-mono text-xs"
            />
          )
        ) : (
          <pre className="text-xs font-mono whitespace-pre-wrap break-words [overflow-wrap:anywhere] bg-muted/50 p-2 rounded border border-border">
            <MaskedString
              text={
                typeof displayValue === "object"
                  ? JSON.stringify(displayValue, null, 2)
                  : String(displayValue ?? "N/A")
              }
            />
          </pre>
        )}
      </div>

      <div className="col-start-3 row-start-1 flex gap-1 sm:row-span-2">
        <SourceButton path={path} label={label} className={`h-8 w-8 ${ROW_ACTION}`} />
        <Button
          ref={buttonRef}
          disabled={notJson}
          variant="ghost"
          size="icon"
          className={`h-8 w-8 ${ROW_ACTION}`}
          onClick={() => {
            // A multi-line editor can't be masked, so editing a secret object means seeing it.
            if (!isEditing && isSecret && isComplex) setRevealed(true);
            toggleEdit(path, value);
          }}
          aria-label={isEditing ? `Save ${label}` : `Edit ${label}`}
          title={isEditing ? `Save (${isComplex ? "Ctrl+Enter" : "Enter"}). Esc cancels.` : "Edit"}
        >
          {isEditing ? <Save className="h-3 w-3" /> : <Edit2 className="h-3 w-3" />}
        </Button>
        {!isNonDeletable && (
          <Button
            variant="ghost"
            size="icon"
            className={`h-8 w-8 ${ROW_DELETE}`}
            onClick={() => deleteSingle(path)}
            aria-label={`Delete ${label}`}
          >
            <Trash2 className="h-3 w-3" />
          </Button>
        )}
      </div>
    </div>
  );
}

export default memo(EditableField);
