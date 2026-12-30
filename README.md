# Curl Craft Assured

Curl Craft Assured turns a cURL command into an editable request and then into ready-to-run API test
code. Paste or import a request, correct it in a visual editor, and generate a small test project for one
of five targets:

| Target | What you get | Run it with |
|--------|--------------|-------------|
| Java · REST Assured | Test class (TestNG or JUnit 5), optional POJOs; tick **Generate pom.xml** (Full POM) for a `pom.xml`, plus `testng.xml` with TestNG. In Generate All, set pom.xml to Full | `mvn test` |
| Java · HttpClient | Test class on the JDK's `java.net.http` client (Java 11+), `pom.xml` (plus `testng.xml` with TestNG) | `mvn test` |
| Playwright · TypeScript | API spec (no browser download), `package.json` | `npx playwright test` |
| Playwright · Java | Test class on Playwright's API request context, `pom.xml` (plus `testng.xml` with TestNG) | `mvn test` |
| Python · pytest | Test module using `requests`, `requirements.txt` | `pytest` |

From one request or a whole suite it can also design the tests: data cases, response checks, flows between
requests and environments, generated as a project that is ready to run in any of the five.

**Live site:** https://curlcraftassured.vercel.app

The app is a React single-page app with no back end. Parsing (`src/lib/curl/`) and code generation
(`src/lib/codegen/`) run in the browser, so a pasted cURL never leaves the page.

## Contents

- [Features](#features)
- [Stack](#stack)
- [Routes](#routes)
- [Limits](#limits)
- [Secrets handling](#secrets-handling)
- [Getting started](#getting-started)
- [Environment variables](#environment-variables)
- [Scripts](#scripts)
- [Testing](#testing)
- [Performance budgets](#performance-budgets)
- [Deployment](#deployment)
- [Project layout](#project-layout)

## Features

**Playground (`/playground`)**
- Paste one cURL command and press Parse (or Ctrl/Cmd + Enter). One filled command opens the editor.
  Commands copied as bash, Windows cmd or PowerShell are all understood.
- Several commands in one box (the browser's "Copy all as cURL") become one request each; you can also add
  more command boxes and parse them together. Several commands open the Batch Editor; a command
  that fails does not discard the others, and each failure is shown against its command number.
- Example commands show under the input while a box is empty (and from the Examples button once every box
  is filled). A pick goes into the box you are working in, and the list stays open.
- Going back from an editor finds the commands still in their boxes. They are kept in memory only, so a
  reload starts empty.
- A missing quote is pointed out by line and option, and a command of another program (`wget`) is turned
  away.
- On a parse error, "Report this cURL" opens the feedback form with the redacted command attached.
  The form shows what will be attached before it is sent.

- **Example suite** opens a finished suite (sign-in, cases, checks, a flow) to look around in.
- One command with `--next` becomes one request per part. A command copied from a browser offers to drop the
  headers only the browser needs.

**Import (Playground > Import)**
- Paste or upload a **Postman Collection v2.1**, an **OpenAPI 3 / Swagger 2** spec, a browser's **HAR**
  recording or a **saved suite**, up to 5 MB. JSON and YAML are both accepted; the format
  is detected from the content. A file can also be dropped on the page.
- Postman test scripts that check an answer become checks, and values one request passes to another become
  links of a flow. What could not be read is kept as a comment in the test, and counted before the import.
- A HAR file gives the API calls without pages, pictures and repeats, with checks from the recorded answers. The
  answers themselves are not kept.
- A Postman environment file can be uploaded with a collection to resolve `{{variables}}`.
- Choose which requests to import. One request is put in the Playground box, ready to parse; several are
  parsed at once and open in the Batch Editor.

**Parsed request editor (`/editor`)**
- The parsed request is shown as accordion sections: request details, headers, query parameters, cookies,
  authentication, body, form data, network, SSL/TLS, path parameters and client context. Sections
  with data open by default; missing sections can be added, and sections or entries can be deleted.
- Click the pencil to edit a value: Enter saves (Ctrl/Cmd + Enter in a box of several lines), Esc puts the
  old value back. The code already uses a value that is typed but not saved. The body is a tree (objects,
  arrays, primitives) with expand and collapse controls. Large bodies are previewed and rendered on demand.
- **Undo / redo**: Ctrl/Cmd + Z and Ctrl/Cmd + Y (or Ctrl/Cmd + Shift + Z), outside text fields.
- **Preview** shows the request as it will be sent.
- **Changes** lists every edit made since the original parse, as added, removed and modified rows.
- **Reset** restores the original parse (asks first).
- **Export** downloads the edited request as JSON. You can choose to redact secrets in the file; otherwise
  the file contains the real secret values.
- On a wide screen, a live preview of the generated test sits beside the editor.
- Ctrl/Cmd + G opens code generation.

**Code generation**
- Pick one of the five targets above. The Java targets choose TestNG or JUnit 5 and a Java version.
- Options: class name, status and response-time assertions, request/response logging, and project
  coordinates for the build file. REST Assured only: a full test class or the test method only, the
  given/when/then style, and Lombok POJO classes for a JSON or XML body.
- "Read secrets from environment variables" is on by default (live code and both Generate dialogs), so
  credentials stay out of the code; a `.env.example` lists the names. Every target reads each secret
  from the environment, or else from a `.env` file in the folder the tests run from (copy `.env.example`
  to `.env` and fill it in). A REST Assured method snippet reads the environment only. Turn the option
  off to inline the secrets. "Copy redacted" masks secrets, and "Copy with secrets" does not; downloads
  keep the values written in the code unless you tick "Redact secrets in downloaded files".
- Copy any file, download it, or download all of them. A Java project (a full pom.xml) downloads as one
  .zip with the tests under `src/test/java` and a `build.gradle` next to `pom.xml`, so `mvn test` and
  `gradle test` both run it as unzipped. A Playwright TypeScript or pytest project is one .zip too. Each
  project has a `.gitignore` for `.env` files, build output and reports.
- When a request gets no answer (connection refused, unknown host, bad certificate, timeout), the generated
  test fails with the reason only, so the headers and their secrets stay out of the output and the reports.
  Playwright's HTML report needs a small reporter for that (`hide-secrets.ts`, loaded by the generated
  `playwright.config.ts`): add reporters there, since `--reporter` on the command line replaces it, and copy the file too when you move a test into another project.
- Client and CA certificates (`--cert`, `--key`, `--cacert`) are not written into the test; a warning says so.
- Redacted values never reach the code: after a reload secrets are read from their variables (see below).

**The suite workspace (`/editor` with one request, `/batch-editor` with more)**
- **Requests:** rename, copy, move, tag, leave out, undo and redo over the whole suite, and add more from pasted
  commands. Ticked requests share one tag or expected status.
- **Where a value comes from:** each value can stay as it is, be a setting (its own value in each environment), a
  secret, new on each run, a date, or made by your own code (for signatures). A part of the address can be a
  variable.
- **Data cases:** values that should work and values that should be rejected, combined as one at a time, every pair,
  or all, with rules for values that belong together. Required fields, access rows (no credentials, wrong
  credentials, another user), rows by hand, a block pasted from a spreadsheet, and rows from a CSV or JSON file,
  which can also stay a file that the tests read.
- **Checks:** paste an answer to get checks on its fields, shape and headers, or write them by hand. Kinds of value
  that change on each call (IDs, dates, tokens) get a check on their form, not their value.
- **Flows:** requests that run in order and pass values on: sign in once, create, read, wait until a value is there,
  clean up. Shared tokens and IDs are found and offered as links.
- **Environments:** names, hosts and settings per environment; secrets show only as the variables they are read
  from.
- **API spec:** an OpenAPI file gives fields their limits, shows which documented answers have a case, and can
  suggest the missing ones.
- **Compare:** put a new version of the commands or the spec next to the suite, and take over the changes with
  cases, checks and flows moved along.
- **Ready list:** what will not run yet, and what is worth a look, each with a link to the place.
- **Save file / Open:** the whole suite as one `.curlcraft.json`, without secrets; personal values are swapped first.
- **Keep in this browser:** off until you turn it on, once per suite. Then every change is saved in this browser too,
  without secrets, and the Playground lists the suite on the next visit. Open, delete or stop keeping it there. The same
  suite in two tabs: the second one that changes is kept as a copy. Without it a reload brings the suite back in the same
  tab, and closing the tab does not.
- **Generate** writes a project with shared setup (clients, settings, checks and test data in a `support` folder), or
  tests that extend your own framework's base class, or everything in one file as before. Extra choices: tags, one
  file per request, log always or on failure, Allure (Java), a GitHub Actions file, client certificates. A failing test
  prints the request as a cURL command, with secrets as variables.
- **Java HttpClient sends with the JDK alone.** The JDK has no JSON reader, so Jackson is added as a test dependency,
  only when a case, a check or a flow needs it.

**Other**
- Follows the system theme until you switch; the header toggle swaps light and dark.
- Documentation page (`/docs`).
- Feedback form (`/feedback`): shows what will be sent, with secrets removed, then opens it as a
  prefilled GitHub issue.
- Unknown routes show a 404 page.

## Stack

React 18, TypeScript (strict), Vite 8, React Router 7, Tailwind CSS 3 with Radix UI, Vitest 5 and
Playwright. ESLint 10 with typescript-eslint.

## Routes

| Path | Page |
|------|------|
| `/` | Landing page |
| `/playground` | cURL input, import and parse |
| `/editor` | Parsed request editor and code generation |
| `/batch-editor` | Batch Editor |
| `/docs` | How to use the app |
| `/feedback` | Feedback form |
| anything else | 404 |

The editor and batch editor receive their data through React Router location state. A reload restores
the last request from this tab's session storage (see below). Opening `/editor` directly with nothing to
restore sends you back to the Playground.

## Limits

- Import files: 5 MB per file (checked in the browser).
- Batch code generation runs in a web worker, so the page stays responsive, and can be stopped.
- The editor keeps up to 50 undo steps.

## Secrets handling

Credentials are masked everywhere they are shown, and are not kept in browser storage.

- **What counts as a secret:** `Authorization`, `Proxy-Authorization`, `Cookie` and `Set-Cookie` header
  values; `-u user:password`; proxy and URL credentials; every cookie value; any header, query, form or
  body key whose name looks secret (token, key, secret, password, session, auth and similar); JWT-shaped
  values anywhere. Name matching is deliberately broad: a harmless value gets masked rather than a
  credential leaking. The rules live in `src/lib/utils/redaction.ts`.
- **On screen:** secret values show as `••••••••` with a per-value eye toggle to reveal them.
- **Code generation** reads a secret whose value is gone (after a reload, or in an opened suite) from its
  environment variable. With that option off, or for a redacted value no variable can stand for, generation is disabled
  until the value is typed again, so generated code never contains a placeholder in place of a real credential.
- **Saved suites** hold the name of each secret, never its value.
- **Storage:** the editor and batch state are saved to `sessionStorage` only (gone when the tab closes),
  with secrets already redacted. The live values stay in memory. Entries expire 8 hours after the last
  activity. Older builds kept the editor state, secrets included, in `localStorage`; that entry is
  removed (or migrated in redacted form) on load.
- **Kept suites** are in `localStorage` under `curlcraft_suite_*`, only for a suite the user chose to keep. Each is the
  text of the suite's file, so it holds the names of the secrets and never a value, a response or a command as pasted.
- **Feedback:** the "Report this cURL" text is redacted before it is put into the route state.
- **Build:** never put a secret in a `VITE_*` variable. Every such value is written into the shipped
  JavaScript.

## Getting started

Requirements: Node.js 20.19 or later (CI uses 22) and npm.

```bash
npm ci           # install exactly what package-lock.json records
npm run dev      # http://localhost:5173
```

There is no back end and nothing to configure. Parsing, code generation and batch generation (in a web
worker) all run in the browser, so the app is a static site:

```bash
npm run build     # mode: production, output in dist/
npm run preprod   # mode: preprod
npm run preview   # serve dist/ locally
```

## Environment variables

None. The app reads no `VITE_*` variable, so a build needs no settings. Variables left over from 3.0
(`VITE_CURL_CRAFT_API_URL` and the `VITE_CURL_CRAFT_API_*_ENDPOINT` paths) have no effect and can be
removed from the hosting settings.

## Scripts

| Command | What it does |
|---------|--------------|
| `npm run dev` | Vite dev server on port 5173 |
| `npm run build` | Type-check, then production build (`--mode production`) |
| `npm run preprod` | Type-check, then build with `--mode preprod` |
| `npm run preview` | Serve the built `dist/` |
| `npm run type-check` | TypeScript, no emit |
| `npm run lint` | ESLint with zero warnings allowed |
| `npm run lint:fix` | ESLint with auto-fix |
| `npm run format` | Prettier on `src/**/*.{ts,tsx,css}` |
| `npm test` | Vitest, once |
| `npm run test:watch` | Vitest in watch mode |
| `npm run test:coverage` | Vitest with v8 coverage; fails below 90% statements, branches, functions or lines |
| `npm run test:e2e` | Playwright end-to-end (starts the dev server itself) |
| `npm run test:e2e:ui` / `:headed` / `:report` | Playwright UI mode, headed browser, last HTML report |
| `npm run perf:build` | Build the perf bundle into `dist-perf/` |
| `npm run perf:bundle` | Bundle-size budgets only |
| `npm run perf:web` | Web vitals and stress measurements in Chromium |
| `npm run perf:profile` | CPU profile of the stress scenarios |
| `npm run perf:check` | Build, measure and compare against `perf/budgets.json`; exits 1 on a breach |
| `npm run check:docs` | Repo checks: stale files stay deleted, and CI runs the release gates (`scripts/check-docs-ci.mjs`) |

## Testing

**Unit and component tests (Vitest, `src/__tests__/`).** React Testing Library for components. The app
makes no network calls, so there is no HTTP mocking. Run `npm test`, or `npm run test:coverage` for the coverage gate.

**End-to-end (Playwright, `e2e/`).** Runs in Chromium on desktop against the dev server. Install the
browser once with `npx playwright install chromium`, then run `npm run test:e2e`.
[`docs/testing/e2e-journeys.md`](docs/testing/e2e-journeys.md) lists every user journey and the test that
covers it; `node scripts/journey-coverage.mjs` counts them.

**Generated code (CI).** The `generated-code` job generates what Generate All's Download All saves for
every target (`scripts/targets/`) and runs it with Maven, Gradle, npm and pytest against a mock server,
then again with the secrets only in a `.env` file. It also runs every target against hosts that give no
answer and searches the output and the report files for the secrets (`scripts/targets/leaks.ts`).
The `suite-projects` job does the same for suites (`scripts/targets/suites/`): it generates whole projects with cases,
checks, flows, certificates and an own framework in all five targets, runs them against a small API, compares every
request received with what the rows say, and runs its own leak check.

## Performance budgets

`perf/budgets.json` holds bundle-size and interaction budgets. `perf/baseline.json` holds the measurements
they were derived from, and `docs/testing/performance-report.md` explains the method and the history.

- `npm run perf:check -- --bundle-only` checks sizes only. It is deterministic and runs in CI.
- `npm run perf:check` also measures timings in Chromium. Timings on a shared machine vary a lot; run it on
  an idle machine, and re-run before believing a failure.
- After an intentional change, `npm run perf:check -- --rebaseline` rewrites both files. Re-apply any
  hand-set budget afterwards.

## Deployment

The app is deployed to Vercel as a static site. Vercel's production branch is `master`, but its automatic
builds (and those of feature branches) are skipped in the Vercel project settings, so a merge never
changes the live site. A push to
`preprod` builds a preview, and a release goes live when that verified deployment is promoted to Production.
The order of a release, and how to roll back, are in [`docs/RELEASE.md`](docs/RELEASE.md). No environment
variables are needed.

## Project layout

```
src/
  App.tsx, main.tsx          Router setup and entry point
  pages/                     Home, Playground, EditorPage, BatchEditorPage, Docs, Feedback, NotFound
  components/
    features/curl/           Playground, parsed editor (editor/), code generation (codegen/), dialogs
    features/workspace/      The suite: request list, data cases, checks, flows, environments, spec, compare, files
    features/import/         Import dialog (Postman, OpenAPI, HAR, saved suite)
    features/home/           Home page pictures: hero, highlights, Powerful Features window, How It Works ring
    features/feedback/       Feedback form and dialog
    layout/                  App layout, navigation bar, footer, route effects
    ui/                      shadcn/ui primitives and the error boundary
  lib/
    curl/                    cURL tokenizer and parser (browser port of the 3.0 back end's)
    codegen/                 Request model, the five targets (targets/), POJO and POM generators, batch runner
      suite/                 Suite projects: plan, one writer per language, support files (support/)
    design/                  Engines behind the workspace: places, cases, checks, flows, spec, compare, suite file
    seo/                     Per-route title, description, canonical URL and robots
    feedback/                Builds the prefilled GitHub issue for feedback
    hooks/                   Editor, batch editor and section hooks
    parsers/                 cURL text, Postman and its tests, OpenAPI, HAR, import detection
    utils/                   Redaction, storage, code generation, diff, shortcuts, notifications
  constants/                 Example commands, method colours, feedback categories, links
  types/                     Shared TypeScript types
  workers/                   Batch generation web worker
  __tests__/                 Vitest suites and fixtures
e2e/                         Playwright suites
perf/                        Budgets, baseline and measurement scripts
scripts/                     Production CSP meta, router alias, repo checks, target run harness (targets/)
docs/                        Test matrices, performance report, release runbook
```

## License

No license file has been added yet.
