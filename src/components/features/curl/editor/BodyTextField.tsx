import { Edit2, Save, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { maskValues } from "@/lib/design/setValue";
import { MASK, redactBodyString } from "@/lib/utils/redaction";
import { useChosenValues, useEditorContext, useFieldState } from "./EditorContext";
import { ROW_ACTION, ROW_DELETE } from "./rowActions";
import { MaskedText } from "./SecretValue";
import { useEditKeys } from "./useEditKeys";

/** A body that is text (XML, a form, plain text) rather than JSON: shown whole, edited in one box. */
export default function BodyTextField({ text }: { text: string }) {
  const { toggleEdit, cancelEdit, handleEditChange, deleteSingle } = useEditorContext();
  const { isEditing, editedValue } = useFieldState("data");
  const chosen = useChosenValues(true);
  const { rowRef, buttonRef, onKeyDown } = useEditKeys({
    isEditing,
    onSave: () => toggleEdit("data", text),
    onCancel: () => cancelEdit("data"),
  });
  return (
    <div
      ref={rowRef}
      onKeyDown={onKeyDown}
      className={isEditing ? "space-y-2" : "flex items-start gap-2"}
    >
      {isEditing ? (
        <Textarea
          value={String(editedValue ?? text)}
          onChange={(e) => handleEditChange("data", e.target.value)}
          aria-label="Value of body"
          className="font-mono text-xs min-h-[120px] resize-y"
        />
      ) : (
        <div className="flex-1 min-w-0">
          <MaskedText
            label="request body"
            text={text}
            maskedText={maskValues(redactBodyString(text, { placeholder: MASK }), chosen, MASK)}
            className="text-xs whitespace-pre-wrap break-all"
          />
        </div>
      )}
      <div className="flex gap-1">
        <Button
          ref={buttonRef}
          variant={isEditing ? "outline" : "ghost"}
          size={isEditing ? "sm" : "icon"}
          className={isEditing ? undefined : `h-7 w-7 ${ROW_ACTION}`}
          onClick={() => toggleEdit("data", text)}
          aria-label={isEditing ? "Save body" : "Edit body"}
          title={isEditing ? "Save (Ctrl+Enter). Esc cancels." : "Edit"}
        >
          {isEditing ? (
            <>
              <Save className="h-3 w-3 mr-1" aria-hidden="true" />
              Save
            </>
          ) : (
            <Edit2 className="h-3 w-3" />
          )}
        </Button>
        {!isEditing && (
          <Button
            variant="ghost"
            size="icon"
            className={`h-7 w-7 ${ROW_DELETE}`}
            onClick={() => deleteSingle("data")}
            aria-label="Delete body"
          >
            <Trash2 className="h-3 w-3" />
          </Button>
        )}
      </div>
    </div>
  );
}
