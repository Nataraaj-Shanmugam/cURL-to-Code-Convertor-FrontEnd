# Curl Craft Assured

Curl Craft Assured turns a cURL command into an editable request and then into ready-to-run API test
code. Paste or import a request, correct it in a visual editor, and generate a small test project for one
of five targets:

| Target | What you get | Run it with |
|--------|--------------|-------------|
| Java · REST Assured | Test class (TestNG or JUnit 5), optional POJOs, `pom.xml`, `testng.xml` | `mvn test` |
| Java · HttpClient | Test class on the JDK's `java.net.http` client (Java 11+), `pom.xml` | `mvn test` |
| Playwright · TypeScript | API spec (no browser download), `package.json` | `npx playwright test` |
| Playwright · Java | Test class on Playwright's API request context, `pom.xml` | `mvn test` |
| Python · pytest | Test module using `requests`, `requirements.txt` | `pytest` |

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
- Add more command boxes and parse them together. Several commands open the Batch Editor; a command
  that fails does not discard the others, and each failure is shown against its command number.
- An Examples menu with commands to start from.
- On a parse error, "Report this cURL" opens the feedback form with the redacted command attached.
  The form shows what will be attached before it is sent.

**Import (Playground > Import)**
- Paste or upload (up to 5 MB) a **Postman Collection v2.1**, an **OpenAPI 3 / Swagger** spec, or a
  cURL command. JSON and YAML are both accepted; the format is detected from the content.
- A Postman environment file can be uploaded with a collection to resolve `{{variables}}`.
- Choose which requests to import. One request opens the editor; several open the Batch Editor.

**Parsed request editor (`/editor`)**
- The parsed request is shown as accordion sections: request details, headers, query parameters, cookies,
  authentication, body, form data, network, SSL/TLS, flags, path parameters and client context. Sections
  with data open by default; missing sections can be added, and sections or entries can be deleted.
- Click a value to edit it inline. The body is a tree (objects, arrays, primitives) with expand and
  collapse controls. Large bodies are previewed and rendered on demand.
- **Undo / redo**: Ctrl/Cmd + Z and Ctrl/Cmd + Y (or Ctrl/Cmd + Shift + Z), outside text fields.
- **Preview request** shows the request as it will be sent.
- **Review Changes** lists every edit made since the original parse, as added, removed and modified rows.
- **Reset** restores the original parse (asks first).
- **Export JSON** downloads the edited request. You can choose to redact secrets in the file; otherwise
  the file contains the real secret values.
- On a wide screen, a live preview of the generated test sits beside the editor.
- Ctrl/Cmd + G opens code generation.

**Code generation**
- Pick one of the five targets above. The Java targets choose TestNG or JUnit 5 and a Java version.
- Options: class name, status and response-time assertions, request/response logging, project
  coordinates for the build file, and (REST Assured) POJO generation for JSON bodies.
- "Read secrets from environment variables" is on by default (live code and both Generate dialogs), so
  credentials stay out of the code; a `.env.example` lists the names to set. Turn it off to inline them. "Copy redacted" masks secrets, and "Copy with secrets" does not; downloads keep the
  real values unless you tick "Redact secrets in downloaded files".
- Copy any file, download it, or download all of them.
- Generation is blocked while the request still contains redacted values (see below).

**Batch Editor (`/batch-editor`)**
- Edits several parsed requests at once: the list of requests, a per-request editor, an "edited" marker,
  and removal of requests.
- "Generate All" generates code for the batch: one test class, one method per request. Each method sets its
  own base URL, so requests to different hosts can share the class. Works for every target.

**Other**
- Light, dark and system theme.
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
- **Code generation** is disabled until every redacted value is re-entered, so generated code never
  contains a placeholder in place of a real credential.
- **Storage:** the editor and batch state are saved to `sessionStorage` only (gone when the tab closes),
  with secrets already redacted. The live values stay in memory. Entries expire 8 hours after the last
  activity. Older builds kept the editor state, secrets included, in `localStorage`; that entry is
  removed (or migrated in redacted form) on load.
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

## Testing

**Unit and component tests (Vitest, `src/__tests__/`).** React Testing Library for components. The app
makes no network calls, so there is no HTTP mocking. Run `npm test`, or `npm run test:coverage` for the coverage gate.

**End-to-end (Playwright, `e2e/`).** Runs in Chromium on desktop against the dev server. Install the
browser once with `npx playwright install chromium`, then run `npm run test:e2e`.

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
builds (and those of feature branches) are skipped, so a merge never changes the live site. A push to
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
    features/import/         Import dialog (cURL, Postman, OpenAPI)
    features/feedback/       Feedback form and dialog
    layout/                  App layout, navigation bar, footer, route effects
    ui/                      shadcn/ui primitives and the error boundary
  lib/
    curl/                    cURL tokenizer and parser (browser port of the 3.0 back end's)
    codegen/                 Request model, the five targets (targets/), POJO and POM generators, batch runner
    seo/                     Per-route title, description, canonical URL and robots
    feedback/                Builds the prefilled GitHub issue for feedback
    hooks/                   Editor, batch editor and section hooks
    parsers/                 cURL text, Postman, OpenAPI, import detection
    utils/                   Redaction, storage, code generation, diff, shortcuts, notifications
  constants/                 Example commands, method colours, feedback categories, links
  types/                     Shared TypeScript types
  workers/                   Batch generation web worker
  __tests__/                 Vitest suites and fixtures
e2e/                         Playwright suites
perf/                        Budgets, baseline and measurement scripts
scripts/                     Production CSP meta and repo checks
docs/                        Test matrices, performance report, release runbook
```

## License

No license file has been added yet.
