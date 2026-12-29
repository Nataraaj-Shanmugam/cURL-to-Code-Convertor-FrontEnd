/**
 * Code for the live preview beside the editor: the dialog's defaults (a full test file, the class and method
 * names it suggests) with the language and the secrets choice the preview offers.
 */
import type { ParsedCurl } from "@/types/curl";
import { generateResponse } from "@/lib/codegen";
import { defaultStatusForMethod } from "@/lib/utils/codegenValidation";
import { detectDataFormat } from "@/lib/utils/dataFormatDetector";
import {
  DEFAULT_FORM,
  buildGenerateConfig,
  generateForTarget,
  isNonBodyMethod,
  readGenerateResponse,
  type CodeGenForm,
  type GeneratedResult,
} from "@/lib/utils/codeGeneration";
import type { PreviewSettings } from "./previewSettings";

/** The dialog's form with the preview's choices, and the status it expects of the request's method. */
export const previewForm = (settings: PreviewSettings, method?: string): CodeGenForm => ({
  ...DEFAULT_FORM,
  statusCode: defaultStatusForMethod(method),
  option: "full",
  target: settings.target,
  secretsAsEnv: settings.secretsAsEnv,
});

export async function generatePreview(
  parsed: ParsedCurl,
  settings: PreviewSettings
): Promise<GeneratedResult> {
  const form = previewForm(settings, parsed.method);
  if (form.target !== "java-restassured") return generateForTarget(form, parsed);
  const config = buildGenerateConfig(form, {
    dataFormat: detectDataFormat(parsed),
    pojoDisabled: isNonBodyMethod(parsed.method),
  });
  return readGenerateResponse(generateResponse(parsed, config), config);
}
