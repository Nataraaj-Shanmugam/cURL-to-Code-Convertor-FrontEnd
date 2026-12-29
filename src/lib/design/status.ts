import type { ParsedCurl } from "@/types/curl";
import type { SuiteDesign, TestDesign } from "@/types/design";
import { defaultStatusForMethod } from "@/lib/utils/codegenValidation";

/** The statuses a request should give: the user's own, else the success its spec documents, else the usual one. */
export function expectedStatus(parsed: ParsedCurl): number[] {
  const design = parsed.test_design;
  if (design?.status?.length) return design.status;
  const usual = Number(defaultStatusForMethod(parsed.method)) || 200;
  const documented = (design?.spec?.statuses ?? []).filter((s) => /^2\d\d$/.test(s)).map(Number);
  return [documented.includes(usual) ? usual : (documented[0] ?? usual)];
}

/** What a rejected row expects: 400 or 422 when only one is documented, both when both are, else the suite's own answer. */
export function rejectedStatus(
  design: TestDesign | undefined,
  suite: Pick<SuiteDesign, "badValueStatus">
): number[] {
  const documented = [400, 422].filter((s) => design?.spec?.statuses.includes(String(s)));
  return documented.length ? documented : suite.badValueStatus;
}
