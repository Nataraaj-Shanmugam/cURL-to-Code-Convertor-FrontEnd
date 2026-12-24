#!/usr/bin/env node
/**
 * Counts end-to-end journey coverage from docs/testing/e2e-journeys.md, and checks that the list is
 * true: every test it names exists in e2e/, and every journey test in e2e/journeys/ is on the list.
 *
 *   node scripts/journey-coverage.mjs        exits 1 below 90% or when the list and the tests disagree
 */
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const TARGET = 90;
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const specs = (dir) =>
  readdirSync(join(root, dir))
    .filter((f) => f.endsWith(".spec.ts"))
    .map((f) => readFileSync(join(root, dir, f), "utf8"))
    .join("\n");
const older = specs("e2e").replace(/\\(["'])/g, "$1");
const journeys = specs("e2e/journeys");

// | ID | Journey | Test | Before | Now |
const rows = readFileSync(join(root, "docs/testing/e2e-journeys.md"), "utf8")
  .split("\n")
  .filter((line) => /^\| [A-Z]{3}-\d\d \|/.test(line))
  .map((line) => line.split(" | ").map((cell) => cell.replace(/^\| | \|$/g, "").trim()))
  .filter((cells) => cells.length === 5) // not the "Not covered" table
  .map(([id, name, test, before, now]) => ({ id, name, test, before, now }));

const problems = [];
const ids = rows.map((r) => r.id);
for (const id of new Set(ids.filter((id, i) => ids.indexOf(id) !== i))) problems.push(`${id} is listed twice`);
for (const row of rows) {
  const own = new RegExp(`test\\("${row.id} `).test(journeys);
  const marked = new RegExp(`test\\("${row.id} [\\s\\S]*?=> \\{\\n\\s+// Known failure`).exec(journeys);
  const known = !!marked && (marked[0].match(/test\("/g) ?? []).length === 1;
  if (row.now === "no" ? own : !own && !older.includes(row.test))
    problems.push(`${row.id}: the test named in the list does not match e2e/`);
  if (known !== /^known failure/.test(row.now)) problems.push(`${row.id}: "known failure" does not match its test`);
}
for (const [, id] of journeys.matchAll(/test\("([A-Z]{3}-\d\d) /g))
  if (!ids.includes(id)) problems.push(`${id} has a test but is not on the list`);

const count = (pick) => rows.filter(pick).length;
const percent = (n) => `${n} of ${rows.length} (${((100 * n) / rows.length).toFixed(1)}%)`;
const covered = count((r) => r.now !== "no");
const failing = count((r) => /^known failure/.test(r.now));
console.log(`Covered before: ${percent(count((r) => r.before === "yes"))}`);
console.log(`Covered now:    ${percent(covered)}, of which ${failing} fail on a known bug`);
console.log(`Not covered:    ${rows.filter((r) => r.now === "no").map((r) => r.id).join(", ")}`);
if ((100 * covered) / rows.length < TARGET) problems.push(`coverage is below ${TARGET}%`);
if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
