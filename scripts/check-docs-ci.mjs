#!/usr/bin/env node
/**
 * Repo hygiene checks, run by CI (`npm run check:docs`). Each check guards a drift that has already
 * happened once:
 *
 *  - the stale planning files stay deleted;
 *  - .claude/settings.local.json (machine-specific) is not tracked by git;
 *  - ci.yml runs the gates the release depends on (coverage, e2e, bundle budgets);
 *  - docs/RELEASE.md exists.
 *
 *   node scripts/check-docs-ci.mjs [repoRoot]   (defaults to the repository this file lives in)
 */
import { existsSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

const root = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..'));
const failures = [];
const read = (rel) => readFileSync(join(root, rel), 'utf8');

// 1. Stale planning files stay removed.
for (const stale of ['TODO.md', 'TODO_NEWFEATURE.md', 'DESIGN_REVIEW.md', 'Refactoring.txt']) {
  if (existsSync(join(root, stale))) failures.push(`${stale} is stale and should be deleted`);
}

// 2. Machine-specific settings are not tracked (and are ignored).
const gitignore = read('.gitignore');
if (!/^\.claude\/settings\.local\.json$/m.test(gitignore)) failures.push('.gitignore does not ignore .claude/settings.local.json');
try {
  const tracked = execFileSync('git', ['-C', root, 'ls-files', '.claude/settings.local.json'], { encoding: 'utf8' }).trim();
  if (tracked) failures.push('.claude/settings.local.json is tracked by git; run `git rm --cached` on it');
} catch {
  // Not a git checkout (e.g. an exported archive): nothing to check.
}

// 3. CI runs the release gates.
const ci = yaml.load(read('.github/workflows/ci.yml'));
const jobs = ci?.jobs ?? {};
const runs = (job) => (jobs[job]?.steps ?? []).map((s) => String(s.run ?? '')).join('\n');
const allRuns = Object.keys(jobs).map(runs).join('\n');
const required = [
  ['npm run test:coverage', 'coverage gate'],
  ['npm run test:e2e', 'Playwright e2e'],
  ['perf:check -- --bundle-only', 'bundle budgets'],
];
for (const [needle, what] of required) {
  if (!allRuns.includes(needle)) failures.push(`ci.yml does not run the ${what} (${needle})`);
}

// 4. The release runbook exists.
if (!existsSync(join(root, 'docs/RELEASE.md'))) failures.push('docs/RELEASE.md is missing');

if (failures.length) {
  console.error(`check:docs FAILED (${failures.length}):\n  ${failures.join('\n  ')}`);
  process.exit(1);
}
console.log('check:docs passed (CI gates present)');
