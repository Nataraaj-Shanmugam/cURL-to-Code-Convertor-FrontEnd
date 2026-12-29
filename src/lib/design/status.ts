import type { SuiteDesign, TestDesign } from "@/types/design";

/** What a rejected row expects: 400 or 422 when only one is documented, both when both are, else the suite's own answer. */
export function rejectedStatus(
  design: TestDesign | undefined,
  suite: Pick<SuiteDesign, "badValueStatus">
): number[] {
  const documented = [400, 422].filter((s) => design?.spec?.statuses.includes(String(s)));
  return documented.length ? documented : suite.badValueStatus;
}
