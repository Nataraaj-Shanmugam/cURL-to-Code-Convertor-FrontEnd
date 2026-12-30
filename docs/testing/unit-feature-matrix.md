# Unit feature matrix

Each unit-level feature or rule and the test file(s) that assert it. Paths are under `src/__tests__/`.
Run everything with `npm run test:coverage` (thresholds: 90% statements, branches, functions, lines).

## cURL parser (`lib/curl`)
| Feature / rule | Tests |
|---|---|
| Tokenizing, flags, URL/base/endpoint split, query, cookies, bodies, -k, PowerShell and cmd pastes, golden outputs | `parsers/curlParserGolden.test.ts`, `parsers/curlParserFixes.test.ts` |
| Batch parsing (order, per-command failures) | `utils/parseCurlBatch.test.ts` |

## Code generation (`lib/codegen`)
| Feature / rule | Tests |
|---|---|
| Request model, secrets as env vars, helpers | `codegen/modelAndHelpers.test.ts` |
| REST Assured emitter (full class, method only, POJO, assertions, logging, -k, POM, testng.xml), golden outputs | `codegen/restAssured.test.ts`, `codegen/generatorGolden.test.ts` |
| Batch generation (one file or one per request with .zip, unique names, failures, POM, env example) and the web worker protocol | `codegen/batch.test.ts`, `codegen/batchLayout.test.ts`, `components/BatchCodeGenerationCancel.test.tsx` |
| Other four targets (HttpClient, Playwright TS/Java, pytest): files, env vars, frameworks | `codegen/targets.test.ts`, `codegen/targetIntegration.test.ts` |

## Feedback (`lib/feedback`)
| Feature / rule | Tests |
|---|---|
| GitHub issue title, body and link; length limit and truncation; redacted input | `feedback/issue.test.ts`, `pages/Feedback.test.tsx`, `components/FeedbackDialog.test.tsx` |

## Parsers for imports (`lib/parsers`)
| Feature / rule | Tests |
|---|---|
| Format detection (Postman by id, schema URL, info+item; OpenAPI/Swagger; unknown) | `parsers/importers.test.ts`, `parsers/postmanParserEdges.test.ts` |
| Invalid JSON / YAML errors, empty and scalar input | `parsers/postmanParserEdges.test.ts` |
| Postman environment parsing (values, variable, disabled, invalid) | `parsers/importers.test.ts`, `parsers/postmanParserEdges.test.ts` |
| Postman variables: scope precedence, nesting, runaway self-reference, unresolved list | `parsers/importers.test.ts`, `parsers/postmanParserEdges.test.ts` |
| Postman auth (bearer, basic, digest, apikey, oauth2, inherit, unsupported warning) | `parsers/postmanParserEdges.test.ts` |
| Postman URLs (structured, raw, :path vars, encoding, unicode, placeholders kept) | `parsers/postmanParserEdges.test.ts` |
| Postman bodies (raw, urlencoded, formdata, file, graphql) and header formats | `parsers/postmanParserEdges.test.ts` |
| OpenAPI 3 / Swagger 2: naming, servers and variables, base URL fallbacks | `parsers/openApiParserEdges.test.ts`, `parsers/importers.test.ts` |
| OpenAPI parameters (merge/override, $ref, examples, array styles, path/header/cookie) | `parsers/openApiParserEdges.test.ts` |
| OpenAPI schema examples (allOf, oneOf, enum, formats, readOnly, cycles, depth limit) | `parsers/openApiParserEdges.test.ts` |
| OpenAPI security schemes to credentials; no duplicates of declared params | `parsers/openApiParserEdges.test.ts` |
| OpenAPI bodies (json, multipart, urlencoded, other media) and Swagger 2 body/formData | `parsers/openApiParserEdges.test.ts` |

## Utilities (`lib/utils`)
| Feature / rule | Tests |
|---|---|
| Suites kept in the browser: only after a yes, no secrets, two tabs, full storage, deleting | `workspace/kept.test.tsx`, `workspace/keptSafe.test.tsx` |
| Playground draft kept in memory for Back | `components/PlaygroundPolish321.test.tsx` |
| Java syntax colours | `utils/prismJava.test.ts` |
| Java field names (camel case, unique, Jackson-safe) | `codegen/fieldNames.test.ts` |
| Several commands in one text, what a command may start with, missing-quote messages | `parsers/curlCommands.test.ts` |
| One language for every code panel; status and project name defaults | `components/SharedChoices321.test.tsx` |
| Editing by keyboard, values not saved yet, notes, adding a body | `components/EditorPolish321.test.tsx` |
| Secret redaction: names, headers, cookies, URLs, bodies, curl strings, free text, parsed sections, JWTs, idempotence | `utils/redaction.test.ts`, `utils/redactionMatrix.test.ts`, `utils/redactionEdges.test.ts` |
| Field discovery, masking, reveal, counting redactions | `utils/redactionEdges.test.ts` |
| Editor persistence: redacted session copy, TTL, versioning, legacy migration, blocked storage | `utils/editorStorage.test.ts`, `utils/editorStorageEdges.test.ts` |
| History-state redaction and restore source (live / redacted / expired / none) | `utils/editorStorageEdges.test.ts` |
| In-memory live request store and expiry boundary | `utils/liveRequestStore.test.ts` |
| Batch route-state redaction and restore | `utils/batchDiffShortcutsNotify.test.ts` |
| Field paths: encode/decode, prototype-pollution guard, get/set/delete, revert shape, deletion order, bracket paths | `utils/fieldPath.test.ts`, `utils/urlAndPathEdges.test.ts` |
| URL building (path params, query, mask tokens, encoding) | `utils/urlBuilder.test.ts`, `utils/urlAndPathEdges.test.ts` |
| URL/part sync, normalisation, splitting | `utils/requestUrl.test.ts`, `utils/urlAndPathEdges.test.ts` |
| cURL reconstruction (methods, -k, -L, proxy, credentials, headers, cookies, body, form) | `utils/curlReconstructor.test.ts`, `utils/curlReconstructorEdges.test.ts` |
| Diff engine (added/removed/modified, key escaping, JSON-string data) | `hooks/useParsedCurlEditorPaths.test.ts`, `utils/batchDiffShortcutsNotify.test.ts` |
| Code generation form, config, result files, validation, chunk-load recovery | `utils/codeGeneration.test.ts`, `utils/codegenValidation.test.ts`, `utils/chunkLoadRecovery.test.ts` |
| Production CSP meta tag | `scripts/cspMeta.test.ts` |
| Data format detection (JSON/XML/both, URL guess, labels) | `utils/dataFormatDetector.test.ts`, `utils/formatAndBatchEdges.test.ts` |
| Keyboard shortcut guards; toast and clipboard helpers | `utils/batchDiffShortcutsNotify.test.ts` |
| Deep equality, insecure flag | `utils/deepEqual.test.ts`, `utils/insecureFlag.test.ts` |

## Hooks and components
| Feature / rule | Tests |
|---|---|
| Section manager (open sections, add entry, duplicates, forbidden keys, new section) | `hooks/useSectionManager.test.ts` |
| Body edits stay on the page, with no network call | `hooks/useParsedCurlEditorBodyEdits.test.ts`, `components/ParsedCurlEditor.test.tsx` |
| Editor state, batch editor, parsed-curl editor hooks | `hooks/useEditorState.test.ts`, `hooks/useBatchEditor.test.ts`, `hooks/useParsedCurlEditor*.test.ts` |
| Parsing and generating send nothing over the network | `components/CurlPlayground.test.tsx`, `components/CodeGenerationDialog.test.tsx` |
| Import dialog (select, deselect, env file, size limit, close/reset, single vs multiple) | `components/ImportDialog.test.tsx`, `components/ImportDialogFlows.test.tsx` |
| 3.2.1 fixes: secrets kept out of failure output, project .zip and `.gitignore`, `--form-string`, certificate warnings, Postman check count | `codegen/release321.test.ts` |
| Copy cURL keeps every option (files, proxy, time limits): the parser corpus goes out and back in | `utils/curlReconstructorRoundTrip.test.ts` |
| JSON editor for whole body objects and lists | `components/BodyJsonEditor.test.tsx` |
| Theme provider, nav theme toggle, error boundary reload, dropdown shortcut | `components/SmallUnits.test.tsx`, `components/ErrorBoundary.test.tsx` |
| Editor, playground, code-generation dialogs, feedback, pages | the remaining files under `components/` and `pages/` |
| Home page sections (hero and highlight pictures, Powerful Features window, How It Works ring) | `components/HomePictures.test.tsx`, `components/FeaturesSpotlight.test.tsx`, `pages/Home.test.tsx` |
| Per-route SEO metadata and sitemap | `seo/routeMeta.test.ts` |

## Coverage exclusions (vite.config.ts)
`src/main.tsx` (bootstrap only, covered by e2e), `src/types/**` and `*.d.ts` (types only), `src/__tests__/**` (test code).
