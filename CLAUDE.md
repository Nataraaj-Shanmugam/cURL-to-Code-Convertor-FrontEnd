# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Curl Craft Assured (repo: cURL-to-Code Convertor) — a React frontend that parses cURL commands (and Postman / OpenAPI imports) into an editable request and generates API test code for five targets: Java REST Assured, Java HttpClient, Playwright TypeScript, Playwright Java and Python pytest. There is no back end: parsing (`src/lib/curl/`) and code generation (`src/lib/codegen/`) run in the browser, and batch generation runs in a web worker (`src/workers/batchWorker.ts`). The live site is https://curlcraftassured.vercel.app. See `README.md` for features, env vars and scripts.

## Commands

```bash
npm run dev            # Start dev server (Vite, port 5173)
npm run build          # Type-check + production build (tsc && vite build); needs no env vars
npm run preprod        # Same, with --mode preprod
npm run type-check     # TypeScript type checking only
npm run lint           # ESLint (zero warnings enforced)
npm run lint:fix       # ESLint with auto-fix
npm run format         # Prettier on src/**/*.{ts,tsx,css}
npm run preview        # Preview production build
npm test               # Vitest, once
npm run test:coverage  # Vitest + v8 coverage; 90% gate on statements/branches/functions/lines
npm run test:e2e       # Playwright (starts the dev server itself)
npm run perf:check     # Build + measure + compare with perf/budgets.json (--bundle-only for size only)
```

**Test framework:** Vitest + `@testing-library/react`. The app makes no network calls, so there is no HTTP mocking. Unit tests live in `src/__tests__/` (`codegen/`, `components/`, `config/`, `design/`, `feedback/`, `hooks/`, `pages/`, `parsers/`, `scripts/`, `seo/`, `utils/`, `fixtures/`). Vitest only includes `src/**`. Playwright e2e is in `e2e/`.

## Architecture

**Tech stack:** React 18 + TypeScript (strict) + Vite 8 + Tailwind CSS 3 + shadcn/ui (Radix primitives). Framer Motion is not a dependency; the test setup still mocks `IntersectionObserver`. Tests run on Vitest 5; lint is ESLint 10 (flat config).

**Routing** (React Router 7, imported from `react-router-dom`; production builds alias it to its production bundle via `scripts/routerProduction.ts`; `src/main.tsx` mounts a data router via `createBrowserRouter` + `RouterProvider` with one catch-all route rendering `<App/>`, which owns the `<Routes>` in `src/App.tsx`; the data router is required by `useBlocker`, used for the editor's unsaved-edits guard. Tests render through a memory data router, see `src/__tests__/test-utils.tsx`):
- `/` → `Home` — Landing page
- `/playground` → `Playground` — cURL input, import dialog, batch parse via `CurlPlayground`
- `/editor` → `EditorPage` — Parsed cURL editor with code generation (`ParsedCurlEditor`)
- `/batch-editor` → `BatchEditorPage` — Edits several parsed requests and generates batch code
- `/docs` → `Docs` — How to use the app
- `/feedback` → `Feedback` — Feedback form
- `*` → `NotFound`

Each route's title, description, canonical URL and robots tag come from `src/lib/seo/routeMeta.ts` (applied by `RouteEffects`); `public/sitemap.xml` lists its indexable routes.

**Data flow between routes:** React Router location state. `CurlPlayground` navigates with `navigate('/editor', { state: { parsed, originalCurl } })` for one command and `navigate('/batch-editor', { state: { items, failures } })` for several (parsing happens before navigating). On reload, the editor and batch state come back from `sessionStorage` (`src/lib/utils/editorStorage.ts`, `batchStorage.ts`), which holds only redacted copies; live values sit in memory in `src/lib/utils/liveRequestStore.ts`, with an 8 h TTL.

**Secrets:** `src/lib/utils/redaction.ts` is the single source of the secret rules. Secret values render masked (`MASK`) with a per-value reveal (`components/features/curl/editor/SecretValue.tsx`). Code generation is disabled while redacted values remain. Feedback becomes a prefilled GitHub issue (`src/lib/feedback/issue.ts`) built from redacted text, shown to the user before it leaves the page; "Report this cURL" carries redacted text only. Never store raw secrets in `localStorage`; the legacy key is migrated/removed by `migrateLegacyEditorState` in `main.tsx`.

**The suite:** `useWorkspace` (in `src/lib/hooks/`) holds the requests and the suite's design with one undo history for both pages; `/editor` and `/batch-editor` render the same `Workspace` (`components/features/workspace/`), and `/editor` is the one-request form. A suite is saved only to a file (`.curlcraft.json`, no secrets) and to this tab's `sessionStorage` for a reload; do not add longer storage without the owner's decision.

**State management:** No global store. `useState` for UI state and custom hooks in `src/lib/hooks/` for business logic: `useParsedCurlEditor`, `useEditorState` (undo/redo history), `useBatchEditor`, `useSectionManager`, `useUnsavedChangesGuard`. Code generation has no hook: `CodeGenerationDialog` generates through `src/lib/utils/codeGeneration.ts` (REST Assured via `generateResponse`, the other targets via their lazily loaded module, `src/lib/codegen/targets/load.ts`), `LiveCodePreview` shows the code beside the editor on wide screens (`src/lib/codegen/preview.ts`), and `BatchCodeGenerationDialog` calls `runBatch` (`src/lib/codegen/runBatch.ts`), which uses the worker and falls back to the page.

**Parsing and generation** (all in the browser):
- `src/lib/curl/` — tokenizer and parser, a port of the 3.0 back end's. `src/lib/utils/parseCurlBatch.ts` wraps it for one or many commands and never throws.
- `src/lib/codegen/` — request model (`model.ts`), REST Assured emitter (`emitters/restAssured.ts`), POJO and POM generators, batch generation (`batch.ts`, `runBatch.ts`). `generateResponse()` returns the 3.0 back end's response shape.
- `src/lib/codegen/suite/` — whole projects for a suite: `plan.ts` turns requests and their design into one plan, `java.ts`, `typescript.ts` and `python.ts` write it, and `support/` holds the files every project shares (real `.java`/`.ts`/`.py` files imported with `?raw`). The body is the original text with holes at the values, so every digit survives. Java HttpClient has no JSON library: `plan.ts` lists what that target leaves out.
- `src/lib/design/` — engines behind the suite workspace, all pure functions: `places` (every value of a request), `sources`, `cases`/`editCases`/`tables`, `answer`, `flows`, `spec`, `compare`, `ready`, `suiteFile`. A request's design is `parsed.test_design` and the suite's is `SuiteDesign` (`src/types/design.ts`).
- `src/lib/codegen/targets/` — the other four targets (`javaHttpClient`, `playwrightTs`, `playwrightJava`, `pytest`), their shared helpers (`common.ts`) and the target list (`info.ts`). CI builds what Download All saves for every target (REST Assured included) with Maven, Gradle, npm and pytest, and runs it against a mock server (`scripts/targets/`), also with the secrets only in a `.env` file. Suite projects are run and leak-checked the same way (`scripts/targets/suites/`, CI job `suite-projects`). Java projects download as one .zip in Maven layout with a `build.gradle` (`src/lib/utils/gradle.ts`).
- Build-time CSP: `scripts/cspMeta.ts` adds `connect-src 'self'; script-src 'self'` as a meta tag to production builds.

**Deployment:** merging into `master` does not deploy. `preprod` builds a Vercel preview, and the live site changes only when that deployment is promoted to Production (see `docs/RELEASE.md`). `master` gets one squashed commit per release.

**Key directories:**
- `src/components/features/curl/` — Playground (`CurlPlayground`), parsed editor (`ParsedCurlEditor`, `editor/`), code generation (`CodeGenerationDialog`, `BatchCodeGenerationDialog`, `codegen/`), request preview, diff ("Review Changes"), JSON export
- `src/components/features/workspace/` — the suite workspace: request list, `CasesTab`, `ChecksTab`, `FlowsDialog`, `EnvironmentsDialog`, `SpecDialog`, `CompareDialog`, `ReadyDialog`, `SaveSuiteDialog`, `SuiteGenerateDialog`
- `src/components/features/import/` — `ImportDialog` (Postman v2.1 with its tests, OpenAPI 3 / Swagger 2, HAR, saved suites; parsers in `src/lib/parsers/`)
- `src/components/features/home/` — Home page: `HeroStack3D`, `Showcase3D`, `FeaturesSpotlight` with `featureItems.ts` and `FeatureScenes.tsx` (Powerful Features), `HowItWorksRing` with the steps in `HowItWorks.tsx`, and `useStepRotation` (shared auto-turn)
- `src/components/features/feedback/` — `FeedbackForm` and `FeedbackDialog`
- `src/components/layout/` — `AppLayout`, `NavBar`, `Footer`, `RouteEffects`, `PageHeading`
- `src/components/ui/` — shadcn/ui primitives + `error-boundary.tsx`
- `src/lib/hooks/` — Business logic hooks (see State management)
- `src/lib/utils/` — redaction, storage, code generation, diffing, shortcuts, notifications
- `src/constants/` — `curl.ts` (examples, method colours), `feedback.ts` (categories and limits), `links.ts`
- `src/types/` — Central type definitions (`curl.ts`: `ParsedCurl`, `CodeGenerationResponse`, `CodeGenerationConfig`; `batch.ts`, `import.ts`, `diff.ts`)

## Conventions

- Path alias: `@` maps to `src/` (configured in vite.config.ts and tsconfig)
- Styling: Tailwind utility classes with CSS variables for theming (light/dark via `next-themes`)
- Components: shadcn/ui pattern — primitives in `src/components/ui/`, composed in feature directories
- shadcn/ui config in `components.json` (base color: neutral, CSS variables enabled)
- Repo hygiene: `scripts/check-docs-ci.mjs` (run by CI) checks that the removed stale docs stay removed, and that CI runs the gates listed in `docs/RELEASE.md`
