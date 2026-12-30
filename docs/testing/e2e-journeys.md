# End-to-end journeys

What a user can do in Curl Craft Assured, and the Playwright test that does it. The list was made
from the screens, dialogs and options in the code.

**A journey counts as covered only when a test drives it through the page and checks the outcome.** A test
that only checks that something is on screen does not count. This is coverage of what users do, not of lines
of code (that is the Vitest gate).

`node scripts/journey-coverage.mjs` counts the tables below and fails when a test they name does not exist.

- **Before:** covered by the tests that shipped with 3.2.0.
- **Now:** covered with `e2e/journeys/`, whose tests start with the journey's ID.
- **Known failure:** the test runs and fails because of a bug in the app. It is marked `test.fail()`, so the
  suite stays green until the bug is fixed; then the marker has to go. There is none now.

## Found in 3.2.0, fixed in 3.2.1

| Bug | What happened | Journey |
|-----|---------------|---------|
| BUG-1 | In the body tree, the pencil on an object or array turned into a save icon and opened no editor. | EDT-21 |
| BUG-2 | Preview's "Reconstructed cURL" and "Copy cURL" left out files (`-F file=@...`), with no warning. | EDT-31 |
| BUG-3 | They also left out the proxy, user agent, referer and time limits, with no warning. | EDT-32 |
| BUG-4 | A field given with `--form-string` was dropped. | CMD-13 |
| BUG-5 | `--cert`, `--key` and `--cacert` were read and then left out of the code, with no warning. They still are left out, and a warning says so. | CMD-14 |

The generated Playwright TypeScript, Playwright Java and pytest tests also printed real secrets when the API could
not be reached. No page test can see that: the `generated-code` job in CI runs the generated projects against dead
hosts and searches the output and the reports (`scripts/targets/leaks.ts`).

Smaller things seen on the way, with no failing test:

- With `-u user:password` and secrets read from the environment, only the password moves out of the code. The
  user name stays in it and counts as a secret, so "Copy redacted" gives a test with `[REDACTED]` as its user.
- README says every cookie value is masked. The app masks the ones that look like a session, token or ID;
  `theme=dark` is shown.

## Not covered

| Journey | Why |
|---------|-----|
| NAV-09 | The one-time reload after a release works only in a production build; these tests run the dev server. It has unit tests. |
| GEN-30, BAT-28 | No request is known that makes generation fail, so the message cannot be reached through the page. It has component tests. |

Accessibility (axe), layout at each width, motion and performance have their own tests (`design.spec.ts`,
`accessibility.spec.ts`, `home.spec.ts`, `perf/`) and are not counted as journeys. Running the generated
projects against a mock server is the `generated-code` job in CI.

## Journeys

### Home and getting around

| ID | Journey | Test | Before | Now |
|----|---------|------|--------|-----|
| HOM-01 | Start from Home with Get Started | "Get Started" navigates to /playground | yes | yes |
| HOM-02 | Start from Home with Open Playground | "Open Playground" CTA navigates to /playground | yes | yes |
| HOM-03 | Read the features, one tab at a time | Powerful Features: a tab per feature, each showing its line | yes | yes |
| HOM-04 | Turn the How It Works ring by hand | How It Works ring turns by hand, and not by itself with reduced motion | yes | yes |
| HOM-05 | Watch the ring turn by itself, and stop it | HOM-05 in `e2e/journeys/` | no | yes |
| NAV-01 | Go to each page from the menu | each route sets its own document title, /batch-editor and unknown paths included | yes | yes |
| NAV-02 | Open an address that does not exist and get back | an unknown path shows a 404 page that links back to the Playground | yes | yes |
| NAV-03 | Find the developer and GitHub links on every page | the footer is only the copyright line; the nav bar links to the developer and GitHub on every page | yes | yes |
| NAV-04 | Use the menu on a phone | NAV-04 in `e2e/journeys/` | no | yes |
| NAV-05 | Follow the system theme, switch it, keep the switch | NAV-05 in `e2e/journeys/` | no | yes |
| NAV-06 | Skip the menu by keyboard | NAV-06 in `e2e/journeys/` | no | yes |
| NAV-07 | Recover from a page that fails to load | NAV-07 in `e2e/journeys/` | no | yes |
| NAV-08 | Arrive at the top of a new page | navigating to a page starts it at the top, not at the old scroll offset | yes | yes |
| NAV-09 | Get the new version by itself after a release | none | no | no |
| NAV-10 | Be told when the browser refuses a copy | NAV-10 in `e2e/journeys/` | no | yes |
| DOC-01 | Open the docs from Home | Home opens the docs page; the original cURL can be copied; sections show counts | yes | yes |
| DOC-02 | Jump to a section of the docs and on to the Playground | DOC-02 in `e2e/journeys/` | no | yes |

### Playground

| ID | Journey | Test | Before | Now |
|----|---------|------|--------|-----|
| PLY-01 | Paste a command and parse it | Parse cURL navigates to /editor | yes | yes |
| PLY-02 | Parse with Ctrl+Enter | Journey 5: Keyboard shortcut parse | yes | yes |
| PLY-03 | See why a command does not parse, fix it, go on | Journey 4: Error recovery — invalid cURL → fix → parse successfully | yes | yes |
| PLY-04 | Reset the box and its error | Reset clears textarea and error | yes | yes |
| PLY-05 | Start from an example, and copy it | the XML, nested JSON, form-data and query-param examples fill the input; Copy confirms with a toast | yes | yes |
| PLY-06 | Pick examples with several boxes open | from the second box on, a pick updates that box instead of adding one | yes | yes |
| PLY-07 | Remove a box | removing a multi-entry goes back to single mode | yes | yes |
| PLY-08 | Leave boxes blank: only the filled ones are parsed | one filled command plus a blank one opens the single editor | yes | yes |
| PLY-10 | Add an example next to typed commands | PLY-10 in `e2e/journeys/` | no | yes |
| PLY-11 | Paste several commands into one box | PLY-11 in `e2e/journeys/` | no | yes |
| PLY-12 | Go back from the editor and find the command | PLY-12 in `e2e/journeys/` | no | yes |
| PLY-13 | Paste a wget command, or one with a quote missing | PLY-13 in `e2e/journeys/` | no | yes |

### Commands the app understands

| ID | Journey | Test | Before | Now |
|----|---------|------|--------|-----|
| CMD-01 | bash, over several lines | CMD-01 in `e2e/journeys/` | no | yes |
| CMD-02 | Windows cmd | CMD-02 in `e2e/journeys/` | no | yes |
| CMD-03 | PowerShell | CMD-03 in `e2e/journeys/` | no | yes |
| CMD-04 | User name and password (-u) | CMD-04 in `e2e/journeys/` | no | yes |
| CMD-05 | Proxy, redirects, certificates, agent, timeouts | CMD-05 in `e2e/journeys/` | no | yes |
| CMD-06 | Form fields and files (-F) | CMD-06 in `e2e/journeys/` | no | yes |
| CMD-07 | -G with -d | CMD-07 in `e2e/journeys/` | no | yes |
| CMD-08 | Path parameters | CMD-08 in `e2e/journeys/` | no | yes |
| CMD-09 | XML and text bodies | CMD-09 in `e2e/journeys/` | no | yes |
| CMD-10 | Options that are not supported are named | CMD-10 in `e2e/journeys/` | no | yes |
| CMD-11 | Very large numbers | CMD-11 in `e2e/journeys/` | no | yes |
| CMD-12 | HEAD (-I) | CMD-12 in `e2e/journeys/` | no | yes |
| CMD-13 | Text form fields with --form-string | CMD-13 in `e2e/journeys/` | no | yes |
| CMD-14 | Client certificates (--cert, --key) | CMD-14 in `e2e/journeys/` | no | yes |

### Import

| ID | Journey | Test | Before | Now |
|----|---------|------|--------|-----|
| IMP-01 | Import several requests from a Postman collection | importing several requests parses them into the batch editor | yes | yes |
| IMP-02 | Import one request into the Playground box | IMP-02 in `e2e/journeys/` | no | yes |
| IMP-03 | Import an OpenAPI 3 YAML spec | IMP-03 in `e2e/journeys/` | no | yes |
| IMP-04 | Upload a Swagger 2 file with no host | IMP-04 in `e2e/journeys/` | no | yes |
| IMP-05 | Fill variables from a pasted Postman environment | IMP-05 in `e2e/journeys/` | no | yes |
| IMP-06 | Fill variables from an environment file | IMP-06 in `e2e/journeys/` | no | yes |
| IMP-07 | Correct a broken environment | IMP-07 in `e2e/journeys/` | no | yes |
| IMP-08 | Choose which requests to import | IMP-08 in `e2e/journeys/` | no | yes |
| IMP-09 | Correct text that is not a collection or a spec | IMP-09 in `e2e/journeys/` | no | yes |
| IMP-10 | Try a file over 5 MB | IMP-10 in `e2e/journeys/` | no | yes |
| IMP-11 | Cancel an import | IMP-11 in `e2e/journeys/` | no | yes |
| IMP-12 | Import a form body with a file and basic auth | IMP-12 in `e2e/journeys/` | no | yes |
| IMP-13 | Import a spec that needs a sign-in | IMP-13 in `e2e/journeys/` | no | yes |
| IMP-14 | Set a host left as a variable once, for every request that uses it | IMP-14 in `e2e/journeys/` | no | yes |
| IMP-15 | Be told how many Postman checks came along, and how many are comments | IMP-15 in `e2e/journeys/` | no | yes |
| IMP-16 | Tell requests to one host apart | IMP-16 in `e2e/journeys/` | no | yes |

### Editor

| ID | Journey | Test | Before | Now |
|----|---------|------|--------|-----|
| EDT-01 | See the parsed request by section | displays parsed request data after parsing | yes | yes |
| EDT-02 | Open and copy the original command | Home opens the docs page; the original cURL can be copied; sections show counts | yes | yes |
| EDT-03 | Open the editor with nothing parsed and go back | empty state "Go to Playground" navigates back | yes | yes |
| EDT-04 | Edit method, base URL and endpoint | EDT-04 in `e2e/journeys/` | no | yes |
| EDT-05 | Edit a header, a query parameter and a cookie | EDT-05 in `e2e/journeys/` | no | yes |
| EDT-06 | Edit body values and keep their types | EDT-06 in `e2e/journeys/` | no | yes |
| EDT-07 | Edit a plain text body | EDT-07 in `e2e/journeys/` | no | yes |
| EDT-08 | Edit a proxy | EDT-08 in `e2e/journeys/` | no | yes |
| EDT-09 | Delete a body field | body edits stay on the page, with no request to a back end | yes | yes |
| EDT-10 | Delete the last entry of a section | EDT-10 in `e2e/journeys/` | no | yes |
| EDT-11 | Delete several entries at once | EDT-11 in `e2e/journeys/` | no | yes |
| EDT-12 | Add a header | EDT-12 in `e2e/journeys/` | no | yes |
| EDT-13 | Add a header that already exists | EDT-13 in `e2e/journeys/` | no | yes |
| EDT-14 | Add a section and a flag | EDT-14 in `e2e/journeys/` | no | yes |
| EDT-15 | Delete a section | EDT-15 in `e2e/journeys/` | no | yes |
| EDT-16 | Undo and redo by button | EDT-16 in `e2e/journeys/` | no | yes |
| EDT-17 | Undo and redo by keyboard | EDT-17 in `e2e/journeys/` | no | yes |
| EDT-18 | Collapse and expand the body | EDT-18 in `e2e/journeys/` | no | yes |
| EDT-19 | Page through a long list | EDT-19 in `e2e/journeys/` | no | yes |
| EDT-20 | Work on a very large body | EDT-20 in `e2e/journeys/` | no | yes |
| EDT-21 | Edit a whole object of the body | EDT-21 in `e2e/journeys/` | no | yes |
| EDT-22 | Reset every edit | Reset restores the body and disarms the unload warning | yes | yes |
| EDT-23 | Revert one change | EDT-23 in `e2e/journeys/` | no | yes |
| EDT-24 | Compare the raw JSON before and after | EDT-24 in `e2e/journeys/` | no | yes |
| EDT-25 | Preview the request | EDT-25 in `e2e/journeys/` | no | yes |
| EDT-26 | Copy the edited request as cURL | EDT-26 in `e2e/journeys/` | no | yes |
| EDT-27 | Paste the copied cURL back | EDT-27 in `e2e/journeys/` | no | yes |
| EDT-28 | Export JSON without secrets | EDT-28 in `e2e/journeys/` | no | yes |
| EDT-29 | Export JSON with secrets | EDT-29 in `e2e/journeys/` | no | yes |
| EDT-30 | Copy the exported JSON | EDT-30 in `e2e/journeys/` | no | yes |
| EDT-31 | Copy an upload as cURL, file included | EDT-31 in `e2e/journeys/` | no | yes |
| EDT-32 | Copy as cURL with proxy, agent, referer, time limit | EDT-32 in `e2e/journeys/` | no | yes |
| EDT-33 | Leave with edits: stay or discard | Back with edits shows one confirm dialog: Keep editing stays, Discard leaves | yes | yes |
| EDT-34 | Leave with edits by menu or browser Back | a nav-bar link and browser Back are guarded too; Escape means stay | yes | yes |
| EDT-35 | Close the tab with edits | after one edit the unload warning arms and Review Changes lists only that edit | yes | yes |
| EDT-36 | Reload, type the secret again, generate | EDT-36 in `e2e/journeys/` | no | yes |
| EDT-37 | Go Back and Forward and keep the live values | browser Back/Forward restores the live values; Generate Code uses them, not a placeholder | yes | yes |
| EDT-38 | Come back after more than 8 hours | EDT-38 in `e2e/journeys/` | no | yes |
| EDT-39 | See live code in another language, and hide it | shows the code for the parsed request and follows the language picked | yes | yes |
| EDT-40 | See the live code follow an edit | EDT-40 in `e2e/journeys/` | no | yes |
| EDT-41 | Have the live code settings remembered | EDT-41 in `e2e/journeys/` | no | yes |
| EDT-42 | Choose how the live code holds secrets | EDT-42 in `e2e/journeys/` | no | yes |
| EDT-43 | Go from live code to every option | EDT-43 in `e2e/journeys/` | no | yes |
| EDT-44 | Open Generate with Ctrl+G | EDT-44 in `e2e/journeys/` | no | yes |
| EDT-45 | Add a section and export on a phone | EDT-45 in `e2e/journeys/` | no | yes |
| EDT-46 | Review the list of changes | after one edit the unload warning arms and Review Changes lists only that edit | yes | yes |
| EDT-47 | Page through more than 200 changes | EDT-47 in `e2e/journeys/` | no | yes |
| EDT-48 | Replace the whole address | EDT-48 in `e2e/journeys/` | no | yes |
| EDT-49 | Edit and add values with the keyboard alone | EDT-49 in `e2e/journeys/` | no | yes |
| EDT-50 | See a value that is typed but not saved in the code | EDT-50 in `e2e/journeys/` | no | yes |
| EDT-51 | Keep the live code in view while editing lower down | EDT-51 in `e2e/journeys/` | no | yes |
| EDT-52 | Type a client key in again after a reload | EDT-52 in `e2e/journeys/` | no | yes |
| EDT-53 | Add a body to a request without one | EDT-53 in `e2e/journeys/` | no | yes |

### Generate Code

| ID | Journey | Test | Before | Now |
|----|---------|------|--------|-----|
| GEN-01 | Java REST Assured: generate and copy a class | Journey 1: Home → Playground → Parse → Editor → Generate Full Class → Copy → Close | yes | yes |
| GEN-02 | Java HttpClient project | GEN-02 in `e2e/journeys/` | no | yes |
| GEN-03 | Playwright TypeScript project | GEN-03 in `e2e/journeys/` | no | yes |
| GEN-04 | Playwright Java project | GEN-04 in `e2e/journeys/` | no | yes |
| GEN-05 | Python pytest project | GEN-05 in `e2e/journeys/` | no | yes |
| GEN-06 | A test method on its own | generates code with Method Only option | yes | yes |
| GEN-07 | POJOs for a JSON body | generates code with POJO enabled | yes | yes |
| GEN-08 | POJOs for an XML body | GEN-08 in `e2e/journeys/` | no | yes |
| GEN-09 | No POJOs for a request without a body | GEN-09 in `e2e/journeys/` | no | yes |
| GEN-10 | JUnit 5, given/when/then, expected status | GEN-10 in `e2e/journeys/` | no | yes |
| GEN-11 | Leave out assertions and logging | GEN-11 in `e2e/journeys/` | no | yes |
| GEN-12 | Response-time limit and test groups | GEN-12 in `e2e/journeys/` | no | yes |
| GEN-13 | Project coordinates and Java version | GEN-13 in `e2e/journeys/` | no | yes |
| GEN-14 | Dependencies only | GEN-14 in `e2e/journeys/` | no | yes |
| GEN-15 | Override the data format | GEN-15 in `e2e/journeys/` | no | yes |
| GEN-16 | Enter a name Java does not allow | validates Java identifiers (invalid class name) | yes | yes |
| GEN-17 | Fix missing or wrong fields | GEN-17 in `e2e/journeys/` | no | yes |
| GEN-18 | Secrets from the environment, .env.example | GEN-18 in `e2e/journeys/` | no | yes |
| GEN-19 | Copy with and without secrets | Copy copies redacted code by default; Copy with secrets copies the real values | yes | yes |
| GEN-20 | Download with and without secrets | GEN-20 in `e2e/journeys/` | no | yes |
| GEN-21 | See what the chosen language cannot do | GEN-21 in `e2e/journeys/` | no | yes |
| GEN-22 | Go back, change an option, generate again | GEN-22 in `e2e/journeys/` | no | yes |
| GEN-23 | Close the dialog and find the result again | Esc on a generated result keeps it for when the dialog is reopened | yes | yes |
| GEN-24 | Edit the request, then generate again | GEN-24 in `e2e/journeys/` | no | yes |
| GEN-25 | Have the language remembered | GEN-25 in `e2e/journeys/` | no | yes |
| GEN-26 | Send feedback about a result | GEN-26 in `e2e/journeys/` | no | yes |
| GEN-28 | Be warned about a password in the body | GEN-28 in `e2e/journeys/` | no | yes |
| GEN-29 | REST Assured as a full project zip | pom.xml tab shows the generated POM when requested (collapsed Maven & advanced section) | yes | yes |
| GEN-30 | See why code could not be generated | none | no | no |
| GEN-31 | Find the same language and status in the live code and in Generate | GEN-31 in `e2e/journeys/` | no | yes |

### Batch

| ID | Journey | Test | Before | Now |
|----|---------|------|--------|-----|
| BAT-01 | Parse several commands together | Parse All opens the batch editor with every parsed request | yes | yes |
| BAT-02 | One command fails, the others go on | a command that fails to parse is reported and the others are kept | yes | yes |
| BAT-03 | Every command fails | when no command parses, the playground stays and flags each one | yes | yes |
| BAT-04 | Open the batch editor with nothing and go back | empty state navigates back to playground | yes | yes |
| BAT-05 | Switch between requests and keep the edits | edits are kept when switching to another request and back | yes | yes |
| BAT-06 | Generate with an edited request | BAT-06 in `e2e/journeys/` | no | yes |
| BAT-07 | Switch away in the middle of typing | a half-typed edit survives switching away and back | yes | yes |
| BAT-08 | Remove requests, down to one, and undo | removing the selected request selects its neighbour; with one left the plain editor shows, and undo brings the list back | yes | yes |
| BAT-09 | Undo a removal | removing a request can be undone from the toast | yes | yes |
| BAT-10 | Fix a failed command in place | a command that failed to parse can be fixed and retried in place | yes | yes |
| BAT-11 | Leave with edits: stay or discard | leaving with an edit asks first; Keep editing stays, Discard leaves | yes | yes |
| BAT-12 | Generate one class with unique names | Generate All gives duplicate requests unique method names | yes | yes |
| BAT-13 | REST Assured full project zip | BAT-13 in `e2e/journeys/` | no | yes |
| BAT-14 | One class per request | BAT-14 in `e2e/journeys/` | no | yes |
| BAT-15 | Java HttpClient and Playwright Java | BAT-15 in `e2e/journeys/` | no | yes |
| BAT-16 | Playwright TypeScript, one file per request | BAT-16 in `e2e/journeys/` | no | yes |
| BAT-17 | Python pytest | BAT-17 in `e2e/journeys/` | no | yes |
| BAT-18 | Settings for every test | BAT-18 in `e2e/journeys/` | no | yes |
| BAT-19 | Own test names and statuses | BAT-19 in `e2e/journeys/` | no | yes |
| BAT-20 | Stop a run | BAT-20 in `e2e/journeys/` | no | yes |
| BAT-21 | Correct wrong names and statuses | Generate All refuses invalid or duplicate names and a status outside 100-599 | yes | yes |
| BAT-22 | Copy the batch code with and without secrets | the batch result masks secrets on screen and copies redacted unless "Copy with secrets" (D-3) | yes | yes |
| BAT-23 | Reload, type the secret again, generate | BAT-23 in `e2e/journeys/` | no | yes |
| BAT-24 | Go Back and Forward | BAT-24 in `e2e/journeys/` | no | yes |
| BAT-25 | Work on a batch on a phone | the request list collapses to a selector and the editor keeps the full width | yes | yes |
| BAT-26 | Skip certificate checks only where -k was used | Generate All relaxes HTTPS validation only for the request that used -k | yes | yes |
| BAT-27 | Get sensible default statuses | Generate All expects 201 for POST by default and 200 for GET | yes | yes |
| BAT-28 | See which requests could not be generated | none | no | no |
| BAT-29 | Work on a long request with the list in view | BAT-29 in `e2e/journeys/` | no | yes |

### Suites

The suite workspace, one group per feature of the plan. None of it existed before.

| ID | Journey | Test | Before | Now |
|----|---------|------|--------|-----|
| WSP-01 | Rename, copy, move and set requests aside, undo step by step | WSP-01 in `e2e/journeys/` | no | yes |
| WSP-02 | Set a tag on several requests at once | WSP-02 in `e2e/journeys/` | no | yes |
| WSP-03 | Add pasted requests to the suite | WSP-03 in `e2e/journeys/` | no | yes |
| WSP-04 | Paste a command with `--next` | WSP-04 in `e2e/journeys/` | no | yes |
| WSP-05 | Open the example suite and generate it | WSP-05 in `e2e/journeys/` | no | yes |
| WSP-06 | Reload and find the suite as it was | WSP-06 in `e2e/journeys/` | no | yes |
| WSP-07 | Work with two hundred requests | WSP-07 in `e2e/journeys/` | no | yes |
| WSP-08 | Remove every request and bring them back | WSP-08 in `e2e/journeys/` | no | yes |
| SRC-01 | Make one value a setting everywhere it is used | SRC-01 in `e2e/journeys/` | no | yes |
| SRC-02 | Make an ID a variable of the address, and an email new on each run | SRC-02 in `e2e/journeys/` | no | yes |
| SRC-03 | Sign with your own code, and make a plain value a secret | SRC-03 in `e2e/journeys/` | no | yes |
| ENV-01 | Add an environment with its own host | ENV-01 in `e2e/journeys/` | no | yes |
| CAS-01 | Give a field values that work and don't, require another, leave out the credentials | CAS-01 in `e2e/journeys/` | no | yes |
| CAS-02 | Edit rows with the keyboard, paste a block from a spreadsheet | CAS-02 in `e2e/journeys/` | no | yes |
| CAS-03 | Keep values together with a rule, and break it on purpose | CAS-03 in `e2e/journeys/` | no | yes |
| CAS-04 | Read rows from a CSV file | CAS-04 in `e2e/journeys/` | no | yes |
| CAS-05 | Write a row by hand, add another user, bring a deleted row back | CAS-05 in `e2e/journeys/` | no | yes |
| CHK-01 | Paste an answer and get checks, with nothing of it kept | CHK-01 in `e2e/journeys/` | no | yes |
| CHK-02 | Write a check by hand, and correct a wrong one | CHK-02 in `e2e/journeys/` | no | yes |
| FLW-01 | Sign in once and pass the token and an ID on | FLW-01 in `e2e/journeys/` | no | yes |
| FLW-02 | Wait for a value, and add a link by hand | FLW-02 in `e2e/journeys/` | no | yes |
| SPC-01 | Attach an OpenAPI file, see what is covered, fill the cases in | SPC-01 in `e2e/journeys/` | no | yes |
| CMP-01 | Compare with a new version: renamed field, removed request | CMP-01 in `e2e/journeys/` | no | yes |
| CMP-02 | Say which of several new requests one is now | CMP-02 in `e2e/journeys/` | no | yes |
| SVF-01 | Save the suite without its secrets and open it again | SVF-01 in `e2e/journeys/` | no | yes |
| SVF-02 | Drop a file on the page | SVF-02 in `e2e/journeys/` | no | yes |
| SVF-03 | Swap personal values on saving; open a damaged file | SVF-03 in `e2e/journeys/` | no | yes |
| KEP-01 | Keep a suite in the browser, come back to it, delete it | KEP-01 in `e2e/journeys/` | no | yes |
| KEP-02 | Say no to keeping a suite, and not be asked again | KEP-02 in `e2e/journeys/` | no | yes |
| KEP-03 | Change the same kept suite in two tabs | KEP-03 in `e2e/journeys/` | no | yes |
| HAR-01 | Import a browser's recording | HAR-01 in `e2e/journeys/` | no | yes |
| PMT-01 | Import a Postman collection with its checks and passed values | PMT-01 in `e2e/journeys/` | no | yes |
| PRJ-01 | Get JSON cases in HttpClient too, with Jackson | PRJ-01 in `e2e/journeys/` | no | yes |
| PRJ-02 | Generate for my own framework | PRJ-02 in `e2e/journeys/` | no | yes |
| PRJ-03 | Get a README, a workflow file, and a cURL in failing tests | PRJ-03 in `e2e/journeys/` | no | yes |
| PRJ-04 | Generate the project in each language, a file per request | PRJ-04 in `e2e/journeys/` | no | yes |
| RDY-01 | Go from the ready list to the place to fix | RDY-01 in `e2e/journeys/` | no | yes |
| OPT-01 | Remove browser headers, add a client certificate | OPT-01 in `e2e/journeys/` | no | yes |

### Feedback

| ID | Journey | Test | Before | Now |
|----|---------|------|--------|-----|
| FBK-01 | Write, check and open the GitHub issue | the nav links to /feedback, which previews the GitHub issue before anything is sent | yes | yes |
| FBK-02 | Report a command that does not parse | Report this cURL on a parse error opens a bug report that can attach the redacted command | yes | yes |
| FBK-03 | Fill in what is missing | FBK-03 in `e2e/journeys/` | no | yes |
| FBK-04 | Rate, copy the text, secrets replaced | FBK-04 in `e2e/journeys/` | no | yes |
| FBK-05 | Finish, then write another | FBK-05 in `e2e/journeys/` | no | yes |
| FBK-06 | Send something very long | FBK-06 in `e2e/journeys/` | no | yes |

### Secrets and privacy

| ID | Journey | Test | Before | Now |
|----|---------|------|--------|-----|
| PRV-01 | Secrets are not kept in the browser's storage | no token or cookie value appears in localStorage or sessionStorage after parsing | yes | yes |
| PRV-02 | Reveal a hidden secret | the editor masks the token on screen until it is revealed | yes | yes |
| PRV-03 | After a reload the code reads secrets from their variables | after a reload code is generated from the names of the secrets, never from a placeholder | yes | yes |
| PRV-04 | Clear the saved request | "Clear saved request" also stops a reload or Forward from restoring the request | yes | yes |
| PRV-05 | Old saved secrets are removed | an old localStorage entry is deleted on load | yes | yes |
| PRV-06 | Windows pastes keep no secret either | paste: no cookie or body secret in storage, history or the Original cURL card | yes | yes |
| PRV-07 | Nothing is sent to another site | PRV-07 in `e2e/journeys/` | no | yes |
