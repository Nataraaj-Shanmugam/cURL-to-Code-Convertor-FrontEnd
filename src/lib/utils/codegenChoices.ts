/**
 * The Generate Code dialog's last generation type and language, remembered in localStorage so the dialog opens
 * ready to generate. Neither holds request data.
 */
import { DEFAULT_TARGET, isTargetId, type TargetId } from "@/lib/codegen/targets/info";

export interface CodegenChoices {
  option: "full" | "method";
  target: TargetId;
}

/** A full test class in REST Assured until the user picks something else. */
export const DEFAULT_CODEGEN_CHOICES: CodegenChoices = { option: "full", target: DEFAULT_TARGET };

const KEY = "curlcraft.codegen";

export function loadCodegenChoices(): CodegenChoices {
  try {
    const raw = JSON.parse(
      window.localStorage.getItem(KEY) ?? "null"
    ) as Partial<CodegenChoices> | null;
    return {
      option: raw?.option === "method" ? "method" : "full",
      target: isTargetId(raw?.target) ? raw.target : DEFAULT_CODEGEN_CHOICES.target,
    };
  } catch {
    return DEFAULT_CODEGEN_CHOICES;
  }
}

export function saveCodegenChoices(patch: Partial<CodegenChoices>): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify({ ...loadCodegenChoices(), ...patch }));
  } catch {
    // Storage full or blocked: the choice lasts for this visit only.
  }
}
