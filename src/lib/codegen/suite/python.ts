/** A suite as a pytest project: test files, a support package, and a conftest that keeps secrets out of reports. */
import type { CaseRow, CaseValue, Check } from "@/types/design";
import type { SecretPart, Val } from "../model";
import { plainName } from "../places";
import { literal, snakeCase } from "../targets/common";
import type { TargetFile } from "../targets/info";
import { exactNumber, KEYWORDS, PY_SYNTAX, pyString } from "../targets/pytest";
import { isNumber, isObject, parseJsonExact, type BodyValue } from "../values";
import {
  dataFile,
  envFiles,
  fence,
  flagsOf,
  frameworkEnvFiles,
  ignoreFile,
  otherEnvironments,
  readme,
  workflowFile,
} from "./files";
import {
  allRequests,
  type Capture,
  type Connection,
  type Entry,
  type PlannedFlow,
  type PlannedRequest,
  type PlannedStep,
  type Rows,
  type SuitePlan,
  type XmlPiece,
  hostIsTheirs,
} from "./plan";
import { withFlags } from "./support";
import casesPy from "./support/py/cases.py.txt?raw";
import checksPy from "./support/py/checks.py.txt?raw";
import conftestPy from "./support/py/conftest.py.txt?raw";
import curlPy from "./support/py/curl.py.txt?raw";
import customPy from "./support/py/custom.py.txt?raw";
import envPy from "./support/py/env.py.txt?raw";
import exactPy from "./support/py/exact.py.txt?raw";
import schemaPy from "./support/py/schema.py.txt?raw";
import sendPy from "./support/py/send.py.txt?raw";
import takePy from "./support/py/take.py.txt?raw";
import uniquePy from "./support/py/unique.py.txt?raw";
import waitPy from "./support/py/wait.py.txt?raw";

const I = "    ";

const pad = (lines: readonly string[], by: string): string[] =>
  lines.flatMap((l) => l.split("\n")).map((l) => (l ? by + l : l));
const oneLine = (text: string) => text.replace(/[\r\n\u2028\u2029]+/g, " ").trim();
/** Text for a docstring or a report's title: no quote or backslash can end it early. */
const docText = (text: string) => oneLine(text).replace(/\\/g, "\\\\").replace(/"/g, "'");

const RESERVED = (
  "body c send api clean_up test env setting setting_number basic unique_email unique_text unique_digits unique_uuid now epoch seconds day Checks take take_where take_text wait_until secret text_of at same parse Path Case NOT_SENT File answer print list object text type str int float bool set dict " +
  "signed_in session pytest load_cases mask_answer mask files parts sign credentials base form_text json_text xml_text len range"
).split(" ");

class Locals {
  private readonly used = new Set([...KEYWORDS, ...RESERVED]);
  take(name: string): string {
    const snake = (snakeCase(name) || "value").replace(/^(\d)/, "_$1");
    let out = snake;
    for (let n = 2; this.used.has(out); n++) out = `${snake}_${n}`;
    this.used.add(out);
    return out;
  }
}

const moduleName = (name: string) => {
  const snake = (snakeCase(name) || "api").replace(/^(\d)/, "_$1");
  return KEYWORDS.has(snake) ? `${snake}_` : snake;
};

interface Written {
  before: string[];
  expression: string;
  /** What a check compares a value outside the body with, by place. */
  sent: Map<string, string>;
}

/** Python's own words, and markers that mean something to pytest: a request tagged "skip" is not to be skipped. */
const NOT_A_MARKER =
  /^(and|as|assert|async|await|break|class|continue|def|del|elif|else|except|finally|for|from|global|if|import|in|is|lambda|nonlocal|not|or|pass|raise|return|try|while|with|yield|skip|skipif|xfail|parametrize|usefixtures|filterwarnings)$/;

export function emitPython(plan: SuitePlan): { files: TargetFile[]; warnings: string[] } {
  const { settings, suite } = plan;
  const framework = settings.setup === "framework" ? suite.framework : null;
  const warnings: string[] = [];
  const flags = new Set(flagsOf(plan));
  if (framework) {
    flags.add("own");
    flags.delete("certificate");
    if (flags.has("signed")) flags.add("ownSigned");
  }
  let captures = new Map<string, { name: string; text: boolean }>();
  // Beside the user's own tests and not among them: a conftest.py goes with these.
  const folder = framework
    ? framework.location.trim().replace(/^\.?\/+|\/+$/g, "") || "tests/api"
    : "tests";
  const sender = "send";
  /** "My framework": the user's own fixture, and where the files go in their project. */
  const client = framework && (framework.client.trim() || "api_client");
  const own = client ? [client] : [];
  const root = framework ? `${folder}/` : "";

  // ── values ──

  const part = (p: SecretPart, as: "text" | "json"): string => {
    const from = p.from;
    if (!from) return `env(${pyString(p.env)})`;
    if (from.kind === "setting") {
      const call = as === "json" && /^-?\d/.test(p.value) ? "setting_number" : "setting";
      return `${call}(${pyString(p.env)}${from.required ? "" : `, ${pyString(p.value)}`})`;
    }
    if (from.kind === "capture") {
      const held = captures.get(from.name)!;
      return held.text || as === "json" ? held.name : `text_of(${held.name})`;
    }
    if (from.kind === "file") return `Path(${pyString(from.path)}).read_text(encoding="utf-8")`;
    switch (from.make) {
      case "email":
        return `unique_email(${from.length ?? ""})`;
      case "text":
        return `unique_text(${pyString(from.prefix ?? "test-")}, ${from.length ?? 40})`;
      case "digits":
        return `unique_digits(${from.length ?? 10})`;
      case "uuid":
        return "unique_uuid()";
      case "now":
        return "now()";
      case "epoch":
        return "epoch()";
      case "seconds":
        return "seconds()";
      case "date":
        return "day(0)";
      case "days":
        return `day(${from.days ?? 1})`;
    }
  };

  const val = (v: Val): string =>
    v
      .filter((p) => p !== "")
      .map((p) => (typeof p === "string" ? pyString(p) : part(p, "text")))
      .join(" + ") || '""';

  const rawVal = (v: Val): string => {
    const [only] = v;
    if (v.length === 1 && only && typeof only !== "string" && only.from?.kind === "capture") {
      const held = captures.get(only.from.name)!;
      return held.text ? `parse(${held.name})` : held.name;
    }
    if (v.length === 1 && only && typeof only !== "string") return `parse(${part(only, "json")})`;
    return `parse(${val(v)})`;
  };

  const pieces = (list: readonly XmlPiece[], row: boolean): string =>
    list
      .map((p) => {
        if (typeof p === "string") return pyString(p);
        if ("place" in p)
          return `xml_part(${row ? "c" : "None"}, ${pyString(p.place)}, ${pyString(p.before)}, ${p.inner.length ? pieces(p.inner, row) : '""'}, ${pyString(p.after)})`;
        return p.encoding === "raw" ? val(p.value) : `${p.encoding}_text(${val(p.value)})`;
      })
      .join(" + ") || '""';

  const written = (value: BodyValue, holes?: ReadonlyMap<string, string>): string => {
    const marks = new Map(holes);
    exactNumbers(value, "", marks);
    return literal(value, "", { ...PY_SYNTAX, step: I }, marks);
  };

  const jsonValue = (text: string): string => written(parseJsonExact(text));

  const caseValue = (value: CaseValue, place: string): string => {
    if ("absent" in value) return "NOT_SENT";
    if ("repeat" in value) return `${pyString(value.repeat)} * ${value.count}`;
    if ("file" in value) return pyString(value.file);
    if ("secret" in value)
      return `lambda: ${value.before ? `${pyString(value.before)} + ` : ""}env(${pyString(value.secret)})`;
    if (!place.startsWith("/") && place !== "")
      return pyString(value.json.startsWith('"') ? (JSON.parse(value.json) as string) : value.json);
    return jsonValue(value.json)
      .replace(/,?\n\s*(?=[\]}])/g, "")
      .replace(/\n\s*/g, " ")
      .replace(/([[{]) /g, "$1");
  };

  const rowLine = (row: CaseRow): string => {
    const args = [
      pyString(oneLine(row.name)),
      ...(row.set.length
        ? [
            `{${row.set.map(({ place, value }) => `${pyString(place)}: ${caseValue(value, place)}`).join(", ")}}`,
          ]
        : []),
      ...(row.expected ? [`expected=[${row.expected.join(", ")}]`] : []),
      ...(row.contains ? [`contains=${pyString(row.contains)}`] : []),
    ];
    return `Case(${args.join(", ")}),`;
  };

  // ── one request ──

  const group = (
    name: string,
    kind: string,
    list: readonly Entry[],
    spread: string | null,
    sent: Map<string, string>
  ): string[] => {
    if (!list.length && !spread) return [];
    const inner = list.map(
      (e) => `${pyString(e.key)}: ${sent.get(`${kind} ${e.key}`) ?? val(e.value)}`
    );
    const todo = list.some((e) => e.todo) ? "  # TODO: the real value" : "";
    if (!inner.length) return [`${name}=${spread},`];
    if (spread) inner.unshift(`**${spread}`);
    const line = `${name}={${inner.join(", ")}},`;
    return line.length <= 104 && !todo
      ? [line]
      : [
          `${name}={`,
          ...inner.map((l, i) => {
            const entry = list[spread ? i - 1 : i];
            return `${I}${l},${entry?.todo ? todo : ""}`;
          }),
          "},",
        ];
  };

  function write(r: PlannedRequest, row: boolean, locals: Locals): Written {
    const before: string[] = [];
    const sent = new Map<string, string>();
    const b = r.body;
    const form = b.kind === "form" ? b.entries : [];
    const places = new Map<string, Entry>(
      (
        [
          ["path", r.pathValues],
          ["query", r.query],
          ["header", r.headers],
          ["cookie", r.cookies],
          ["form", b.kind === "form" ? form : r.compared],
        ] as const
      ).flatMap(([kind, list]) => list.map((e) => [`${kind} ${e.key}`, e] as const))
    );
    // A value made for this run is made once, here, when a check compares it with the answer.
    for (const check of r.checks) {
      if (check.kind !== "sent" || /^(\/|$)/.test(check.place) || sent.has(check.place)) continue;
      const entry = places.get(check.place);
      if (!entry) continue;
      const name = locals.take(`sent_${plainName(entry.key)}`);
      before.push(`${name} = ${val(entry.value)}`);
      sent.set(check.place, name);
    }
    const c = framework?.addsCredentials ? null : r.credentials;
    const call = (g: { name: string } | null | undefined) =>
      g ? `api.${snakeCase(g.name)}()` : null;
    const args = [
      ...group("path_values", "path", r.pathValues, null, sent),
      ...group("query", "query", r.query, call(c?.query), sent),
      ...group("headers", "header", r.headers, call(c?.headers), sent),
      ...group("cookies", "cookie", r.cookies, call(c?.cookies), sent),
    ];
    if (b.kind === "json") {
      const holes = new Map(
        [...b.holes].map(([at, hole]) => [
          at,
          hole.encoding === "raw" ? rawVal(hole.value) : val(hole.value),
        ])
      );
      args.push(`json=${b.value === null ? 'parse("null")' : written(b.value, holes)},`);
    } else if (b.kind === "text" || b.kind === "xml") args.push(`data=${pieces(b.pieces, row)},`);
    else if (b.kind === "form") args.push(...group("form", "form", form, null, sent));
    else if (b.kind === "file")
      args.push(
        `data=${b.pieces.map((p) => (p.file ? `Path(${pyString(p.text)}).read_bytes()` : `${pyString(p.text)}.encode()`)).join(" + ")},`
      );
    else if (b.kind === "parts")
      args.push(
        "files={",
        ...b.parts.map((p) =>
          "value" in p
            ? `${I}${pyString(p.key)}: ${p.mime ? `(${val(p.value)}, ${pyString(p.mime)})` : val(p.value)},`
            : `${I}${pyString(p.key)}: File(${pyString(p.path)}, ${pyString(p.mime)}),`
        ),
        "},"
      );
    if (r.auth?.type === "digest")
      args.push(`auth=HTTPDigestAuth(${val(r.auth.user)}, ${val(r.auth.password)}),`);
    else if (r.auth)
      warnings.push(
        `${r.title}: ${r.auth.type.toUpperCase()} sign-in is not in the generated test, which requests doesn't do by itself. The requests-ntlm package adds it.`
      );
    if (r.signed) args.push("signed=True,");
    if (framework && r.connection.redirects !== 0)
      args.push(`redirects=${r.connection.redirects ?? 50},`);
    const first = [
      client ?? `api.${snakeCase(r.connection.name)}()`,
      pyString(r.method),
      framework && !hostIsTheirs(plan, r.connection)
        ? `api.${snakeCase(r.connection.name)}() + ${pyString(r.path)}`
        : pyString(r.path),
      ...(row ? ["c"] : []),
    ];
    const short = `${sender}(${[...first, ...args].join(" ").replace(/,$/, "")})`;
    const flat = `${sender}(${[...first.map((a) => `${a},`), ...args].join(" ").replace(/,$/, "")})`;
    if (row)
      for (const [place, name] of sent) sent.set(place, `text_for(${pyString(place)}, ${name}, c)`);
    return {
      before,
      expression:
        flat.length <= 96 && !short.includes("\n") && !short.includes("#")
          ? flat
          : `${sender}(\n${pad([`${first.join(", ")},`, ...args], I).join("\n")}\n)`,
      sent,
    };
  }

  // ── checks ──

  /** The answer has the status the request or its row expects. */
  function verifyStatus(r: PlannedRequest, answer: string, rows: Rows | null): string[] {
    const statuses = rows?.expected ?? r.status;
    // Without its status a row that has to be rejected would check nothing.
    if (!settings.assertStatus && !(rows && rows === r.rejected)) return [];
    return [
      rows
        ? `assert ${answer}.status_code in (c.expected or [${statuses.join(", ")}])`
        : statuses.length > 1
          ? `assert ${answer}.status_code in [${statuses.join(", ")}]`
          : `assert ${answer}.status_code == ${statuses[0]}`,
    ];
  }

  /** What the user ticked. */
  function verifyBody(r: PlannedRequest, answer: string, w: Written, rows: Rows | null): string[] {
    const out: string[] = [];
    if (rows && rows === r.rejected) {
      if (rows.rows.some((x) => x.contains))
        out.push(`Checks(${answer}.text).contains(c.contains or "").verify()`);
      return out;
    }
    const calls = r.checks.flatMap((c) => checkCall(c, r, answer, w));
    if (calls.length === 1) out.push(`Checks(${answer}.text).${calls[0]}.verify()`);
    else if (calls.length)
      out.push(
        "(",
        `${I}Checks(${answer}.text)`,
        ...calls.map((c) => `${I}.${c}`),
        `${I}.verify()`,
        ")"
      );
    return out;
  }

  const verify = (r: PlannedRequest, answer: string, w: Written, rows: Rows | null): string[] => [
    ...verifyStatus(r, answer, rows),
    ...verifyBody(r, answer, w, rows),
  ];

  function checkCall(check: Check, r: PlannedRequest, answer: string, w: Written): string[] {
    const at = "path" in check ? pyString(check.path) : "";
    switch (check.kind) {
      case "there":
        return [`there(${at})`];
      case "absent":
        return [`absent(${at})`];
      case "type":
        return [check.optional ? `optional(${at}, "${check.type}")` : `${check.type}(${at})`];
      case "sent": {
        if (/^(\/|$)/.test(check.place))
          return r.body.kind === "json"
            ? [`sent(${at}, at(${answer}.sent, ${pyString(check.place)}))`]
            : [];
        const value = w.sent.get(check.place);
        return value ? [`sent_text(${at}, ${value})`] : [];
      }
      case "equals":
        return [`equal(${at}, ${jsonValue(check.value)})`];
      case "oneOf":
        return [`one_of(${at}, ${check.values.map(jsonValue).join(", ")})`];
      case "format":
        return [`format(${at}, "${check.format}")`];
      case "above":
      case "below":
        return [`${check.kind}(${at}, ${jsonValue(check.value)})`];
      case "length":
        return [`length(${at}, ${check.value})`];
      case "every":
        return [`every(${at}, ${pyString(check.item)}, "${check.type}")`];
      case "contains":
        return [`contains(${pyString(check.text)})`];
      case "header":
        return [
          `header(${pyString(check.name)}, ${answer}.headers.get(${pyString(check.name)}), ${pyString(check.value)})`,
        ];
      case "noErrors":
        return ["no_errors()"];
      case "empty":
        return ["empty()"];
      case "time":
        return [`faster_than(${check.ms}, ${answer})`];
      case "schema":
        return [`schema(${pyString(`schemas/${r.schemas[check.status]}`)})`];
      case "xmlThere":
        return [`xml_there(${at})`];
      case "xmlEquals":
        return [`xml_equal(${at}, ${pyString(check.value)})`];
    }
  }

  // ── requests as tests ──

  const marker = (tag: string) => {
    // pytest takes no marker that starts with a digit or an underscore.
    const name = (snakeCase(tag) || "tagged").replace(/^_*(?=\d)|^_+/, "tag_");
    return NOT_A_MARKER.test(name) ? `${name}_` : name;
  };
  const marks = (tags: readonly string[]): string[] =>
    [...new Set(tags.filter(Boolean).map(marker))].map((t) => `@pytest.mark.${t}`);

  const rowsConst = (name: string, list: Rows): string[] => [
    `${name} = [`,
    ...list.rows.map((row) => `${I}${rowLine(row)}`),
    "]",
    "",
    "",
  ];

  const load = (r: PlannedRequest, group: string) =>
    `load_cases(${pyString(`data/${r.dataFile}`)}, "${group}")`;

  const assign = (variable: string, w: Written): string[] => [
    ...w.before,
    `${variable} = ${w.expression}`,
  ];

  const notes = (r: PlannedRequest): string[] =>
    r.notes.flatMap((n) => [
      `# ${oneLine(n.title)}`,
      ...n.text.split("\n").map((l) => `#     ${l.replace(/[\r\u2028\u2029]/g, " ")}`.trimEnd()),
    ]);

  const doc = (title: string, name: string) =>
    snakeCase(title) === name ? [] : [`${I}"""${docText(title)}"""`];

  function requestTests(r: PlannedRequest): string[] {
    captures = new Map();
    const out: string[] = [];
    const name = snakeCase(r.name) || "request";
    const both = !!r.accepted && !!r.rejected;
    let shared: Written | null = null;
    if (both) {
      // Both tables send the same request, so it is written once.
      const w = write(r, true, new Locals());
      const params = w.before.map((l) => l.split(" = ")[0]!);
      out.push(
        `def _${name}(${[...own, "c", ...params].join(", ")}):`,
        ...pad([`return ${w.expression}`], I),
        "",
        ""
      );
      shared = { ...w, expression: `_${name}(${[...own, "c", ...params].join(", ")})` };
    }
    const test = (
      rows: Rows | null,
      title: string,
      tags: string[],
      kind: "accepted" | "rejected"
    ) => {
      const w = shared ?? write(r, !!rows, new Locals());
      const constant = `${name.toUpperCase()}_${kind === "accepted" ? "ROWS" : "REJECTED"}`;
      if (rows && !r.dataFile) out.push(...rowsConst(constant, rows));
      out.push(
        ...marks(tags),
        ...(rows
          ? [`@pytest.mark.parametrize("c", ${r.dataFile ? load(r, kind) : constant}, ids=str)`]
          : []),
        `def test_${title}(${[...own, ...(rows ? ["c"] : [])].join(", ")}):`,
        ...doc(r.title, title),
        ...pad([...assign("answer", w), ...verify(r, "answer", w, rows)], I)
      );
    };
    out.unshift(...notes(r));
    test(r.accepted, name, r.tags, "accepted");
    if (r.rejected) {
      out.push("", "");
      test(r.rejected, `${name}_rejects`, [...r.tags, "rejected"], "rejected");
    }
    return out;
  }

  // ── flows ──

  function takeExpression({ link }: Capture, step: string, answer: string): string {
    const s = link.source;
    const from = `${pyString(step)}, ${answer}`;
    if (s.kind !== "body")
      return `take_text(${from}, ${pyString(`${s.name} ${s.kind}`)}, ${answer}.${s.kind === "header" ? "headers" : "cookies"}.get(${pyString(s.name)}))`;
    return s.item
      ? `take_where(${from}, ${pyString(s.path)}, ${pyString(s.item.field)}, ${jsonValue(s.item.value)}, ${pyString(s.item.then)})`
      : `take(${from}, ${pyString(s.path)})`;
  }

  const captureLines = (step: PlannedStep, answer: string, locals: Locals): string[] =>
    step.captures.map((capture) => {
      const text = takeExpression(capture, step.title, answer);
      const name = locals.take(capture.name);
      captures.set(capture.name, { name, text: !!capture.secret || capture.text });
      return `${name} = ${
        capture.secret
          ? `secret(${pyString(capture.secret)}, ${capture.text ? text : `text_of(${text})`})`
          : text
      }`;
    });

  function flowSteps(
    flow: PlannedFlow,
    cased: Rows | null,
    locals: Locals,
    last?: PlannedStep
  ): string[] {
    const out: string[] = [];
    let pending: string[] = [];
    const until = last ? flow.steps.indexOf(last) : flow.steps.length;
    flow.steps.forEach((step, i) => {
      if (i > until) return;
      const row = step === flow.cased && !!cased;
      const variable = locals.take(step.name);
      const w = write(step.request, row, locals);
      if (out.length) out.push("");
      if (step.kind === "cleanUp") {
        out.push(
          `def undo_${variable}():`,
          ...pad(
            [
              `"""${docText(step.title)}"""`,
              ...assign("answer", w),
              ...verify(step.request, "answer", w, null),
            ],
            I
          ),
          "",
          `clean_up(undo_${variable})`
        );
        if (pending.length && flow.steps[i + 1]?.kind !== "cleanUp") {
          out.push("", ...pending);
          pending = [];
        }
        return;
      }
      out.push(`# ${oneLine(step.title)}`);
      if (step.kind === "wait") {
        const { path, value, everySeconds, upToSeconds } = step.wait!;
        out.push(
          ...w.before,
          `${variable} = wait_until(`,
          ...pad(
            [
              `${pyString(`${path} to be ${value} (${step.title})`)},`,
              `up_to_seconds=${upToSeconds},`,
              `every_seconds=${everySeconds},`,
              `request=lambda: ${w.expression},`,
              `done=lambda answer: same(at(maybe(answer.text), ${pyString(path)}), ${jsonValue(value)}),`,
            ],
            I
          ),
          ")"
        );
      } else out.push(...assign(variable, w));
      const rowsHere = row ? cased : null;
      out.push(...verifyStatus(step.request, variable, rowsHere));
      const checks = verifyBody(step.request, variable, w, rowsHere);
      if (step === last) out.push(...checks);
      else if (flow.steps[i + 1]?.kind === "cleanUp") {
        // What the step made is taken away again also when a check on it fails.
        out.push(...captureLines(step, variable, locals));
        pending = checks;
      } else out.push(...checks, ...captureLines(step, variable, locals));
    });
    return out;
  }

  function flowTests(flow: PlannedFlow): string[] {
    captures = new Map();
    const out: string[] = [];
    const name = snakeCase(flow.name) || "flow";
    const fixture = "signed_in";
    if (flow.signIn.length) {
      const locals = new Locals();
      const lines: string[] = [];
      const kept: string[] = [];
      for (const step of flow.signIn) {
        const variable = locals.take(step.name);
        const w = write(step.request, false, locals);
        lines.push(
          `# ${oneLine(step.title)}`,
          ...assign(variable, w),
          ...verify(step.request, variable, w, null),
          ...captureLines(step, variable, locals)
        );
        step.captures.forEach((c) => kept.push(captures.get(c.name)!.name));
      }
      out.push(
        '@pytest.fixture(scope="module")',
        `def ${fixture}(${own.join(", ")}):`,
        ...pad(
          [
            '"""Signs in once for every test of this file."""',
            ...lines,
            `return {${kept.map((k) => `"${k}": ${k}`).join(", ")}}`,
          ],
          I
        ),
        "",
        ""
      );
    }
    const inFixture = [...captures];
    const cased = flow.cased?.request ?? null;
    const tags = [...settings.tags, ...flow.tags];
    const test = (rows: Rows | null, title: string, all: string[], last?: PlannedStep) => {
      const locals = new Locals();
      captures = new Map(
        inFixture.map(([key, held]) => [
          key,
          { name: `${fixture}["${held.name}"]`, text: held.text },
        ])
      );
      const lines = flowSteps(flow, rows, locals, last);
      const kind = last ? "rejected" : "accepted";
      const constant =
        cased && `${snakeCase(cased.name).toUpperCase()}_${last ? "REJECTED" : "ROWS"}`;
      if (rows && !cased!.dataFile) out.push(...rowsConst(constant!, rows));
      const text = lines.join("\n");
      const args = [
        ...own,
        ...(rows ? ["c"] : []),
        ...(text.includes(`${fixture}[`) ? [fixture] : []),
        ...(text.includes("clean_up(") ? ["clean_up"] : []),
      ];
      out.push(
        ...marks(all),
        ...(rows
          ? [
              `@pytest.mark.parametrize("c", ${cased!.dataFile ? load(cased!, kind) : constant}, ids=str)`,
            ]
          : []),
        `def test_${title}(${args.join(", ")}):`,
        ...(last ? [] : doc(flow.title, title)),
        ...pad(lines, I)
      );
    };
    test(cased?.accepted ?? null, name, tags);
    if (cased?.rejected) {
      out.push("", "");
      test(cased.rejected, `${name}_rejects`, [...tags, "rejected"], flow.cased!);
    }
    return out;
  }

  // ── files ──

  const specs: Array<{ name: string; blocks: string[][] }> = [];
  if (plan.requests.length) {
    if (settings.layout === "perRequest")
      for (const r of plan.requests)
        specs.push({ name: `test_${moduleName(r.name)}`, blocks: [requestTests(r)] });
    else {
      const base = moduleName(settings.className || "api").replace(/^test_|_tests?$/g, "");
      specs.push({ name: `test_${base || "api"}`, blocks: plan.requests.map(requestTests) });
    }
  }
  for (const flow of plan.flows)
    specs.push({ name: `test_${moduleName(flow.name)}_flow`, blocks: [flowTests(flow)] });
  const used = new Set<string>();
  const files = specs.map(({ name, blocks }, i): TargetFile => {
    let out = name;
    for (let n = 2; used.has(out); n++) out = `${name}_${n}`;
    used.add(out);
    const code = blocks.map((b) => b.join("\n")).join("\n\n\n");
    return {
      tab: i ? `test-${i + 1}` : "test",
      label: `${out}.py`,
      name: `${out}.py`,
      path: `${folder}/${out}.py`,
      language: "python",
      content: `${importsOf(code)}\n\n\n${code}\n`,
    };
  });
  for (const r of allRequests(plan))
    if (r.dataFile && !files.some((f) => f.name === r.dataFile))
      files.push(dataFile(r, `${root}data`));
  for (const [name, schema] of Object.entries(plan.schemas))
    files.push({
      tab: `schema-${name}`,
      label: name,
      name,
      path: `${root}schemas/${name}`,
      language: "json",
      content: `${JSON.stringify(schema, null, 2)}\n`,
      hint: "The whole shape of an answer, from your API's own description (JSON Schema draft-07).",
    });

  // ── support ──

  const support: Array<[string, string]> = [
    ["__init__", ""],
    ["api", apiFile()],
  ];
  const tests = files.map((f) => f.content).join("\n");
  const add = (name: string, text: string, on: unknown = true) => {
    if (on) support.push([name, withFlags(text, flags, "#@")]);
  };
  add("cases", casesPy);
  add("checks", checksPy, /\bChecks\(/.test(tests));
  add("curl", curlPy);
  add(
    "custom",
    customPy.replace("SIGNED_HEADERS", plan.signedHeaders.join(", ")),
    flags.has("signed")
  );
  add(
    "env",
    envPy.replace("OTHER_ENVIRONMENTS", JSON.stringify(otherEnvironments(plan)).replace(/,/g, ", "))
  );
  add("exact", exactPy);
  add("schema", schemaPy, flags.has("schema"));
  add("send", sendPy);
  add("take", takePy, /\btake(_where|_text)?\(/.test(tests));
  add(
    "unique",
    uniquePy,
    /\b(unique_\w+|now|epoch|seconds|day)\(/.test(`${tests}${support[1]![1]}`)
  );
  add("wait", waitPy, /\bwait_until\(/.test(tests));
  files.push({
    tab: "conftest",
    label: "conftest.py",
    name: "conftest.py",
    path: `${root}conftest.py`,
    language: "python",
    content: withFlags(conftestPy, flags, "#@"),
  });
  files.push(
    ...support.map(([name, content]): TargetFile => ({
      tab: `support-${name}`,
      label: `support/${name}.py`,
      name: `${name}.py`,
      path: `${root}support/${name}.py`,
      language: "python",
      content,
      ...(name === "custom" && {
        hint: "Yours to fill in: keep this file when you make the project again.",
      }),
    }))
  );
  files.push(...projectFiles());
  return { files, warnings: [...new Set(warnings)] };

  function apiFile(): string {
    const out: string[] = [];
    const lines = (name: string, list: readonly Entry[]) =>
      list.length
        ? [`${name}={${list.map((e) => `${pyString(e.key)}: ${val(e.value)}`).join(", ")}},`]
        : [];
    if (framework)
      for (const c of plan.connections.filter((c) => !hostIsTheirs(plan, c)))
        out.push(
          "",
          "",
          `def ${snakeCase(c.name)}():`,
          `${I}return setting(${pyString(c.setting)}${c.required ? "" : `, ${pyString(c.baseUrl)}`}).rstrip("/")`
        );
    for (const c of framework ? [] : plan.connections)
      out.push(
        "",
        "",
        "@cache",
        `def ${snakeCase(c.name)}():`,
        ...pad(
          [
            "return Connection(",
            ...pad(
              [
                `${`setting(${pyString(c.setting)}${c.required ? "" : `, ${pyString(c.baseUrl)}`})`},`,
                ...lines("headers", c.headers),
                ...lines("query", c.query),
                ...connectionOptions(c),
              ],
              I
            ),
            ")",
          ],
          I
        )
      );
    const kinds = {
      headers:
        "The headers that sign a request in. Kept apart from the set-up, so a test can leave them out.",
      query: "The keys that go in the address.",
      cookies: "The cookies that sign a request in.",
    };
    if (!framework?.addsCredentials)
      for (const g of plan.credentials)
        out.push(
          "",
          "",
          `def ${snakeCase(g.name)}():`,
          ...pad(
            [
              `"""${kinds[g.kind]}"""`,
              "return {",
              ...g.entries.map((e) => `${I}${pyString(e.key)}: ${val(e.value)},`),
              ...(g.basic
                ? [`${I}"Authorization": basic(${val(g.basic.user)}, ${val(g.basic.password)}),`]
                : []),
              "}",
            ],
            I
          )
        );
    const code = out.join("\n");
    const env = ["basic", "env", "setting", "setting_number"].filter((n) => calls(code, n));
    const unique = UNIQUE.filter((n) => calls(code, n));
    return [
      '"""The API: one function per connection, and the credentials of its requests."""',
      ...(/@cache\b/.test(code) ? ["from functools import cache"] : []),
      ...(calls(code, "quote") ? ["from urllib.parse import quote"] : []),
      "",
      ...(env.length ? [`from .env import ${env.join(", ")}`] : []),
      ...(/\bConnection\(/.test(code)
        ? [`from .send import ${calls(code, "Certificate") ? "Certificate, " : ""}Connection`]
        : []),
      ...(unique.length ? [`from .unique import ${unique.join(", ")}`] : []),
      ...out,
      "",
    ].join("\n");
  }

  function connectionOptions(c: Connection): string[] {
    const seconds = (ms: number) => String(ms / 1000);
    const cert = c.certificate;
    const file = (name: string, value: string) =>
      `setting("${name}${c.certificateSuffix}", ${pyString(value)})`;
    const certificate = cert?.cert
      ? [
          file("CLIENT_CERT", cert.p12 ? "client.pem" : cert.cert),
          ...(cert.key && !cert.p12 ? [file("CLIENT_KEY", cert.key)] : []),
          ...(cert.password ? [`password=${val(cert.password)}`] : []),
        ]
      : null;
    return [
      ...(c.insecure
        ? ["verify=False,  # -k: use it against test environments only"]
        : cert?.ca
          ? [`verify=${file("CA_CERT", cert.ca)},`]
          : []),
      ...(certificate
        ? ["certificate=Certificate(", ...certificate.map((l) => `${I}${l},`), "),"]
        : []),
      ...(c.proxy ? [`proxies=dict.fromkeys(["http", "https"], ${proxyUrl(c.proxy)}),`] : []),
      ...(c.maxMs || c.connectMs
        ? [
            `timeout=${c.connectMs ? `(${seconds(c.connectMs)}, ${seconds(c.maxMs ?? 30_000)})` : seconds(c.maxMs!)},`,
          ]
        : []),
      ...(c.redirects === 0 ? [] : [`redirects=${c.redirects ?? 50},`]),
    ];
  }

  function proxyUrl(p: NonNullable<Connection["proxy"]>): string {
    const host = `${p.host}:${p.port}`;
    if (p.user === null) return pyString(`${p.scheme}://${host}`);
    return `${pyString(`${p.scheme}://${encodeURIComponent(p.user)}:`)} + quote(${val(p.password ?? [""])}, safe="") + ${pyString(`@${host}`)}`;
  }

  function projectFiles(): TargetFile[] {
    const tags = [
      ...new Set(
        [
          ...allRequests(plan).flatMap((r) => [...r.tags, ...(r.rejected ? ["rejected"] : [])]),
          ...plan.flows.flatMap((f) => [...settings.tags, ...f.tags]),
        ]
          .filter(Boolean)
          .map(marker)
      ),
    ];
    const ini = [
      "[pytest]",
      `testpaths = ${folder}`,
      "pythonpath = .",
      "junit_logging = no",
      ...(tags.length ? ["markers =", ...tags.map((t) => `${I}${t}`)] : []),
      ...(plan.connections.some((c) => c.insecure)
        ? ["filterwarnings =", `${I}ignore:Unverified HTTPS request`]
        : []),
      "",
    ];
    const requirements = [
      "requests>=2.32,<3",
      "pytest>=8",
      "pytest-xdist>=3.6",
      ...(flags.has("schema") ? ["jsonschema>=4.23,<5"] : []),
      ...(settings.allure ? ["allure-pytest>=2.13"] : []),
      "",
    ];
    const run = `pytest${settings.allure ? " --alluredir allure-results" : ""}`;
    const certificate = plan.connections.flatMap(({ certificate: c }) => [
      ...(c?.cert && c.p12
        ? [
            `Python reads .pem files. Make one from \`${c.cert}\`; the command asks for its password, then for one for the new file:`,
            "",
            ...fence([`openssl pkcs12 -in ${shell(c.cert)} -out client.pem`]),
          ]
        : c?.cert
          ? [`- \`${c.cert}\`${c.key ? ` and \`${c.key}\`` : ""}: the client certificate`]
          : []),
      ...(c?.ca
        ? [
            `- \`${c.ca}\`: the authority that signed the API's certificate. Python 3.13 and later refuse an old one without a key usage field, which curl accepts.`,
          ]
        : []),
    ]);
    const notes = (given?: { folder: string; needs: string[] }) =>
      readme(plan, {
        install: given ? [] : ["pip install -r requirements.txt"],
        run,
        runTag: (tag) => `${run} -m ${tag}`,
        tagName: marker,
        parallel: "Tests run one at a time. `pytest -n 4` runs four side by side.",
        report: `\`pytest --junitxml report.xml\` writes a report for a build server.${settings.allure ? " `allure serve allure-results` opens the Allure report." : ""}`,
        certificate: given ? [] : certificate,
        supportFolder: `${root}support`,
        customFile: flags.has("signed") ? `${root}support/custom.py` : null,
        ...(given && { framework: given }),
      });
    if (framework)
      return [
        notes({
          folder,
          needs: [
            `- No \`conftest.py\` of your own in \`${folder}\`: these tests bring one. If you have one there, choose a folder below it, such as \`${folder}/api\`; your fixtures work there too.`,
            `- A fixture \`${client}\` that is, or works like, a \`requests.Session\`${plan.flows.some((f) => f.signIn.length) ? ", with the scope `module` or wider: a flow signs in once for its file" : ""}.`,
            ...(tags.length
              ? [`- These markers in \`pytest.ini\`: ${tags.map((t) => `\`${t}\``).join(", ")}`]
              : []),
            `- The packages ${requirements
              .filter((r) => r && !r.startsWith("pytest"))
              .map((r) => `\`${r}\``)
              .join(", ")}`,
          ],
        }),
        ...frameworkEnvFiles(plan, folder),
      ];
    return [
      {
        tab: "build",
        label: "requirements.txt",
        name: "requirements.txt",
        path: "requirements.txt",
        content: requirements.join("\n"),
        hint: "Download All saves the project as a .zip: run pip install -r requirements.txt in its folder, then pytest.",
      },
      {
        tab: "pytest-ini",
        label: "pytest.ini",
        name: "pytest.ini",
        path: "pytest.ini",
        content: ini.join("\n"),
      },
      ...envFiles(plan),
      notes(),
      ignoreFile([
        "__pycache__/",
        ".pytest_cache/",
        ".venv/",
        "report.xml",
        ...(settings.allure ? ["allure-results/"] : []),
      ]),
      ...(settings.workflow
        ? [
            workflowFile(
              plan,
              {
                setup: [
                  "- uses: actions/setup-python@v5",
                  "  with:",
                  '    python-version: "3.13"',
                  "- run: pip install -r requirements.txt",
                ],
                run: `${run} --junitxml report.xml \${TAG:+-m "$TAG"}`,
                reportPath: settings.allure
                  ? "|\n            report.xml\n            allure-results"
                  : "report.xml",
              },
              marker
            ),
          ]
        : []),
    ];
  }
}

const shell = (path: string) =>
  /^[\w./~-]+$/.test(path) ? path : `'${path.replace(/'/g, "'\\''")}'`;

const UNIQUE = [
  "day",
  "epoch",
  "seconds",
  "now",
  "unique_digits",
  "unique_email",
  "unique_text",
  "unique_uuid",
];
const calls = (code: string, name: string) => new RegExp(`(?<![.\\w])${name}\\(`).test(code);

/** Marks the numbers Python would write differently, by pointer. */
function exactNumbers(value: BodyValue, at: string, marks: Map<string, string>): void {
  if (Array.isArray(value)) value.forEach((v, i) => exactNumbers(v, `${at}/${i}`, marks));
  else if (isObject(value))
    for (const [key, v] of value.entries)
      exactNumbers(v, `${at}/${key.replace(/~/g, "~0").replace(/\//g, "~1")}`, marks);
  else if (isNumber(value) && exactNumber(value.text) && !marks.has(at))
    marks.set(at, `Exact(${pyString(value.text)})`);
}

const NAMES: Array<[string, string[]]> = [
  ["cases", ["Case", "load_cases", "text_for", "xml_part"]],
  ["checks", ["Checks"]],
  ["env", ["env", "form_text", "json_text", "secret", "setting", "setting_number", "xml_text"]],
  ["exact", ["Exact", "at", "maybe", "parse", "same", "text_of"]],
  ["send", ["File"]],
  ["take", ["take", "take_text", "take_where"]],
  ["unique", UNIQUE],
  ["wait", ["wait_until"]],
];

function importsOf(code: string): string {
  // One pass, so that a quote inside a comment opens no string.
  const text = code.replace(/"""[\s\S]*?"""|"(?:\\.|[^"\\\n])*"|#.*$/gm, (m) =>
    m.startsWith('"') ? '""' : ""
  );
  const standard = calls(text, "Path") ? ["from pathlib import Path"] : [];
  const third = [
    ...(/\bpytest\./.test(text) ? ["import pytest"] : []),
    ...(calls(text, "HTTPDigestAuth") ? ["from requests.auth import HTTPDigestAuth"] : []),
  ];
  const ours = [
    ...(/\bapi\./.test(text) ? ["from support import api"] : []),
    ...NAMES.flatMap(([file, names]) => {
      const list = names.filter((n) => calls(text, n));
      if (file === "cases" && /\bNOT_SENT\b/.test(text)) list.splice(1, 0, "NOT_SENT");
      if (file === "send" && calls(text, "send")) list.push("send");
      return list.length ? [`from support.${file} import ${list.join(", ")}`] : [];
    }),
  ];
  return [standard, third, ours]
    .filter((g) => g.length)
    .map((g) => g.join("\n"))
    .join("\n\n");
}
