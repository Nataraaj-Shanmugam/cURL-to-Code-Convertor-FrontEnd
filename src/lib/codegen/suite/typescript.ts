/** A suite as a Playwright TypeScript project: spec files, a support folder, and a config with the shared set-up. */
import type { CaseRow, CaseValue, Check } from "@/types/design";
import { pointerKey } from "../bodyText";
import type { SecretPart, Val } from "../model";
import { literal, numbersFitDouble } from "../targets/common";
import { tsKey, tsString } from "../targets/playwrightTs";
import type { TargetFile } from "../targets/info";
import { isNumber, parseJsonExact, BodyObject, type BodyValue } from "../values";
import { plainName } from "../places";
import { dataFile, envFiles, flagsOf, ignoreFile, readme, workflowFile } from "./files";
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
} from "./plan";
import { withFlags } from "./support";
import casesTs from "./support/ts/cases.ts.txt?raw";
import curlTs from "./support/ts/curl.ts.txt?raw";
import customTs from "./support/ts/custom.ts.txt?raw";
import envTs from "./support/ts/env.ts.txt?raw";
import hideSecretsTs from "./support/ts/hide-secrets.ts.txt?raw";
import jsonTs from "./support/ts/json.ts.txt?raw";
import schemaTs from "./support/ts/schema.ts.txt?raw";
import takeTs from "./support/ts/take.ts.txt?raw";
import testTs from "./support/ts/test.ts.txt?raw";
import uniqueTs from "./support/ts/unique.ts.txt?raw";
import waitTs from "./support/ts/wait.ts.txt?raw";

const I = "  ";

const pad = (lines: readonly string[], by: string): string[] =>
  lines.flatMap((l) => l.split("\n")).map((l) => (l ? by + l : l));
const oneLine = (text: string) => text.replace(/[\r\n\u2028\u2029]+/g, " ").trim();
const kebab = (name: string) =>
  name
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase() || "api";
const upper = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);

const RESERVED = new Set(
  (
    "break case catch class const continue debugger default delete do else enum export extends false finally for " +
    "function if import in instanceof new null return super switch this throw true try typeof var void while with " +
    "yield let static await async of c send cleanUp test expect env setting settingNumber unique answer body sent " +
    "exact parseJson textOf at typeAt take row secret takeText takeWhere waitUntil sameJson mask maskAnswer " +
    "basic base credentials cookieCredentials queryCredentials files loadCases read parts jsonText formText xmlText " +
    "xmlPart sign values request playwright browser context page"
  ).split(" ")
);

class Locals {
  private readonly used: Set<string>;
  constructor(taken: Iterable<string> = []) {
    this.used = new Set([...RESERVED, ...taken]);
  }
  take(name: string): string {
    let out = name;
    for (let n = 2; this.used.has(out); n++) out = `${name}${n}`;
    this.used.add(out);
    return out;
  }
}

interface Written {
  before: string[];
  /** The call of send() without its semicolon. */
  expression: string;
  /** Variables of values outside the body that a check compares, by place. */
  sent: Map<string, string>;
}

const VALUES = { string: tsString, key: tsKey, null: "null", bool: String, step: I };

export function emitTypeScript(plan: SuitePlan): { files: TargetFile[]; warnings: string[] } {
  const { settings, suite } = plan;
  const framework = settings.setup === "framework" ? suite.framework : null;
  const warnings: string[] = [];
  const flags = new Set(flagsOf(plan));
  let captures = new Map<string, { name: string; text: boolean }>();
  // The host most requests use is the one of playwright.config.ts.
  const base = plan.connections[0] ?? null;
  const needsHost = !framework?.setsBaseUrl;
  const folder = framework?.location.trim().replace(/^\.?\/+|\/+$/g, "") || "tests";
  // In a project of its own support/ stands beside tests/; in the user's project everything stays in one folder.
  const up = framework
    ? "."
    : folder
        .split("/")
        .map(() => "..")
        .join("/");
  const root = framework ? `${folder}/` : "";

  // ── values ──

  const part = (p: SecretPart, as: "text" | "json"): string => {
    const from = p.from;
    if (!from) return `env(${tsString(p.env)})`;
    if (from.kind === "setting") {
      const call = as === "json" && /^-?\d/.test(p.value) ? "settingNumber" : "setting";
      return `${call}(${tsString(p.env)}${from.required ? "" : `, ${tsString(p.value)}`})`;
    }
    if (from.kind === "capture") {
      const held = captures.get(from.name)!;
      return held.text || as === "json" ? held.name : `textOf(${held.name})`;
    }
    switch (from.make) {
      case "email":
        return `unique.email(${from.length ?? ""})`;
      case "text":
        return `unique.text(${tsString(from.prefix ?? "test-")}, ${from.length ?? 40})`;
      case "digits":
        return `unique.digits(${from.length ?? 10})`;
      case "uuid":
        return "unique.uuid()";
      case "now":
        return "unique.now()";
      case "epoch":
        return "unique.epoch()";
      case "seconds":
        return "unique.seconds()";
      case "date":
        return "unique.day(0)";
      case "days":
        return `unique.day(${from.days ?? 1})`;
    }
  };

  const val = (v: Val): string =>
    v
      .filter((p) => p !== "")
      .map((p) => (typeof p === "string" ? tsString(p) : part(p, "text")))
      .join(" + ") || '""';

  /** A value that stands for a whole JSON value: a number keeps its digits, a value of an answer its type. */
  const rawVal = (v: Val): string => {
    const [only] = v;
    if (v.length === 1 && only && typeof only !== "string") {
      if (only.from?.kind === "capture") {
        const held = captures.get(only.from.name)!;
        return held.text ? `parseJson(${held.name})` : held.name;
      }
      if (only.from?.kind === "unique" || (only.from && /^-?\d/.test(only.value)))
        return `exact(${part(only, "json")})`;
    }
    return `parseJson(${val(v)})`;
  };

  const pieces = (list: readonly XmlPiece[], row: boolean): string =>
    list
      .map((p) => {
        if (typeof p === "string") return tsString(p);
        if ("place" in p)
          return `xmlPart(${row ? "c" : "undefined"}, ${tsString(p.place)}, ${tsString(p.before)}, ${p.inner.length ? pieces(p.inner, row) : '""'}, ${tsString(p.after)})`;
        return p.encoding === "raw" ? val(p.value) : `${p.encoding}Text(${val(p.value)})`;
      })
      .join(" + ") || '""';

  /** Any JSON value as a literal; a number that JavaScript would change as exact("…"). */
  const written = (value: BodyValue, holes?: ReadonlyMap<string, string>): string => {
    const marks = new Map(holes);
    if (!numbersFitDouble(value) || /\.\d*0$|[eE]/.test(numbersOf(value)))
      exactNumbers(value, "", marks);
    return literal(value, "", VALUES, marks);
  };

  const jsonValue = (text: string): string => written(parseJsonExact(text));

  const caseValue = (value: CaseValue, place: string): string => {
    if ("repeat" in value) return `${tsString(value.repeat)}.repeat(${value.count})`;
    if ("file" in value) return tsString(value.file);
    if (!("json" in value)) return "null";
    if (!place.startsWith("/") && place !== "")
      return tsString(value.json.startsWith('"') ? (JSON.parse(value.json) as string) : value.json);
    return jsonValue(value.json).replace(/\n\s*/g, " ");
  };

  const rowLine = (row: CaseRow): string => {
    const set = row.set.filter(({ value }) => !("absent" in value));
    const remove = row.set.filter(({ value }) => "absent" in value);
    const fields = [
      `name: ${tsString(row.name)}`,
      set.length &&
        `set: { ${set
          .map(({ place, value }) =>
            "secret" in value
              ? `${tsString(place)}: () => ${value.before ? `${tsString(value.before)} + ` : ""}env(${tsString(value.secret)})`
              : `${tsString(place)}: ${caseValue(value, place)}`
          )
          .join(", ")} }`,
      remove.length && `remove: [${remove.map((r) => tsString(r.place)).join(", ")}]`,
      row.expected && `expected: [${row.expected.join(", ")}]`,
      row.contains && `contains: ${tsString(row.contains)}`,
    ].filter(Boolean);
    return `{ ${fields.join(", ")} }`;
  };

  // ── one request ──

  const entries = (
    name: string,
    kind: string,
    list: readonly Entry[],
    spread: string | null,
    sent: Map<string, string>
  ): string[] => {
    if (!list.length) return spread ? [`${name}: ${spread},`] : [];
    const inner = [
      ...(spread ? [`...${spread}`] : []),
      ...list.map(
        (e) =>
          `${tsKey(e.key)}: ${sent.get(`${kind} ${e.key}`) ?? val(e.value)}${e.todo ? " /* TODO: the real value */" : ""}`
      ),
    ];
    const line = `${name}: { ${inner.join(", ")} },`;
    return line.length <= 96 ? [line] : [`${name}: {`, ...inner.map((l) => `${I}${l},`), "},"];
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
          ["form", form],
        ] as const
      ).flatMap(([kind, list]) => list.map((e) => [`${kind} ${e.key}`, e] as const))
    );
    // A value made for this run is made once, here, when a check compares it with the answer.
    for (const check of r.checks) {
      if (check.kind !== "sent" || /^(\/|$)/.test(check.place) || sent.has(check.place)) continue;
      const entry = places.get(check.place);
      if (!entry) continue;
      const name = locals.take(
        `sent${upper(plainName(entry.key).replace(/[^A-Za-z0-9]/g, "") || "Value")}`
      );
      before.push(`const ${name} = ${val(entry.value)};`);
      sent.set(check.place, name);
    }
    const c = framework?.addsCredentials ? null : r.credentials;
    const call = (group: { name: string } | null | undefined) => (group ? `${group.name}()` : null);
    const lines = [
      `method: ${tsString(r.method)},`,
      `path: ${tsString(r.path)},`,
      ...(r.connection === base && !framework
        ? []
        : needsHost
          ? [`connection: ${r.connection.name}(),`]
          : []),
      ...entries("pathValues", "path", r.pathValues, null, sent),
      ...entries("query", "query", r.query, call(c?.query), sent),
      ...entries("headers", "header", r.headers, call(c?.headers), sent),
      ...entries("cookies", "cookie", r.cookies, call(c?.cookies), sent),
    ];
    if (b.kind === "json") {
      const holes = new Map(
        [...b.holes].map(([at, hole]) => [
          at,
          hole.encoding === "raw" ? rawVal(hole.value) : val(hole.value),
        ])
      );
      lines.push(`json: ${written(b.value, holes)},`);
    } else if (b.kind === "text" || b.kind === "xml") lines.push(`body: ${pieces(b.pieces, row)},`);
    else if (b.kind === "form") lines.push(...entries("form", "form", form, null, sent));
    else if (b.kind === "file")
      lines.push(
        b.pieces.length === 1
          ? `body: readFileSync(${tsString(b.pieces[0]!.text)}),`
          : `body: ${b.pieces.map((p) => (p.file ? `readFileSync(${tsString(p.text)}, "utf8")` : tsString(p.text))).join(" + ")},`
      );
    else if (b.kind === "parts") {
      if (b.parts.some((p) => "value" in p && p.mime))
        warnings.push(
          `${r.title}: Playwright sends multipart text fields without a Content-Type, so the ;type= of a -F text field is left out.`
        );
      lines.push(
        "multipart: {",
        ...b.parts.map((p) =>
          "value" in p
            ? `${I}${tsKey(p.key)}: ${val(p.value)},`
            : `${I}${tsKey(p.key)}: { file: ${tsString(p.path)}, type: ${tsString(p.mime)} },`
        ),
        "},"
      );
    }
    const wait = r.connection.maxMs || r.connection.connectMs;
    if (wait && !framework) lines.push(`timeout: ${wait},`);
    if (r.connection.redirects !== 0) lines.push(`maxRedirects: ${r.connection.redirects ?? 50},`);
    if (r.signed) lines.push("signed: true,");
    if (r.auth)
      warnings.push(
        `${r.title}: ${r.auth.type} sign-in is not in the generated test, which Playwright doesn't do by itself. Send an Authorization header you got another way.`
      );
    const end = row ? "}, c)" : "})";
    const one = `await ${sender}({ ${lines.join(" ").replace(/,$/, "")} ${end}`;
    // The row can change or leave out what a check compares with.
    if (row)
      for (const [place, name] of sent) sent.set(place, `textFor(${tsString(place)}, ${name}, c)`);
    return {
      before,
      expression:
        one.length <= 96 && !one.includes("\n")
          ? one
          : `await ${sender}({\n${pad(lines, I).join("\n")}\n${end}`,
      sent,
    };
  }

  // ── checks ──

  function verify(r: PlannedRequest, answer: string, w: Written, rows: Rows | null): string[] {
    const out: string[] = [];
    const statuses = rows?.expected ?? r.status;
    if (settings.assertStatus)
      out.push(
        rows
          ? `expect(c.expected ?? [${statuses.join(", ")}], ${tsString("status")}).toContain(${answer}.status);`
          : statuses.length > 1
            ? `expect([${statuses.join(", ")}], "status").toContain(${answer}.status);`
            : `expect(${answer}.status, "status").toBe(${statuses[0]});`
      );
    if (rows && rows === r.rejected) {
      if (rows.rows.some((x) => x.contains))
        out.push(`expect(maskAnswer(${answer}.text)).toContain(c.contains ?? "");`);
      return out;
    }
    const json = r.checks.some((c) => "path" in c || c.kind === "noErrors");
    const lines = r.checks.flatMap((c) => checkLine(c, r, answer, w));
    if (json && lines.length) out.push(`const body = ${answer}.json();`);
    out.push(...lines);
    return out;
  }

  const TYPES = { text: "text", number: "number", bool: "bool", object: "object", list: "list" };

  function checkLine(check: Check, r: PlannedRequest, answer: string, w: Written): string[] {
    const soft = (actual: string, label: string, rest: string) => [
      `expect.soft(${actual}, ${tsString(label)}).${rest};`,
    ];
    const path = "path" in check ? check.path : "";
    const at = tsString(path);
    const label = path || "the answer";
    switch (check.kind) {
      case "there":
        return soft(`typeAt(body, ${at})`, label, 'not.toBe("missing")');
      case "absent":
        return soft(`typeAt(body, ${at})`, label, 'toBe("missing")');
      case "type":
        return check.optional
          ? [
              `expect.soft([${tsString(TYPES[check.type])}, "missing"], ${tsString(label)}).toContain(typeAt(body, ${at}));`,
            ]
          : soft(`typeAt(body, ${at})`, label, `toBe(${tsString(TYPES[check.type])})`);
      case "sent": {
        if (!/^(\/|$)/.test(check.place)) {
          const value = w.sent.get(check.place);
          return value ? soft(`textAt(body, ${at})`, label, `toBe(masked(${value}))`) : [];
        }
        if (r.body.kind !== "json") return [];
        const line = soft(
          `at(body, ${at})`,
          label,
          `toEqual(at(${answer}.sent, ${tsString(check.place)}))`
        );
        // A row that leaves the field out sent nothing to compare with.
        return mayBeLeftOut(r, check.place)
          ? [
              `if (typeAt(${answer}.sent, ${tsString(check.place)}) !== "missing")`,
              `${I}${line[0]}`,
            ]
          : line;
      }
      case "equals": {
        const value = jsonValue(check.value);
        const plain = /^("|true$|false$|null$)/.test(value);
        return soft(
          `at(body, ${at})`,
          label,
          plain ? `toBe(${value})` : `toEqual(comparable(${value}))`
        );
      }
      case "oneOf":
        return soft(
          `[${check.values.map((v) => jsonValue(v)).join(", ")}].map(comparable)`,
          label,
          `toContainEqual(at(body, ${at}))`
        );
      case "format":
        return soft(
          `textAt(body, ${at}) ?? "missing"`,
          label,
          `toMatch(formats${check.format.includes("-") ? `[${tsString(check.format)}]` : `.${check.format}`})`
        );
      case "above":
      case "below":
        return soft(
          `compared(body, ${at}, ${tsString(check.value)})`,
          `${label} and ${check.value}`,
          `toBe(${tsString(check.kind)})`
        );
      case "length":
        return soft(`at(body, ${at})`, label, `toHaveLength(${check.value})`);
      case "every":
        return soft(
          `itemsWithout(${tsString(TYPES[check.type])}, body, ${at}${check.item ? `, ${tsString(check.item)}` : ""})`,
          `every item of ${label}`,
          "toEqual([])"
        );
      case "contains":
        return soft(
          `maskAnswer(${answer}.text)`,
          "the answer",
          `toContain(${tsString(check.text)})`
        );
      case "header": {
        const type = /^content-type$/i.test(check.name) && !check.value.includes(";");
        return soft(
          `${answer}.header(${tsString(check.name)})?.toLowerCase()`,
          `header ${check.name}`,
          type
            ? `toContain(${tsString(check.value.toLowerCase())})`
            : `toBe(${tsString(check.value.toLowerCase())})`
        );
      }
      case "noErrors":
        return soft(`at(body, "/errors") ?? []`, "errors", "toEqual([])");
      case "empty":
        return soft(`maskAnswer(${answer}.text).trim()`, "the answer", 'toBe("")');
      case "time":
        return soft(`${answer}.milliseconds`, "milliseconds", `toBeLessThan(${check.ms})`);
      case "schema":
        return soft(
          `schemaProblems(${tsString(`${root}schemas/${r.schemas[check.status]}`)}, ${answer}.text)`,
          "the whole answer",
          "toEqual([])"
        );
      default:
        return [];
    }
  }

  // ── requests as tests ──

  const tagOption = (tags: readonly string[]): string => {
    const list = [...new Set(tags.filter(Boolean))].map((t) =>
      tsString(`@${t.trim().replace(/[\s@]+/g, "-")}`)
    );
    return list.length ? `{ tag: ${list.length === 1 ? list[0] : `[${list.join(", ")}]`} }, ` : "";
  };

  const rowsConst = (name: string, list: Rows): string[] => [
    `const ${name}: Case[] = [`,
    ...list.rows.map((row) => `${I}${rowLine(row)},`),
    "];",
  ];

  const assign = (variable: string, w: Written): string[] => [
    ...w.before,
    `const ${variable} = ${w.expression};`,
  ];

  const notes = (r: PlannedRequest): string[] =>
    r.notes.flatMap((n) => [
      `// ${oneLine(n.title)}`,
      ...n.text.split("\n").map((l) => `//     ${l.replace(/[\r\u2028\u2029]/g, " ")}`.trimEnd()),
    ]);

  const sender = "send";

  function requestTests(r: PlannedRequest): string[] {
    captures = new Map();
    const out: string[] = [];
    const both = !!r.accepted && !!r.rejected;
    if (r.dataFile)
      out.push(`const ${r.name}Rows = loadCases(${tsString(`${root}data/${r.dataFile}`)});`, "");
    let shared: Written | null = null;
    const after: string[] = [];
    if (both) {
      // Both tables send the same request, so it is written once.
      const w = write(r, true, new Locals());
      const params = w.before.map((l) => /^const (\w+)/.exec(l)![1]!);
      const send = `send${upper(r.name)}`;
      after.push(
        "",
        `const ${send} = (${[`send: Send`, "c: Case", ...params.map((p) => `${p}: string`)].join(", ")}) =>`,
        ...pad(
          [
            `${w.expression.replace(/^await /, "").replace(new RegExp(`^${sender.replace(/\W/g, "\\$&")}\\(`), "send(")};`,
          ],
          I
        )
      );
      shared = { ...w, expression: `await ${send}(${[sender, "c", ...params].join(", ")})` };
    }
    const body = (list: Rows | null): string[] => {
      const w = shared ?? write(r, !!list, new Locals());
      return [...assign("answer", w), ...verify(r, "answer", w, list)];
    };
    const table = (list: Rows, group: "accepted" | "rejected", title: string, tags: string[]) => {
      const name = r.dataFile
        ? `${r.name}Rows.${group}`
        : `${r.name}${group === "accepted" ? "Rows" : "Rejected"}`;
      if (!r.dataFile) out.push(...rowsConst(name, list), "");
      out.push(
        `test.describe(${tsString(title)}, () => {`,
        `${I}for (const c of ${name})`,
        `${I}${I}test(c.name, ${tagOption(tags)}async ({ ${sender} }) => {`,
        ...pad(body(list), I + I + I),
        `${I}${I}});`,
        "});"
      );
    };
    out.push(`// ${oneLine(r.title)}`, ...notes(r));
    if (r.accepted) table(r.accepted, "accepted", r.name, r.tags);
    else
      out.push(
        `test(${tsString(r.name)}, ${tagOption(r.tags)}async ({ ${sender} }) => {`,
        ...pad(body(null), I),
        "});"
      );
    if (r.rejected) {
      out.push("");
      table(r.rejected, "rejected", `${r.name} rejects`, [...r.tags, "rejected"]);
    }
    out.push(...after);
    return out;
  }

  // ── flows ──

  function captureLines(
    step: PlannedStep,
    answer: string,
    outer: ReadonlyMap<string, string>,
    locals: Locals
  ): string[] {
    return step.captures.map((capture) => {
      const text = takeExpression(capture, step.title, answer);
      const isText = !!capture.secret || capture.text;
      const value = capture.secret
        ? `secret(${tsString(capture.secret)}, ${capture.text ? text : `textOf(${text})`})`
        : text;
      const held = outer.get(capture.name);
      const name = held ?? locals.take(capture.name);
      captures.set(capture.name, { name, text: isText });
      return held ? `${held} = ${value};` : `const ${name} = ${value};`;
    });
  }

  function takeExpression({ link }: Capture, step: string, answer: string): string {
    const s = link.source;
    const from = `${tsString(step)}, ${answer}`;
    if (s.kind !== "body")
      return `takeText(${from}, ${tsString(`${s.name} ${s.kind}`)}, ${answer}.${s.kind}(${tsString(s.name)}))`;
    return s.item
      ? `takeWhere(${from}, ${tsString(s.path)}, ${tsString(s.item.field)}, ${jsonValue(s.item.value)}, ${tsString(s.item.then)})`
      : `take(${from}, ${tsString(s.path)})`;
  }

  function flowSteps(
    flow: PlannedFlow,
    /** Variables of the sign-in, which the steps read. */
    outer: ReadonlyMap<string, string>,
    cased: Rows | null,
    last?: PlannedStep
  ): string[] {
    const out: string[] = [];
    const locals = new Locals(outer.values());
    const until = last ? flow.steps.indexOf(last) : flow.steps.length;
    flow.steps.forEach((step, i) => {
      if (i > until) return;
      const row = step === flow.cased && !!cased;
      const variable = locals.take(step.name);
      const w = write(step.request, row, locals);
      if (out.length) out.push("");
      out.push(`// ${oneLine(step.title)}`);
      // Each step checks its own answer, so `body` is a name of its own block.
      const checks = (list: string[]) =>
        list.some((l) => l.startsWith("const body")) ? ["{", ...pad(list, I), "}"] : list;
      if (step.kind === "cleanUp") {
        out.push(
          "cleanUp(async () => {",
          ...pad([...assign(variable, w), ...verify(step.request, variable, w, null)], I),
          "});"
        );
        return;
      }
      if (step.kind === "wait") {
        const { path, value, everySeconds, upToSeconds } = step.wait!;
        out.push(
          ...w.before,
          `const ${variable} = await waitUntil(`,
          ...pad(
            [
              `${tsString(`${step.title}: ${path} to be ${value}`)},`,
              `{ upToSeconds: ${upToSeconds}, everySeconds: ${everySeconds} },`,
              `() => ${w.expression.replace(/^await /, "")},`,
              `(answer) => sameJson(at(answer.json(), ${tsString(path)}), ${jsonValue(value)})`,
            ],
            I
          ),
          ");"
        );
      } else out.push(...assign(variable, w));
      out.push(...checks(verify(step.request, variable, w, row ? cased : null)));
      if (step !== last) out.push(...captureLines(step, variable, new Map(), locals));
    });
    return out;
  }

  function flowTests(flow: PlannedFlow): string[] {
    captures = new Map();
    const out: string[] = [];
    const inner: string[] = [];
    const held = new Map<string, string>();
    const names = new Locals();
    for (const step of flow.signIn)
      for (const c of step.captures) {
        const name = names.take(c.name);
        held.set(c.name, name);
        inner.push(`let ${name}: ${c.secret || c.text ? "string" : "Json"};`);
      }
    if (flow.signIn.length) {
      const locals = new Locals(held.values());
      const lines: string[] = [];
      for (const step of flow.signIn) {
        const variable = locals.take(step.name);
        const w = write(step.request, false, locals);
        const checks = verify(step.request, variable, w, null);
        lines.push(
          `// ${oneLine(step.title)}`,
          ...assign(variable, w),
          ...(checks.some((l) => l.startsWith("const body"))
            ? ["{", ...pad(checks, I), "}"]
            : checks),
          ...captureLines(step, variable, held, locals)
        );
      }
      inner.push(
        "",
        "// Signs in once for every test of this file.",
        `test.beforeAll(async ({ ${sender} }) => {`,
        ...pad(lines, I),
        "});",
        ""
      );
    }
    const signedIn = new Map(captures);
    const cased = flow.cased?.request ?? null;
    const tags = [...settings.tags, ...flow.tags];
    const fixtures = (last?: PlannedStep) =>
      flow.steps.some((s, i) => s.kind === "cleanUp" && (!last || i <= flow.steps.indexOf(last)))
        ? `{ ${sender}, cleanUp }`
        : `{ ${sender} }`;
    const test = (rows: Rows | null, title: string, all: string[], last?: PlannedStep) => {
      captures = new Map(signedIn);
      const lines = flowSteps(flow, held, rows, last);
      const r = cased!;
      if (!rows) {
        inner.push(
          `test(${tsString(title)}, ${tagOption(all)}async (${fixtures(last)}) => {`,
          ...pad(lines, I),
          "});"
        );
        return;
      }
      const group = last ? "rejected" : "accepted";
      const name = r.dataFile ? `${r.name}Rows.${group}` : `${r.name}${last ? "Rejected" : "Rows"}`;
      if (r.dataFile) {
        if (!out.length)
          out.push(
            `const ${r.name}Rows = loadCases(${tsString(`${root}data/${r.dataFile}`)});`,
            ""
          );
      } else out.push(...rowsConst(name, rows), "");
      inner.push(
        `for (const c of ${name})`,
        `${I}test(\`${title.replace(/[`\\$]/g, "\\$&")}: \${c.name}\`, ${tagOption(all)}async (${fixtures(last)}) => {`,
        ...pad(lines, I + I),
        `${I}});`
      );
    };
    test(cased?.accepted ?? null, flow.title, tags);
    if (cased?.rejected) {
      inner.push("");
      test(cased.rejected, `${flow.title}, rejected`, [...tags, "rejected"], flow.cased!);
    }
    return [...out, `test.describe(${tsString(flow.title)}, () => {`, ...pad(inner, I), "});"];
  }

  // ── files ──

  const specFile = (name: string, blocks: string[][], tab: string): TargetFile => {
    const code = blocks.map((b) => b.join("\n")).join("\n\n");
    return {
      tab,
      label: `${name}.spec.ts`,
      name: `${name}.spec.ts`,
      path: `${folder}/${name}.spec.ts`,
      language: "typescript",
      content: `${[...importsOf(code, `${up}/support`, plan)].join("\n")}\n\n${code}\n`,
    };
  };

  const specs: Array<{ name: string; blocks: string[][] }> = [];
  if (plan.requests.length) {
    if (settings.layout === "perRequest")
      for (const r of plan.requests) specs.push({ name: kebab(r.name), blocks: [requestTests(r)] });
    else
      specs.push({
        name: kebab(settings.className || "api").replace(/-tests?$/, ""),
        blocks: plan.requests.map(requestTests),
      });
  }
  for (const flow of plan.flows)
    specs.push({ name: `${kebab(flow.name)}-flow`, blocks: [flowTests(flow)] });
  const used = new Set<string>();
  const files = specs.map(({ name, blocks }, i) => {
    let out = name;
    for (let n = 2; used.has(out); n++) out = `${name}-${n}`;
    used.add(out);
    return specFile(out, blocks, i ? `test-${i + 1}` : "test");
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

  const host = (c: Connection): string =>
    `setting(${tsString(c.setting)}${c.required ? "" : `, ${tsString(c.baseUrl)}`})`;

  const connectionOptions = (c: Connection): string[] => [
    ...(c.insecure
      ? ["ignoreHTTPSErrors: true, // -k: use it against test environments only"]
      : []),
    ...(c.proxy
      ? [
          `proxy: { server: ${tsString(`${c.proxy.scheme}://${c.proxy.host}:${c.proxy.port}`)}${c.proxy.user === null ? "" : `, username: ${tsString(c.proxy.user)}, password: ${val(c.proxy.password ?? [""])}`} },`,
        ]
      : []),
    ...(c.certificate?.cert
      ? [
          "clientCertificates: [",
          `${I}{`,
          `${I}${I}origin: new URL(${host(c)}).origin,`,
          ...(c.certificate.p12
            ? [
                `${I}${I}pfxPath: setting("CLIENT_CERT${c.certificateSuffix}", ${tsString(c.certificate.cert)}),`,
              ]
            : [
                `${I}${I}certPath: setting("CLIENT_CERT${c.certificateSuffix}", ${tsString(c.certificate.cert)}),`,
                `${I}${I}keyPath: setting("CLIENT_KEY${c.certificateSuffix}", ${tsString(c.certificate.key ?? c.certificate.cert)}),`,
              ]),
          ...(c.certificate.password
            ? [`${I}${I}passphrase: ${val(c.certificate.password)},`]
            : []),
          `${I}},`,
          "],",
        ]
      : []),
  ];
  const headerLines = (name: string, list: readonly Entry[]) =>
    list.length
      ? [`${name}: { ${list.map((e) => `${tsKey(e.key)}: ${val(e.value)}`).join(", ")} },`]
      : [];

  const api: string[] = [];
  const kinds = {
    headers:
      "The headers that sign a request in. Kept apart from the set-up, so a test can leave them out.",
    query: "The keys that go in the address.",
    cookies: "The cookies that sign a request in.",
  };
  if (!framework?.addsCredentials)
    for (const g of plan.credentials) {
      const list = [
        ...g.entries.map((e) => `${tsKey(e.key)}: ${val(e.value)},`),
        ...(g.basic
          ? [`Authorization: basic(${val(g.basic.user)}, ${val(g.basic.password)}),`]
          : []),
      ];
      api.push(
        "",
        `/** ${kinds[g.kind]} */`,
        `export const ${g.name} = () => ({`,
        ...pad(list, I),
        "});"
      );
    }
  for (const c of plan.connections) {
    if (framework ? !needsHost : c === base) continue;
    if (framework) {
      if (!api.some((l) => l.includes(`const ${c.name} =`)))
        api.push(
          "",
          `/** Where the requests to ${c.setting} go. */`,
          `export const ${c.name} = (): Connection => ({ baseURL: ${host(c)} });`
        );
      continue;
    }
    api.push(
      "",
      `/** Requests to ${c.setting} that need another connection than the one of playwright.config.ts. */`,
      `export const ${c.name} = (): Connection => (${c.name}Connection ??= {`,
      ...pad(
        [
          `baseURL: ${host(c)},`,
          ...headerLines("headers", c.headers),
          ...headerLines("query", c.query),
          ...connectionOptions(c),
        ],
        I
      ),
      "});",
      `let ${c.name}Connection: Connection | undefined;`
    );
  }
  const sharedQuery = base?.query ?? [];
  if (sharedQuery.length) flags.add("sharedQuery");
  const apiCode = api.join("\n");
  const fromEnv = ["basic", "env", "setting", "settingNumber"].filter((n) =>
    new RegExp(`(?<![.\\w])${n}\\(`).test(apiCode)
  );
  const tests = files.map((f) => f.content).join("\n");
  const hidden = new Set(
    plan.flows.flatMap((f) =>
      [...f.signIn, ...f.steps].flatMap((s) =>
        s.captures.filter((c) => c.secret).map((c) => c.name)
      )
    )
  );
  const secretPath = (r: PlannedRequest) =>
    r.pathValues.some(({ value }) =>
      value.some(
        (p) =>
          typeof p !== "string" &&
          (!p.from || (p.from.kind === "capture" && hidden.has(p.from.name)))
      )
    );
  if (allRequests(plan).some(secretPath)) flags.add("pathSecret");
  const supportFiles: Array<[string, string]> = [];
  const add = (name: string, text: string, on: unknown = true) => {
    if (on) supportFiles.push([name, text]);
  };
  if (api.length)
    add(
      "api",
      [
        ...(fromEnv.length ? [`import { ${fromEnv.join(", ")} } from "./env";`] : []),
        ...(/\bunique\./.test(apiCode) ? ['import { unique } from "./unique";'] : []),
        ...(/\bConnection\b/.test(apiCode) ? ['import type { Connection } from "./test";'] : []),
        apiCode,
        "",
      ].join("\n")
    );
  add("cases", casesTs);
  add("curl", curlTs);
  add(
    "custom",
    customTs.replace("SIGNED_HEADERS", plan.signedHeaders.join(", ")),
    flags.has("signed")
  );
  add("env", envTs);
  add("hide-secrets", hideSecretsTs);
  add("json", jsonTs);
  add("schema", schemaTs, flags.has("schema"));
  add("take", takeTs, /\btake(Where|Text)?\(/.test(tests));
  const theirs = framework?.fixtures.trim() || "@playwright/test";
  const client = framework?.client.trim() || "request";
  if (framework) flags.add("own");
  add(
    "test",
    testTs
      // The path is written as a test file would write it, and support/ is one folder further down.
      .replace(
        /OWN_FIXTURES/g,
        theirs.startsWith(".") ? `../${theirs}`.replace("/./", "/") : theirs
      )
      .replace("OWN_CLIENT", client === "requests" ? "requests" : `${client}, requests`)
      .replace("OWN_NAME", client)
      .replace(
        "SHARED_QUERY",
        sharedQuery.map((e) => `${tsKey(e.key)}: ${val(e.value)}`).join(", ")
      )
  );
  add("unique", uniqueTs, /\bunique\./.test(`${tests}${apiCode}`));
  add("wait", waitTs, /\bwaitUntil\(/.test(tests));
  files.push(
    ...supportFiles.map(([name, text]): TargetFile => ({
      tab: `support-${name}`,
      label: `support/${name}.ts`,
      name: `${name}.ts`,
      path: `${root}support/${name}.ts`,
      language: "typescript",
      content: withFlags(text, flags),
      ...(name === "custom" && {
        hint: "Yours to fill in: keep this file when you make the project again.",
      }),
    }))
  );
  files.push(...projectFiles());
  return { files, warnings: [...new Set(warnings)] };

  function projectFiles(): TargetFile[] {
    const use = [
      ...(base ? [`baseURL: ${host(base)},`] : []),
      ...headerLines("extraHTTPHeaders", base?.headers ?? []),
      ...(base ? connectionOptions(base) : []),
    ];
    const code = use.join("\n");
    const imports = ["env", "setting", "settingNumber"].filter((n) =>
      new RegExp(`(?<![.\\w])${n}\\(`).test(code)
    );
    const reporters = [
      '["./support/hide-secrets.ts"]',
      '["list"]',
      '["html", { open: "never" }]',
      '["junit", { outputFile: "test-results/junit.xml" }]',
      ...(settings.allure ? ['["allure-playwright"]'] : []),
    ];
    const config = [
      'import { defineConfig } from "@playwright/test";',
      ...(imports.length ? [`import { ${imports.join(", ")} } from "./support/env";`] : []),
      "",
      "export default defineConfig({",
      `${I}testDir: ${tsString(folder)},`,
      `${I}fullyParallel: true,`,
      `${I}// hide-secrets has to stay first: it cleans each error before the reporters after it read it. --reporter on the`,
      `${I}// command line replaces this list, and a report made that way can show the headers of a request that failed.`,
      `${I}reporter: [`,
      ...reporters.map((r) => `${I}${I}${r},`),
      `${I}],`,
      ...(use.length
        ? [`${I}// What every request has in common.`, `${I}use: {`, ...pad(use, I + I), `${I}},`]
        : []),
      "});",
      "",
    ].join("\n");
    const packages: Record<string, string> = {
      "@playwright/test": "^1.66.0",
      "@types/node": "^22.0.0",
      ...(flags.has("schema") && { ajv: "^8.17.0" }),
      ...(settings.allure && { "allure-playwright": "^3.0.0" }),
    };
    const manifest = {
      name: kebab(suite.name || settings.project.artifactId || "api-tests"),
      private: true,
      scripts: { test: "playwright test" },
      devDependencies: Object.fromEntries(
        Object.entries(packages).sort(([a], [b]) => (a < b ? -1 : 1))
      ),
    };
    const certificate: string[] = [];
    for (const { certificate: c } of plan.connections) {
      if (c?.cert)
        certificate.push(
          `- \`${c.cert}\`${c.key ? ` and \`${c.key}\`` : ""}: the client certificate`
        );
      if (c?.ca)
        certificate.push(
          "",
          `The API's certificate comes from a private authority. Tell Playwright about it: \`NODE_EXTRA_CA_CERTS=${c.ca} npx playwright test\`.`
        );
    }
    const notes = (own?: { folder: string; needs: string[] }) =>
      readme(plan, {
        install: own ? [] : ["npm install"],
        run: "npx playwright test",
        runTag: (tag) => `npx playwright test --grep @${tag}`,
        parallel: "Tests run side by side. `--workers=1` runs them one at a time.",
        report: own
          ? ""
          : `The report is in \`playwright-report\`: \`npx playwright show-report\` opens it. \`test-results/junit.xml\` is for a build server${settings.allure ? ", and `allure-results` for Allure" : ""}. No browser is downloaded or started.`,
        certificate: own ? [] : [...new Set(certificate)],
        supportFolder: `${root}support`,
        customFile: flags.has("signed") ? `${root}support/custom.ts` : null,
        ...(own && { framework: own }),
      });
    if (framework)
      return [
        notes({
          folder,
          needs: [
            `- In \`playwright.config.ts\`, \`["./${folder}/support/hide-secrets.ts"]\` as the first entry of \`reporter\`. It keeps keys and tokens out of the reports.`,
            ...(flags.has("schema")
              ? ["- The `ajv` package, version 8: `npm install -D ajv`"]
              : []),
          ],
        }),
      ];
    return [
      {
        tab: "build",
        label: "package.json",
        name: "package.json",
        path: "package.json",
        language: "json",
        content: `${JSON.stringify(manifest, null, 2)}\n`,
        hint: "Download All saves the project as a .zip: run npm install in its folder, then npx playwright test.",
      },
      {
        tab: "config",
        label: "playwright.config.ts",
        name: "playwright.config.ts",
        path: "playwright.config.ts",
        language: "typescript",
        content: config,
      },
      ...envFiles(plan),
      notes(),
      ignoreFile([
        "node_modules/",
        "test-results/",
        "playwright-report/",
        "blob-report/",
        ...(settings.allure ? ["allure-results/", "allure-report/"] : []),
      ]),
      ...(settings.workflow
        ? [
            workflowFile(plan, {
              setup: [
                "- uses: actions/setup-node@v4",
                "  with:",
                "    node-version: 22",
                "- run: npm install",
              ],
              run: 'npx playwright test ${TAG:+--grep "@$TAG"}',
              reportPath: `|\n            playwright-report\n            test-results/junit.xml${settings.allure ? "\n            allure-results" : ""}`,
            }),
          ]
        : []),
    ];
  }
}

/** Whether a row that should work leaves out `place` or something it sits in. */
const mayBeLeftOut = (r: PlannedRequest, place: string): boolean =>
  !!r.accepted?.rows.some((row) =>
    row.set.some((s) => place === s.place || place.startsWith(`${s.place}/`))
  );

/** Every number of a value as text, to see whether one needs its digits kept. */
function numbersOf(value: BodyValue): string {
  let out = "";
  const walk = (v: BodyValue) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v instanceof BodyObject) v.entries.forEach(walk);
    else if (v !== null && typeof v === "object" && String(Number(v.text)) !== v.text) out = "1.0";
  };
  walk(value);
  return out;
}

/** Marks the numbers JavaScript would write differently, by pointer. */
function exactNumbers(value: BodyValue, at: string, marks: Map<string, string>): void {
  if (Array.isArray(value)) value.forEach((v, i) => exactNumbers(v, `${at}/${i}`, marks));
  else if (value instanceof BodyObject)
    for (const [key, v] of value.entries) exactNumbers(v, `${at}/${pointerKey(key)}`, marks);
  else if (isNumber(value) && String(Number(value.text)) !== value.text && !marks.has(at))
    marks.set(at, `exact(${tsString(value.text)})`);
}

const NAMES: Array<[string, string[], string[]]> = [
  ["cases", ["loadCases", "textFor", "xmlPart"], ["Case"]],
  [
    "env",
    ["env", "formText", "jsonText", "maskAnswer", "secret", "setting", "settingNumber", "xmlText"],
    [],
  ],
  [
    "json",
    [
      "at",
      "comparable",
      "compared",
      "exact",
      "itemsWithout",
      "masked",
      "parseJson",
      "sameJson",
      "textAt",
      "textOf",
      "typeAt",
    ],
    ["Json"],
  ],
  ["schema", ["schemaProblems"], []],
  ["take", ["take", "takeText", "takeWhere"], []],
  ["wait", ["waitUntil"], []],
];

function importsOf(code: string, support: string, plan: SuitePlan): string[] {
  const text = code.replace(/"(?:\\.|[^"\\])*"/g, '""').replace(/\/\/.*$/gm, "");
  const has = (n: string) =>
    new RegExp(`(?<!\\w|(?<!\\.\\.)\\.)${n}\\(|\\.map\\(${n}\\)`).test(text);
  const out: string[] = [];
  if (/\breadFileSync\(/.test(text)) out.push('import { readFileSync } from "node:fs";');
  const own = [
    ...plan.credentials.map((c) => c.name),
    ...plan.connections.map((c) => c.name),
  ].filter(has);
  if (own.length)
    out.push(`import { ${[...new Set(own)].sort().join(", ")} } from "${support}/api";`);
  for (const [file, names, types] of NAMES) {
    const list = [
      ...names.filter(has),
      ...(file === "json" && /\bformats[.[]/.test(text) ? ["formats"] : []),
      ...types.filter((t) => new RegExp(`(: |<)${t}\\b`).test(text)).map((t) => `type ${t}`),
    ];
    if (list.length) out.push(`import { ${list.join(", ")} } from "${support}/${file}";`);
  }
  const send = /\bsend: Send\b/.test(text);
  out.push(`import { expect, test${send ? ", type Send" : ""} } from "${support}/test";`);
  if (/\bunique\./.test(text)) out.push(`import { unique } from "${support}/unique";`);
  return out;
}
