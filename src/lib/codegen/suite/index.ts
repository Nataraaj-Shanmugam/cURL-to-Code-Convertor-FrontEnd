/** Makes a whole project from a suite: tests, support files, build files and README, in any of the five languages. */
import type { TargetFile, TargetId } from "../targets/info";
import { planSuite, type SuiteJob, type SuitePlan } from "./plan";

export { SuitePlanError, type SuiteItem, type SuiteJob, type SuiteSettings } from "./plan";

export interface SuiteResult {
  files: TargetFile[];
  warnings: string[];
  /** What the chosen language can't do for this suite, in plain words. */
  left: string[];
  /** Names that have to be set before the tests run: secrets, and settings without a default. */
  needs: string[];
}

type Emitter = (plan: SuitePlan) => { files: TargetFile[]; warnings: string[] };

const LOADERS: Record<TargetId, () => Promise<Emitter>> = {
  "java-restassured": async () => (await import("./java")).emitJava,
  "java-httpclient": async () => (await import("./java")).emitJava,
  "playwright-java": async () => (await import("./java")).emitJava,
  "playwright-ts": async () => (await import("./typescript")).emitTypeScript,
  "python-pytest": async () => (await import("./python")).emitPython,
};

export async function generateSuite(job: SuiteJob): Promise<SuiteResult> {
  const plan = planSuite(job);
  const emit = await LOADERS[job.settings.target]();
  const out = emit(plan);
  return {
    files: out.files,
    warnings: [...new Set([...plan.warnings, ...out.warnings])],
    left: plan.left,
    needs: [
      ...plan.secrets,
      ...plan.settingsList.filter((s) => s.value === null).map((s) => s.name),
    ],
  };
}
