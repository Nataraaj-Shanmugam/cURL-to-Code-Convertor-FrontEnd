import { useEffect, useRef, type KeyboardEvent } from "react";

const isTextBox = (el: EventTarget): el is HTMLInputElement | HTMLTextAreaElement =>
  el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && el.type !== "checkbox");

interface EditKeysOptions {
  isEditing: boolean;
  /** False while what is typed can't be saved (JSON that doesn't parse). */
  canSave?: boolean;
  onSave: () => void;
  onCancel: () => void;
}

/**
 * Keys of a value edited in place: the box has the focus as soon as it opens, Enter saves (Ctrl/Cmd+Enter in a
 * box of several lines, where Enter is a new line) and Esc puts the old value back. The focus then returns to the
 * row's Edit button, so the keyboard user carries on from the same place.
 */
export function useEditKeys<Row extends HTMLElement = HTMLDivElement>({
  isEditing,
  canSave = true,
  onSave,
  onCancel,
}: EditKeysOptions) {
  const rowRef = useRef<Row>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(isEditing);
  useEffect(() => {
    if (isEditing && !wasEditing.current)
      rowRef.current
        ?.querySelector<HTMLElement>("input:not([type=checkbox]):not([role=checkbox]), textarea")
        ?.focus();
    // The button can be disabled when the key is pressed (JSON that doesn't parse), so it takes the focus here.
    if (!isEditing && wasEditing.current && document.activeElement === document.body)
      buttonRef.current?.focus();
    wasEditing.current = isEditing;
  }, [isEditing]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (!isEditing || !isTextBox(e.target) || e.nativeEvent.isComposing) return;
    if (e.key === "Escape") {
      e.preventDefault();
      buttonRef.current?.focus();
      onCancel();
    } else if (
      e.key === "Enter" &&
      (!(e.target instanceof HTMLTextAreaElement) || e.ctrlKey || e.metaKey)
    ) {
      e.preventDefault();
      if (!canSave) return;
      buttonRef.current?.focus();
      onSave();
    }
  };
  return { rowRef, buttonRef, onKeyDown };
}
