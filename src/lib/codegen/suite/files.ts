/** Files every language's project has: data rows, .env examples, README, .gitignore, the CI workflow. */
import type { CaseRow, CaseValue } from "@/types/design";
import { redactText } from "@/lib/utils/redaction";
import { canonicalJson, isNumber, isObject, parseJsonExact } from "../values";
import type { TargetFile } from "../targets/info";
import { suiteFileName } from "./fileName";
import { allRequests, type PlannedRequest, type Rows, type SuitePlan, type XmlPiece } from "./plan";

// ── data files ───────────────────────────────────────────────────────────────

/** A value of a row in a data file, in the marks every language's reader knows. */
function dataValue(value: CaseValue, place: string): string {
  if ("secret" in value)
    return `{"$make":${JSON.stringify(`${value.before ?? ""}\${env:${value.secret}}`)}}`;
  if ("repeat" in value) return `{"$repeat":[${JSON.stringify(value.repeat)},${value.count}]}`;
  if ("file" in value) return JSON.stringify(value.file);
  if (!("json" in value)) return "null";
  const given = parseJsonExact(value.json);
  if (!place.startsWith("/") && place !== "")
    return typeof given === "string" ? value.json : JSON.stringify(value.json);
  if (given !== null && typeof given === "object") {
    // A number that reading and writing would change is kept as text.
    if (isNumber(given))
      return String(Number(given.text)) === given.text ? given.text : `{"$number":"${given.text}"}`;
    if (isObject(given) && given.size === 1 && /^\$/.test([...given.entries.keys()][0]!))
      return `{"$value":${value.json}}`;
  }
  return value.json;
}

function dataRow(row: CaseRow): string {
  const set = row.set.filter(({ value }) => !("absent" in value));
  const remove = row.set.filter(({ value }) => "absent" in value);
  return `{${[
    `"name":${JSON.stringify(row.name)}`,
    set.length &&
      `"set":{${set.map(({ place, value }) => `${JSON.stringify(place)}:${dataValue(value, place)}`).join(",")}}`,
    remove.length && `"remove":${JSON.stringify(remove.map((r) => r.place))}`,
    row.expected && `"expected":${JSON.stringify(row.expected)}`,
    row.contains && `"contains":${JSON.stringify(row.contains)}`,
  ]
    .filter(Boolean)
    .join(",")}}`;
}

/** Both lists of a request's rows, one row per line so a Git diff reads well. */
export function dataFile(r: PlannedRequest, folder: string): TargetFile {
  const list = (name: string, rows: Rows | null) =>
    rows
      ? [`  "${name}": [\n${rows.rows.map((row) => `    ${dataRow(row)}`).join(",\n")}\n  ]`]
      : [];
  return {
    tab: `data-${r.dataFile}`,
    label: r.dataFile!,
    name: r.dataFile!,
    path: `${folder}/${r.dataFile}`,
    language: "json",
    content: `{\n${[...list("accepted", r.accepted), ...list("rejected", r.rejected)].join(",\n")}\n}\n`,
    hint: `The data cases of "${r.title}", one row per line.`,
  };
}

// ── what a project needs ─────────────────────────────────────────────────────

export type Flags = ReadonlySet<string>;

/** Sections of the support files this project keeps. */
export function flagsOf(plan: SuitePlan): Flags {
  const requests = allRequests(plan);
  const flags = new Set<string>();
  const add = (flag: string, on: unknown) => on && flags.add(flag);
  const hasParts = (pieces: readonly XmlPiece[]): boolean =>
    pieces.some((p) => typeof p !== "string" && "place" in p);
  add("json", plan.settings.target !== "java-httpclient");
  add(
    "data",
    requests.some((r) => r.dataFile)
  );
  add(
    "make",
    requests.some(
      (r) =>
        r.dataFile &&
        [r.accepted, r.rejected].some((l) =>
          l?.rows.some((x) => x.set.some((s) => "secret" in s.value))
        )
    )
  );
  add(
    "xml",
    requests.some(
      (r) =>
        (r.body.kind === "xml" && hasParts(r.body.pieces)) ||
        r.checks.some((c) => c.kind === "xmlThere" || c.kind === "xmlEquals")
    )
  );
  add(
    "files",
    requests.some((r) => r.body.kind === "parts")
  );
  add(
    "fileBodies",
    requests.some((r) => r.body.kind === "file" && r.body.pieces.length === 1)
  );
  add(
    "redirects",
    plan.connections.some((c) => c.redirects !== 0)
  );
  add("schema", Object.keys(plan.schemas).length);
  add(
    "certificate",
    plan.connections.some((c) => c.certificate?.cert)
  );
  add(
    "signed",
    requests.some((r) => r.signed)
  );
  add("signHeaders", plan.signedHeaders.length);
  add("environments", plan.suite.environments.length > 1 && plan.settings.setup !== "framework");
  add("theirEnvironments", plan.settings.setup === "framework" && otherEnvironments(plan).length);
  add("logFailure", plan.settings.log === "onFailure");
  add("logAlways", plan.settings.log === "always");
  add(
    "cases",
    requests.some((r) => r.accepted || r.rejected)
  );
  return flags;
}

/** Whether two JSON texts are equal, for tests of the writers. */
export const equalJson = (a: string, b: string): boolean =>
  canonicalJson(parseJsonExact(a)) === canonicalJson(parseJsonExact(b));

/** The environments after the first that give a setting of these tests a value. */
export const otherEnvironments = (plan: SuitePlan): string[] =>
  plan.suite.environments
    .slice(1)
    .filter((e) => /^[\w-]+$/.test(e.name) && plan.settingsList.some((s) => e.values[s.name]))
    .map((e) => e.name);

/** "My framework": the values of the environments, beside the tests, since the project has files of its own. */
export function frameworkEnvFiles(plan: SuitePlan, folder: string): TargetFile[] {
  const used = plan.suite.environments.some((e) => plan.settingsList.some((s) => e.values[s.name]));
  return used ? envFiles(plan, `${folder}/`) : [];
}

// ── .env, .gitignore ─────────────────────────────────────────────────────────

/** .env.example, and .env.qa.example for each further environment. */
export function envFiles(plan: SuitePlan, folder = ""): TargetFile[] {
  const { secrets, settingsList, suite } = plan;
  const environments = suite.environments.filter((e) => /^[\w-]+$/.test(e.name));
  const lines = (values: Record<string, string>) =>
    settingsList.map(({ name, value }) => {
      // The file goes into version control. A password in an address has a variable of its own.
      const given = values[name]?.replace(/^(\w+:\/\/)[^/?#\s]*@/, "$1");
      if (given && redactText(given) === given) return `${name}=${quoted(given)}`;
      return value === null ? `${name}=` : `# ${name}=${quoted(value)}`;
    });
  const file = (name: string, values: Record<string, string>, intro: string[]): TargetFile => ({
    tab: name === ".env.example" ? "env" : `env-${name}`,
    label: name,
    name,
    path: folder + name,
    content: [
      ...intro,
      ...secrets.map((s) => `${s}=`),
      ...(settingsList.length
        ? [
            "",
            "# Settings. A line that starts with # shows the default the tests use without it.",
            ...lines(values),
          ]
        : []),
      "",
    ].join("\n"),
    hint: "Copy it without .example, fill in the values, and keep that copy out of version control.",
  });
  if (!secrets.length && !settingsList.length) return [];
  const [first, ...others] = environments;
  return [
    file(".env.example", first?.values ?? {}, [
      "# Copy this file to .env in the folder you run the tests from and fill in the values, or set each name",
      "# as an environment variable. Never commit real values.",
    ]),
    ...others.map((e) =>
      file(`.env.${e.name}.example`, e.values, [
        `# Values for ${e.name}: copy this file to .env.${e.name}, fill it in, and run the tests with TEST_ENV=${e.name}.`,
      ])
    ),
  ];
}

const quoted = (value: string): string =>
  /[#\s"']/.test(value) ? (value.includes('"') ? `'${value}'` : `"${value}"`) : value;

export function ignoreFile(build: readonly string[]): TargetFile {
  return {
    tab: "gitignore",
    label: ".gitignore",
    name: ".gitignore",
    path: ".gitignore",
    content: [".env*", "!.env*.example", "*.p12", "*.pfx", "*.key", ...build, ""].join("\n"),
  };
}

// ── README ───────────────────────────────────────────────────────────────────

export interface ReadmeParts {
  install: string[];
  run: string;
  runTag: (tag: string) => string;
  parallel: string;
  report: string;
  /** Lines about the client certificate, when there is one. */
  certificate: string[];
  /** Where support files go: "src/test/java/com/example/support". */
  supportFolder: string;
  /** Where the user's own code goes, when a request needs it. */
  customFile: string | null;
  /** A tag as this language's runner spells it. */
  tagName?: (tag: string) => string;
  /** "My framework": what the user's project has to have, and the folder the notes go in. */
  framework?: { folder: string; needs: string[] };
}

export const fence = (lines: readonly string[]): string[] => ["```bash", ...lines, "```"];

export function readme(plan: SuitePlan, parts: ReadmeParts): TargetFile {
  const { suite, secrets, settingsList } = plan;
  const requests = allRequests(plan);
  const tags = [
    ...new Set([...requests.flatMap((r) => r.tags), ...plan.flows.flatMap((f) => f.tags)]),
  ];
  if (requests.some((r) => r.rejected)) tags.push("rejected");
  const spelled = [...new Set(tags.map(parts.tagName ?? ((t) => t)))];
  const theirs = parts.framework && frameworkEnvFiles(plan, parts.framework.folder);
  const others = theirs ? otherEnvironments(plan) : suite.environments.slice(1).map((e) => e.name);
  const supply = [
    ...secrets.map((s) => `- \`${s}\`: a secret`),
    ...settingsList.map(({ name, value }) =>
      value === null
        ? `- \`${name}\`: has to be set`
        : `- \`${name}\`: \`${value}\` unless you set it`
    ),
  ];
  const lines = [
    `# ${suite.name || "API tests"}`,
    "",
    "Made with Curl Craft Assured. The tests are yours to edit.",
    "",
    ...(parts.framework?.needs.length
      ? ["## What your project needs", "", ...parts.framework.needs, ""]
      : []),
    "## Run",
    "",
    ...fence([...parts.install, parts.run]),
    "",
    ...(tags.length
      ? [
          "One tag only:",
          "",
          ...fence([parts.runTag(spelled[0]!)]),
          "",
          `Tags here: ${spelled.join(", ")}.`,
          "",
        ]
      : []),
    ...(others.length
      ? [
          theirs
            ? `Another environment: copy \`${parts.framework!.folder}/.env.${others[0]}.example\` to \`.env.${others[0]}\` in the folder you run the tests from, and:`
            : "Another environment (its values are in `.env." + others[0] + "`):",
          "",
          ...fence([`TEST_ENV=${others[0]} ${parts.run}`]),
          "",
        ]
      : []),
    parts.parallel,
    "",
    parts.report,
    "",
    ...(supply.length
      ? [
          "## Values the tests need",
          "",
          parts.framework
            ? "Set them as environment variables, or put `NAME=value` lines in a `.env` file that stays out of version control." +
              (theirs?.length ? ` \`${theirs[0]!.path}\` has the values to start with.` : "")
            : "Set them as environment variables, or copy `.env.example` to `.env` and fill it in.",
          "",
          ...supply,
          "",
        ]
      : []),
    ...(plan.files.length || parts.certificate.length
      ? [
          "## Files to add",
          "",
          ...plan.files.map((f) => `- \`${f}\``),
          ...(plan.files.length ? [""] : []),
          ...parts.certificate,
          ...(parts.certificate.length ? [""] : []),
        ]
      : []),
    ...(parts.customFile
      ? [
          "## Your own code",
          "",
          `Fill in \`sign\` in \`${parts.customFile}\`. It gets each finished request and returns the headers to add. Keep that file when you make the project again.`,
          "",
        ]
      : []),
    ...(plan.left.length
      ? [
          "## Not in these tests",
          "",
          "This language can't do these parts of the suite:",
          "",
          ...plan.left.map((l) => `- ${l.replace(/\s+/g, " ")}`),
          "",
        ]
      : []),
    "## Change it later",
    "",
    `Open \`${suiteFileName(suite.name)}\` in Curl Craft Assured to get the whole suite back: requests, cases, checks and flows. It holds no secrets.`,
    "",
    `The files in \`${parts.supportFolder}\` are shared by all tests.`,
    "",
  ];
  return {
    tab: "readme",
    label: "README.md",
    name: "README.md",
    path: parts.framework ? `${parts.framework.folder}/README.md` : "README.md",
    content: lines.join("\n").replace(/\n{3,}/g, "\n\n"),
  };
}

// ── CI ───────────────────────────────────────────────────────────────────────

export function workflowFile(
  plan: SuitePlan,
  steps: { setup: string[]; run: string; reportPath: string },
  /** A tag as the language's own runner spells it. */
  tagName: (tag: string) => string = (tag) => tag
): TargetFile {
  const { secrets, suite } = plan;
  const examples = envFiles(plan).length > 0;
  const required = plan.settingsList.filter((s) => s.value === null).map((s) => s.name);
  const environments = suite.environments.slice(1).map((e) => e.name);
  const tags = [...new Set([...allRequests(plan), ...plan.flows].flatMap((tagged) => tagged.tags))];
  if (allRequests(plan).some((r) => r.rejected)) tags.push("rejected");
  const inputs = [
    ...(environments.length
      ? [
          "      environment:",
          "        description: Where to run the tests",
          "        type: choice",
          `        options: [default, ${environments.join(", ")}]`,
        ]
      : []),
    ...(tags.length
      ? [
          "      tag:",
          "        description: Run one tag only",
          "        type: choice",
          `        options: [all, ${tags.map((t) => JSON.stringify(tagName(t))).join(", ")}]`,
        ]
      : []),
  ];
  return {
    tab: "workflow",
    label: "api-tests.yml",
    name: "api-tests.yml",
    path: ".github/workflows/api-tests.yml",
    hint: "GitHub runs the tests on every push. Add each secret under Settings, Secrets and variables, Actions, and each setting without a default as a variable there.",
    content: [
      "name: API tests",
      "",
      "on:",
      "  push:",
      "  workflow_dispatch:",
      ...(inputs.length ? ["    inputs:", ...inputs] : []),
      "",
      "permissions:",
      "  contents: read",
      "",
      "jobs:",
      "  api-tests:",
      "    # Is the API on a private network? Use a runner inside it: runs-on: self-hosted",
      "    runs-on: ubuntu-latest",
      "    timeout-minutes: 30",
      "    env:",
      ...secrets.map((s) => `      ${s}: \${{ secrets.${s} }}`),
      ...required.map((s) => {
        // An environment variable beats a file, so the variable stands back where the environment's file has a value.
        const own = suite.environments.slice(1).filter((e) => e.values[s]);
        return own.length
          ? `      ${s}: \${{ !contains(fromJSON('${JSON.stringify(own.map((e) => e.name))}'), inputs.environment || 'default') && vars.${s} || '' }}`
          : `      ${s}: \${{ vars.${s} }}`;
      }),
      ...(environments.length
        ? ["      TEST_ENV: ${{ inputs.environment != 'default' && inputs.environment || '' }}"]
        : []),
      ...(tags.length ? ["      TAG: ${{ inputs.tag != 'all' && inputs.tag || '' }}"] : []),
      ...(!secrets.length && !required.length && !environments.length && !tags.length
        ? ["      CI: true"]
        : []),
      "    steps:",
      "      - uses: actions/checkout@v4",
      ...(examples
        ? [
            "      # The settings of each environment; the secrets come from the lines above.",
            "      - run: |",
            "          cp .env.example .env",
            ...(environments.length
              ? [
                  '          if [ -n "$TEST_ENV" ]; then cp ".env.$TEST_ENV.example" ".env.$TEST_ENV"; fi',
                ]
              : []),
          ]
        : []),
      ...steps.setup.map((l) => `      ${l}`),
      `      - run: ${steps.run}`,
      "      - uses: actions/upload-artifact@v4",
      "        if: always()",
      "        with:",
      "          name: test-report",
      `          path: ${steps.reportPath}`,
      "",
    ].join("\n"),
  };
}
