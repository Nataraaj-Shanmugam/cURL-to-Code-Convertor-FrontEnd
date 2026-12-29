import type { TargetFile } from "../targets/info";
import type { SuitePlan } from "./plan";
export function emitPython(plan: SuitePlan): { files: TargetFile[]; warnings: string[] } {
  void plan;
  return { files: [], warnings: [] };
}
