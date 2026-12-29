import { memo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Edit2, Trash2, Save } from "lucide-react";
import { maskValues } from "@/lib/design/setValue";
import { useChosenValues, useEditorContext, useFieldState, useValueSource } from "./EditorContext";
import { ROW_ACTIONS_VISIBILITY } from "./rowActions";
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
  const { toggleSelect, toggleEdit, handleEditChange, deleteSingle } = useEditorContext();
  const { isEditing, editedValue, isSelected } = useFieldState(path);

  const currentValue = isEditing ? editedValue : value;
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

  return (
    // A grid so that below 640px the value box takes the full row under the label (checkbox, label and
    // actions share the first row), and from sm up it sits in the middle column beside the actions.
    <div className="group grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 rounded-md p-1 transition-colors hover:bg-accent/30 sm:items-start sm:gap-x-3 sm:p-2">
      <Checkbox
        checked={isSelected}
        onCheckedChange={() => toggleSelect(path)}
        className="col-start-1 row-start-1 sm:mt-1"
        disabled={isNonDeletable}
        aria-label={`Select ${label} for deletion`}
      />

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
            <Textarea
              value={
                typeof currentValue === "string"
                  ? currentValue
                  : JSON.stringify(currentValue, null, 2)
              }
              onChange={(e) => {
                try {
                  handleEditChange(path, JSON.parse(e.target.value) as unknown);
                } catch {
                  handleEditChange(path, e.target.value);
                }
              }}
              className="font-mono text-xs min-h-[100px] resize-y"
            />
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

      <div className={`col-start-3 row-start-1 flex gap-1 sm:row-span-2 ${ROW_ACTIONS_VISIBILITY}`}>
        <SourceButton path={path} label={label} className="h-8 w-8" />
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8"
          onClick={() => {
            // A multi-line editor can't be masked, so editing a secret object means seeing it.
            if (!isEditing && isSecret && isComplex) setRevealed(true);
            toggleEdit(path, value);
          }}
          aria-label={isEditing ? `Save ${label}` : `Edit ${label}`}
        >
          {isEditing ? <Save className="h-3 w-3" /> : <Edit2 className="h-3 w-3" />}
        </Button>
        {!isNonDeletable && (
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 text-destructive hover:text-destructive hover:bg-destructive/10"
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
