/**
 * The live preview's choices and whether it is open, remembered in localStorage; they hold no request data. The
 * language is the app's one choice (targetChoice.ts). Kept apart from the generator so the editor page can read
 * them without loading it.
 */
import type { TargetId } from "@/lib/codegen/targets/info";
import { DEFAULT_CODEGEN_CHOICES, loadCodegenChoices } from "@/lib/utils/codegenChoices";

export interface PreviewSettings {
  target: TargetId;
  secretsAsEnv: boolean;
}

/** Secrets read from environment variables by default, so code copied from the preview holds none. */
export const DEFAULT_PREVIEW_SETTINGS: PreviewSettings = {
  target: DEFAULT_CODEGEN_CHOICES.target,
  secretsAsEnv: true,
};

const SETTINGS_KEY = "curlcraft.preview";
const OPEN_KEY = "curlcraft.preview.open";

function store(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function loadPreviewSettings(): PreviewSettings {
  try {
    const raw = JSON.parse(
      store()?.getItem(SETTINGS_KEY) ?? "null"
    ) as Partial<PreviewSettings> | null;
    return {
      target: loadCodegenChoices().target,
      secretsAsEnv:
        typeof raw?.secretsAsEnv === "boolean"
          ? raw.secretsAsEnv
          : DEFAULT_PREVIEW_SETTINGS.secretsAsEnv,
    };
  } catch {
    return DEFAULT_PREVIEW_SETTINGS;
  }
}

export function savePreviewSettings({ secretsAsEnv }: PreviewSettings): void {
  try {
    store()?.setItem(SETTINGS_KEY, JSON.stringify({ secretsAsEnv }));
  } catch {
    // Storage full or blocked: the choice lasts for this visit only.
  }
}

/** The live code is shown unless the user hid it. */
export function loadPreviewOpen(): boolean {
  try {
    return store()?.getItem(OPEN_KEY) !== "false";
  } catch {
    return true;
  }
}

export function savePreviewOpen(open: boolean): void {
  try {
    store()?.setItem(OPEN_KEY, String(open));
  } catch {
    // As above.
  }
}
