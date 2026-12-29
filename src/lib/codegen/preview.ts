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
  resultFromTarget,
  type CodeGenForm,
  type GeneratedResult,
} from "@/lib/utils/codeGeneration";
import type { SuiteDesign } from "@/types/design";
import { itemTitle } from "@/lib/hooks/useWorkspace";
import {
  DEFAULT_SUITE_SETTINGS,
  isDesigned,
  methodNameOf,
  suiteJob,
} from "@/lib/design/generateSettings";
import { expectedStatus } from "@/lib/design/status";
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
  settings: PreviewSettings,
  /** The suite around the request. */
  of?: { id: string; suite: SuiteDesign }
): Promise<GeneratedResult> {
  if (of && isDesigned(parsed)) return designedPreview(parsed, settings, of);
  const { name } = parsed.test_design ?? {};
  const form = {
    ...previewForm(settings, parsed.method),
    statusCode: String(expectedStatus(parsed)[0]),
    ...(name && { methodName: methodNameOf(parsed, 0) }),
  };
  if (form.target !== "java-restassured") return generateForTarget(form, parsed);
  const config = buildGenerateConfig(form, {
    dataFormat: detectDataFormat(parsed),
    pojoDisabled: isNonBodyMethod(parsed.method),
  });
  return readGenerateResponse(generateResponse(parsed, config), config);
}

/** The request with its cases, checks and value sources, as one file that carries all it needs. */
async function designedPreview(
  parsed: ParsedCurl,
  { target, secretsAsEnv }: PreviewSettings,
  { id, suite }: { id: string; suite: SuiteDesign }
): Promise<GeneratedResult> {
  const item = { id, name: itemTitle(parsed, 0), originalCurl: "", parsed };
  const settings = { ...DEFAULT_SUITE_SETTINGS, target, secretsAsEnv, setup: "single" as const };
  const job = suiteJob(
    [item],
    { ...suite, flows: [], environments: suite.environments.slice(0, 1) },
    settings
  );
  const { files, warnings, left } = await (await import("./suite")).generateSuite(job);
  const { className } = settings;
  return resultFromTarget({ files, warnings: [...left, ...warnings] }, className, className);
}
