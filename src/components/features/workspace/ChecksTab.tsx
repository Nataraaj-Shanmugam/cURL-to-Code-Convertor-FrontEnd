import { useMemo, useRef, useState } from "react";
import { ClipboardPaste, FileUp, ListChecks, Plus, RotateCcw, Trash2 } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useSectionHeadingLevel } from "@/components/layout/PageHeading";
import type { ParsedCurl } from "@/types/curl";
import type { Check, JsonType, TestDesign } from "@/types/design";
import {
  LONGEST_ANSWER,
  answerLines,
  checkKey,
  checkText,
  forLinks,
  mergeSample,
  proposeChecks,
  readAnswer,
  schemaStatus,
  shapeLines,
  shapeOf,
  type Answer,
  type Proposal,
} from "@/lib/design/answer";
import { rememberAnswer } from "@/lib/design/answers";
import { newId } from "@/lib/design/importDesign";
import { readPath } from "@/lib/design/paths";
import { placePath } from "@/lib/design/places";
import { MASK } from "@/lib/utils/redaction";
import { placesOf, plural, statusOf } from "./counts";
import { useWorkspaceApi } from "./WorkspaceContext";

type NewCheck = Proposal["check"];

interface ChecksTabProps {
  parsed: ParsedCurl;
  itemId: string;
  onChange: (parsed: ParsedCurl) => void;
}

const withId = (check: NewCheck): Check => ({ ...check, id: newId("c") }) as Check;

/** What must hold about the answer: picked from one that was pasted, or written by hand. */
export default function ChecksTab({ parsed, itemId, onChange }: ChecksTabProps) {
  const { announce } = useWorkspaceApi()!;
  const design = parsed.test_design;
  const checks = useMemo(() => design?.checks ?? [], [design?.checks]);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [text, setText] = useState("");
  const [problem, setProblem] = useState("");
  const [pasting, setPasting] = useState(!design?.answer && !checks.length);
  const [adding, setAdding] = useState(false);
  const [note, setNote] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const status = statusOf(parsed);

  const save = (patch: Partial<TestDesign>) =>
    onChange({ ...parsed, test_design: { ...design, ...patch } });

  const proposals = useMemo(
    () => (answer ? proposeChecks(answer, { parsed, spec: design?.spec, status: status[0] }) : []),
    // The proposals follow the answer and the request, not each tick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [answer, parsed.data, parsed.headers, parsed.query_params, design?.spec]
  );
  const lines = useMemo(
    () => (answer ? answerLines(answer) : design?.answer ? shapeLines(design.answer) : []),
    [answer, design?.answer]
  );
  const ticked = useMemo(() => new Map(checks.map((c) => [checkKey(c), c])), [checks]);
  const onLine = useMemo(() => {
    const out = new Map<string | null, NewCheck[]>();
    const add = (path: string | null, check: NewCheck) => {
      const list = out.get(path) ?? [];
      if (!list.some((c) => checkKey(c) === checkKey(check))) out.set(path, [...list, check]);
    };
    for (const p of proposals) add(p.path, p.check);
    // Checks from before, and ones written by hand, stand on their line too.
    const paths = new Set(lines.map((l) => l.path));
    for (const { id: _id, ...check } of checks)
      add("path" in check && paths.has(check.path) ? check.path : null, check as NewCheck);
    return out;
  }, [proposals, checks, lines]);

  const read = (pasted: string) => {
    if (!pasted.trim()) return;
    if (pasted.length > LONGEST_ANSWER) {
      setProblem("The answer is longer than 5 MB. Paste its first part.");
      return;
    }
    const result = readAnswer(pasted);
    if ("problem" in result) {
      setProblem(result.problem);
      return;
    }
    const given = result.answer;
    rememberAnswer(itemId, forLinks(given));
    const before = design?.answer;
    let next: Check[];
    if (before && checks.length) {
      next = mergeSample(checks, given, before);
      const changed =
        next.filter((c) => !ticked.has(checkKey(c))).length + checks.length - next.length;
      setNote(
        changed
          ? `${plural(changed, "check")} changed so that both answers pass.`
          : "Every check holds for this answer too."
      );
    } else {
      const known = new Set(checks.map(checkKey));
      next = [
        ...checks,
        ...proposeChecks(given, { parsed, spec: design?.spec, status: status[0] })
          .filter((p) => p.ticked && !known.has(checkKey(p.check)))
          .map((p) => withId(p.check)),
      ];
      setNote("");
      announce(`${plural(next.length, "check")} ticked`);
    }
    save({
      checks: next,
      answer: shapeOf(given, before),
      ...(given.status !== null &&
        given.status < 400 &&
        !design?.status &&
        given.status !== status[0] && { status: [given.status] }),
    });
    setAnswer(given);
    setText("");
    setProblem("");
    setPasting(false);
  };

  const toggle = (check: NewCheck, on: boolean) => {
    const key = checkKey(check);
    save({ checks: on ? [...checks, withId(check)] : checks.filter((c) => checkKey(c) !== key) });
  };
  const chips = (path: string | null) => {
    const list = onLine.get(path);
    if (!list?.length) return null;
    return (
      <span className="flex flex-wrap gap-1.5">
        {list.map((check) => {
          const key = checkKey(check);
          const on = ticked.has(key);
          return (
            <label
              key={key}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs shadow-sm transition-colors ${
                on ? "border-primary/40 bg-primary/10" : "bg-background text-muted-foreground"
              }`}
            >
              <Checkbox
                checked={on}
                onCheckedChange={(c) => toggle(check, !!c)}
                aria-label={checkText(check)}
              />
              {path === null ? checkText(check) : short(check)}
            </label>
          );
        })}
      </span>
    );
  };

  return (
    <Card className="overflow-hidden sm:shadow-md">
      <CardHeader className="border-b bg-gradient-to-r from-primary/10 to-transparent pb-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <CardTitle as={useSectionHeadingLevel()} className="flex items-center gap-2 text-lg">
            <ListChecks className="h-5 w-5 text-primary" aria-hidden="true" />
            Response checks
          </CardTitle>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant={checks.length || pasting ? "outline" : "default"}
              className="gap-1.5"
              aria-expanded={pasting}
              onClick={() => setPasting((v) => !v)}
            >
              <ClipboardPaste className="h-3.5 w-3.5" aria-hidden="true" />
              {design?.answer ? "Paste another response" : "Paste a response"}
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="gap-1.5"
              aria-expanded={adding}
              onClick={() => setAdding((v) => !v)}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Add a check
            </Button>
          </div>
        </div>
        <p role="status" className="text-sm text-muted-foreground">
          {checks.length
            ? `The status is ${status.join(" or ")} and ${plural(checks.length, "check")} ${checks.length === 1 ? "holds" : "hold"}, on every row that should work.`
            : `Only the status, ${status.join(" or ")}, is checked so far. A test passes even when the answer is empty.`}
        </p>
      </CardHeader>
      <CardContent className="space-y-4 pt-5">
        {pasting && (
          <div className="space-y-2">
            <Textarea
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setProblem("");
              }}
              onPaste={(e) => {
                // A paste into the empty box is read at once.
                const pasted = e.clipboardData.getData("text/plain");
                if (!text && pasted.trim()) {
                  e.preventDefault();
                  setText(pasted);
                  read(pasted);
                }
              }}
              spellCheck={false}
              aria-label="Response"
              placeholder={
                'The body, or all that "curl -i" prints:\nHTTP/2 201\ncontent-type: application/json\n\n{"id": 1001, "status": "OPEN"}'
              }
              className="min-h-[120px] font-mono text-xs"
            />
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" onClick={() => read(text)} disabled={!text.trim()}>
                Read it
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="gap-1.5"
                onClick={() => fileRef.current?.click()}
              >
                <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
                Choose file
              </Button>
              <input
                ref={fileRef}
                type="file"
                aria-label="Choose a file with the response"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  if (file.size > LONGEST_ANSWER) setProblem("The file is larger than 5 MB.");
                  else void file.text().then(read);
                }}
              />
              <span className="text-xs text-muted-foreground">
                It is read here and never saved. Only the checks and the names of the fields stay.
              </span>
            </div>
          </div>
        )}
        {problem && (
          <Alert variant="destructive" role="alert">
            {problem}
          </Alert>
        )}
        {note && <Alert variant="success">{note}</Alert>}
        {adding && (
          <AddCheck
            parsed={parsed}
            paths={lines.map((l) => l.path)}
            onAdd={(check) => {
              if (!ticked.has(checkKey(check))) save({ checks: [...checks, withId(check)] });
              announce(`Added: ${checkText(check)}`);
            }}
          />
        )}

        {(lines.length > 0 || onLine.has(null)) && (
          <div className="overflow-hidden rounded-lg border shadow-sm">
            {onLine.has(null) && (
              <div className="border-b bg-muted/30 px-3 py-2">
                <p className="mb-1.5 text-xs font-medium">The whole answer</p>
                {chips(null)}
              </div>
            )}
            <ul aria-label="Fields of the answer" className="max-h-[32rem] overflow-y-auto">
              {lines.map((line) => (
                <li
                  key={line.path}
                  className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t px-3 py-1.5 first:border-t-0 hover:bg-accent/20"
                  style={{ paddingLeft: 12 + Math.min(line.depth, 6) * 16 }}
                >
                  <span className="min-w-[9rem] font-mono text-xs">
                    <span className="font-medium">{line.label}</span>{" "}
                    <span className="break-all text-muted-foreground">
                      {line.secret
                        ? MASK
                        : line.value !== null
                          ? line.value.length > 60
                            ? `${line.value.slice(0, 59)}…`
                            : line.value
                          : line.items !== undefined
                            ? plural(line.items, "item")
                            : WORDS[line.type]}
                    </span>
                  </span>
                  {line.type === "null" && !onLine.has(line.path) && (
                    <span className="text-xs text-muted-foreground">
                      null here: paste a fuller answer to check its type
                    </span>
                  )}
                  {chips(line.path)}
                </li>
              ))}
            </ul>
            {!answer && design?.answer && (
              <p className="border-t bg-muted/20 px-3 py-2 text-xs text-muted-foreground">
                Names and types only. Paste a response to see values.
              </p>
            )}
          </div>
        )}

        <Notes parsed={parsed} onChange={onChange} />

        {(checks.length > 0 || design?.answer) && (
          <div className="flex justify-end">
            <Button
              variant="ghost"
              size="sm"
              className="gap-1.5 text-xs text-muted-foreground"
              onClick={() => {
                const { checks: _c, answer: _a, ...rest } = design!;
                onChange({ ...parsed, test_design: rest });
                setAnswer(null);
                setNote("");
                setPasting(true);
              }}
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Start over
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

const WORDS: Record<JsonType | "null", string> = {
  text: "text",
  number: "number",
  bool: "true or false",
  object: "object",
  list: "list",
  null: "null",
};

/** A check beside its field: the name is already there. */
function short(check: NewCheck): string {
  switch (check.kind) {
    case "there":
      return "is there";
    case "absent":
      return "must not be there";
    case "type":
      return check.optional ? `${WORDS[check.type]}, if there` : `is ${WORDS[check.type]}`;
    case "sent":
      return `equals ${placePath(check.place)} sent`;
    case "equals":
    case "xmlEquals":
      return `is ${check.value}`;
    case "xmlThere":
      return "is there";
    case "oneOf":
      return `one of ${check.values.join(", ")}`;
    case "format":
      return { uuid: "UUID", date: "date", "date-time": "date and time", email: "email" }[
        check.format
      ];
    case "above":
    case "below":
      return `${check.kind} ${check.value}`;
    case "length":
      return plural(check.value, "item");
    default:
      return checkText(check);
  }
}

/** Postman scripts and other text kept as comments above the test. */
function Notes({ parsed, onChange }: { parsed: ParsedCurl; onChange: (p: ParsedCurl) => void }) {
  const notes = parsed.test_design?.notes;
  if (!notes?.length) return null;
  return (
    <details className="rounded-lg border">
      <summary className="cursor-pointer px-3 py-2 text-sm font-medium">
        {plural(notes.length, "note")} from the import, written as{" "}
        {notes.length === 1 ? "a comment" : "comments"} above the test
      </summary>
      <ul className="divide-y border-t">
        {notes.map((note, i) => (
          <li key={i} className="flex items-start gap-2 px-3 py-2">
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium">{note.title}</p>
              <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap rounded bg-muted/50 p-2 font-mono text-[11px]">
                {note.text}
              </pre>
            </div>
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-destructive hover:text-destructive"
              aria-label={`Remove the note ${note.title}`}
              onClick={() => {
                const { notes: _old, ...rest } = parsed.test_design!;
                const left = notes.filter((_, j) => j !== i);
                onChange({
                  ...parsed,
                  test_design: { ...rest, ...(left.length && { notes: left }) },
                });
              }}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </li>
        ))}
      </ul>
    </details>
  );
}

const KINDS = {
  there: "is there",
  absent: "must not be there",
  type: "has the type",
  equals: "equals",
  oneOf: "is one of",
  above: "is above",
  below: "is below",
  format: "has the format",
  length: "has this many items",
  every: "has only items with",
  sent: "equals the value sent",
  contains: "The answer contains",
  header: "A header equals",
  time: "The answer takes less than (ms)",
  noErrors: "The answer has no errors",
  empty: "The answer is empty",
  schema: "The answer has the shape in the spec",
  xmlThere: "XML element is there",
  xmlEquals: "XML element equals",
} satisfies Record<Check["kind"], string>;
type Kind = Check["kind"];
const PATHLESS: ReadonlySet<Kind> = new Set([
  "contains",
  "header",
  "time",
  "noErrors",
  "empty",
  "schema",
]);

const SELECT =
  "h-9 min-w-0 rounded-md border border-input bg-background px-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring";

/** A typed value as JSON text: 12, true and null as they are, anything else as text. */
const jsonOf = (text: string): string => {
  const plain = text.trim();
  if (/^(true|false|null|-?(0|[1-9]\d*)(\.\d+)?)$/.test(plain) || /^".*"$/s.test(plain)) {
    try {
      JSON.parse(plain);
      return plain;
    } catch {
      return JSON.stringify(text);
    }
  }
  return JSON.stringify(text);
};

function AddCheck({
  parsed,
  paths,
  onAdd,
}: {
  parsed: ParsedCurl;
  paths: string[];
  onAdd: (check: NewCheck) => void;
}) {
  const spec = parsed.test_design?.spec;
  const shape = spec?.responses && schemaStatus(spec.responses, String(statusOf(parsed)[0]));
  const [kind, setKind] = useState<Kind>("equals");
  const [path, setPath] = useState("");
  const [value, setValue] = useState("");
  const [name, setName] = useState("");
  const [type, setType] = useState<JsonType>("text");
  const [format, setFormat] = useState<"uuid" | "date" | "date-time" | "email">("uuid");
  const [place, setPlace] = useState("");
  const [problem, setProblem] = useState("");
  const sendable = placesOf(parsed).filter((p) => p.type !== "object" && p.type !== "list");
  const isXml = kind === "xmlThere" || kind === "xmlEquals";

  const make = (): NewCheck | string => {
    const at = isXml ? path.trim() : readPath(path);
    if (!PATHLESS.has(kind) && kind !== "every" && !path.trim()) return "Say which field.";
    if (isXml && !at.startsWith("/")) return "An XML path starts with /, like /order/id.";
    const number = (text: string) => /^-?\d+(\.\d+)?$/.test(text.trim());
    switch (kind) {
      case "there":
      case "absent":
        return { kind, path: at };
      case "type":
        return { kind, path: at, type };
      case "equals":
        return { kind, path: at, value: jsonOf(value) };
      case "oneOf": {
        const values = value
          .split(",")
          .map((v) => v.trim())
          .filter(Boolean);
        return values.length > 1
          ? { kind, path: at, values: values.map(jsonOf) }
          : "Enter two or more values with commas between them.";
      }
      case "above":
      case "below":
        return number(value) ? { kind, path: at, value: value.trim() } : "Enter a number.";
      case "format":
        return { kind, path: at, format };
      case "length":
        return /^\d+$/.test(value.trim())
          ? { kind, path: at, value: Number(value) }
          : "Enter how many items.";
      case "every":
        return { kind, path: at, item: readPath(name), type };
      case "sent":
        return place ? { kind, path: at, place } : "Say which value of the request.";
      case "contains":
        return value ? { kind, text: value } : "Enter the text.";
      case "header":
        return name.trim() ? { kind, name: name.trim(), value } : "Enter the header's name.";
      case "time":
        return /^[1-9]\d*$/.test(value.trim())
          ? { kind, ms: Number(value) }
          : "Enter milliseconds, like 2000.";
      case "noErrors":
      case "empty":
        return { kind };
      case "schema":
        return shape ? { kind, status: shape } : "The spec has no shape for this status.";
      case "xmlThere":
        return { kind, path: at };
      case "xmlEquals":
        return { kind, path: at, value };
    }
  };

  const add = () => {
    const check = make();
    if (typeof check === "string") return setProblem(check);
    onAdd(check);
    setProblem("");
    setValue("");
  };
  const needsValue = [
    "equals",
    "oneOf",
    "above",
    "below",
    "length",
    "contains",
    "header",
    "time",
    "xmlEquals",
  ].includes(kind);

  return (
    <form
      className="space-y-2 rounded-lg border bg-muted/30 p-3 shadow-inner"
      onSubmit={(e) => {
        e.preventDefault();
        add();
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        {!PATHLESS.has(kind) && (
          <>
            <Input
              value={path}
              onChange={(e) => {
                setPath(e.target.value);
                setProblem("");
              }}
              list="answer-paths"
              aria-label={isXml ? "XML path" : "Field of the answer"}
              placeholder={isXml ? "/order/id" : "data.items[0].id"}
              className="w-52 font-mono text-xs"
            />
            <datalist id="answer-paths">
              {paths.slice(0, 300).map((p) => (
                <option key={p} value={p.slice(1).replace(/\//g, ".")} />
              ))}
            </datalist>
          </>
        )}
        <select
          className={SELECT}
          value={kind}
          aria-label="What to check"
          onChange={(e) => {
            setKind(e.target.value as Kind);
            setName("");
            setProblem("");
          }}
        >
          <optgroup label="A field">
            {(Object.keys(KINDS) as Kind[])
              .filter((k) => !PATHLESS.has(k) && !k.startsWith("xml"))
              .map((k) => (
                <option key={k} value={k}>
                  {KINDS[k]}
                </option>
              ))}
          </optgroup>
          <optgroup label="The whole answer">
            {(Object.keys(KINDS) as Kind[])
              .filter((k) => PATHLESS.has(k) && (k !== "schema" || shape))
              .map((k) => (
                <option key={k} value={k}>
                  {KINDS[k]}
                </option>
              ))}
          </optgroup>
          <optgroup label="XML">
            <option value="xmlThere">{KINDS.xmlThere}</option>
            <option value="xmlEquals">{KINDS.xmlEquals}</option>
          </optgroup>
        </select>
        {(kind === "header" || kind === "every") && (
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            aria-label={kind === "header" ? "Header name" : "Field inside each item"}
            placeholder={kind === "header" ? "Content-Type" : "id (empty for the item itself)"}
            className="w-44 font-mono text-xs"
          />
        )}
        {(kind === "type" || kind === "every") && (
          <select
            className={SELECT}
            value={type}
            aria-label="Type"
            onChange={(e) => setType(e.target.value as JsonType)}
          >
            {(["text", "number", "bool", "object", "list"] as const).map((t) => (
              <option key={t} value={t}>
                {WORDS[t]}
              </option>
            ))}
          </select>
        )}
        {kind === "format" && (
          <select
            className={SELECT}
            value={format}
            aria-label="Format"
            onChange={(e) => setFormat(e.target.value as typeof format)}
          >
            <option value="uuid">UUID</option>
            <option value="date">date</option>
            <option value="date-time">date and time</option>
            <option value="email">email address</option>
          </select>
        )}
        {kind === "sent" && (
          <select
            className={`${SELECT} max-w-[16rem] font-mono text-xs`}
            value={place}
            aria-label="Value of the request"
            onChange={(e) => setPlace(e.target.value)}
          >
            <option value="">Pick a value</option>
            {sendable.map((p) => (
              <option key={p.place} value={p.place}>
                {placePath(p.place)}
              </option>
            ))}
          </select>
        )}
        {needsValue && (
          <Input
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              setProblem("");
            }}
            aria-label={kind === "oneOf" ? "Values, with commas between them" : "Value"}
            placeholder={
              kind === "oneOf"
                ? "OPEN, PENDING"
                : kind === "time"
                  ? "2000"
                  : kind === "equals"
                    ? "OPEN"
                    : ""
            }
            className="w-40 font-mono text-xs"
          />
        )}
        <Button type="submit" size="sm" className="gap-1.5">
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          Add
        </Button>
      </div>
      {problem && (
        <p role="alert" className="text-xs text-destructive">
          {problem}
        </p>
      )}
    </form>
  );
}
