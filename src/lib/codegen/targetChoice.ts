/**
 * The language the user picked, one choice for the whole app: the live code, Generate Code and Generate All show
 * the same one, and a change in any of them reaches the others. Remembered in localStorage; no request data.
 */
import { useSyncExternalStore } from "react";
import type { TargetId } from "@/lib/codegen/targets/info";
import { loadCodegenChoices, saveCodegenChoices } from "@/lib/utils/codegenChoices";

const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  // Another tab changed it.
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
};

/** Set where the browser keeps nothing (storage blocked or full): the choice then lasts for this visit. */
let unsaved: TargetId | null = null;

const current = (): TargetId => unsaved ?? loadCodegenChoices().target;

export function setTargetChoice(target: TargetId): void {
  saveCodegenChoices({ target });
  unsaved = loadCodegenChoices().target === target ? null : target;
  listeners.forEach((l) => l());
}

export const useTargetChoice = (): TargetId => useSyncExternalStore(subscribe, current, current);
