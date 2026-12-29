import { useState } from "react";
import { Braces, Check, EyeOff, Flag, Heading, Tag, Trash2, Workflow, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ParsedCurl } from "@/types/curl";
import type { BatchItem } from "@/types/batch";
import type { Place, TestDesign } from "@/types/design";
import { plainText } from "@/lib/design/sources";
import { statusCodeError } from "@/lib/utils/codegenValidation";
import { MASK } from "@/lib/utils/redaction";
import { placesOf, plural } from "./counts";
import { useWorkspaceApi } from "./WorkspaceContext";

const withDesign = (parsed: ParsedCurl, patch: Partial<TestDesign>): ParsedCurl => ({
  ...parsed,
  test_design: { ...parsed.test_design, ...patch },
});

/** Tags as typed: "smoke, regression". */
export const readTags = (text: string): string[] => [
  ...new Set(
    text
      .split(/[,\s]+/)
      .map((t) => t.replace(/^@/, "").trim())
      .filter(Boolean)
  ),
];

export function readStatuses(text: string): number[] | string {
  const list = text.split(/[,\s]+|\bor\b/).filter(Boolean);
  for (const one of list) {
    const problem = statusCodeError(one);
    if (problem) return problem;
  }
  return list.length ? list.map(Number) : "Enter a status, like 201";
}

interface SharedValue {
  item: string;
  place: Place;
  label: string;
  shown: string;
  requests: number;
}

/** The values of the ticked requests, the ones that most of them share first. */
function sharedValues(items: readonly BatchItem[], ticked: ReadonlySet<string>): SharedValue[] {
  const found = new Map<string, SharedValue & { in: Set<string> }>();
  for (const item of items) {
    if (!ticked.has(item.id)) continue;
    for (const p of placesOf(item.parsed)) {
      if (["object", "list", "file", "null"].includes(p.type) || p.json === '""') continue;
      const value = plainText(p.json);
      const key = `${p.label.toLowerCase()} ${value}`;
      const known = found.get(key);
      if (known) known.in.add(item.id);
      else
        found.set(key, {
          item: item.id,
          place: p.place,
          label: p.label,
          shown: p.secret ? MASK : value.length > 24 ? `${value.slice(0, 23)}…` : value,
          requests: 1,
          in: new Set([item.id]),
        });
    }
  }
  return [...found.values()]
    .map(({ in: requests, ...v }) => ({ ...v, requests: requests.size }))
    .sort((a, b) => b.requests - a.requests)
    .slice(0, 100);
}

type Form = "status" | "tag" | "header" | "variable" | null;

/** What can be done to every ticked request at once; each action is one step of undo. */
export default function BulkActions({
  ticked,
  onClear,
}: {
  ticked: ReadonlySet<string>;
  onClear: () => void;
}) {
  const { workspace, open, announce } = useWorkspaceApi()!;
  const [form, setForm] = useState<Form>(null);
  const [text, setText] = useState("");
  const [value, setValue] = useState("");
  const [problem, setProblem] = useState("");
  const count = plural(ticked.size, "request");

  const show = (next: Form) => {
    setForm(form === next ? null : next);
    setText("");
    setValue("");
    setProblem("");
  };
  const done = (what: string) => {
    announce(what);
    show(null);
    setForm(null);
  };

  const apply = () => {
    if (form === "status") {
      const status = readStatuses(text);
      if (typeof status === "string") return setProblem(status);
      workspace.updateRequests((p) => withDesign(p, { status }), ticked);
      done(`Expected status set on ${count}`);
    } else if (form === "tag") {
      const tags = readTags(text);
      if (!tags.length) return setProblem("Enter a tag, like smoke");
      workspace.updateRequests(
        (p) => withDesign(p, { tags: [...new Set([...(p.test_design?.tags ?? []), ...tags])] }),
        ticked
      );
      done(`Tagged ${count}`);
    } else if (form === "header") {
      const name = text.trim();
      if (!/^[!#$%&'*+.^_`|~\w-]+$/.test(name)) return setProblem("Enter a header name");
      workspace.updateRequests((p) => {
        const same = Object.keys(p.headers ?? {}).find(
          (h) => h.toLowerCase() === name.toLowerCase()
        );
        return { ...p, headers: { ...p.headers, [same ?? name]: value } };
      }, ticked);
      done(`Header ${name} set on ${count}`);
    }
  };

  const shared = form === "variable" ? sharedValues(workspace.items, ticked) : [];

  const allOff = workspace.items
    .filter((i) => ticked.has(i.id))
    .every((i) => i.parsed.test_design?.off);

  return (
    <section
      aria-label="Ticked requests"
      className="shrink-0 space-y-2 border-t bg-background p-2 shadow-[0_-4px_12px_-6px_rgba(0,0,0,0.25)]"
    >
      <div className="flex items-center justify-between px-1">
        <span className="text-xs font-medium">{count} ticked</span>
        <Button variant="ghost" size="sm" className="h-6 gap-1 px-1.5 text-xs" onClick={onClear}>
          <X className="h-3 w-3" aria-hidden="true" />
          Untick
        </Button>
      </div>
      <div className="grid grid-cols-3 gap-1">
        {(
          [
            ["status", Flag, "Status"],
            ["tag", Tag, "Tag"],
            ["header", Heading, "Header"],
            ["variable", Braces, "Variable"],
          ] as const
        ).map(([kind, Icon, label]) => (
          <Button
            key={kind}
            variant="outline"
            size="sm"
            aria-expanded={form === kind}
            onClick={() => show(kind)}
            className={`h-8 gap-1 px-1 text-xs ${form === kind ? "bg-accent text-accent-foreground" : ""}`}
          >
            <Icon className="h-3 w-3" aria-hidden="true" />
            {label}
          </Button>
        ))}
        <Button
          variant="outline"
          size="sm"
          className="h-8 gap-1 px-1 text-xs"
          onClick={() =>
            open({
              kind: "flows",
              make: workspace.items.filter((i) => ticked.has(i.id)).map((i) => i.id),
            })
          }
        >
          <Workflow className="h-3 w-3" aria-hidden="true" />
          Flow
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="h-8 gap-1 px-1 text-xs"
          title={allOff ? "Use them in the code again" : "Keep them here and out of the code"}
          onClick={() => {
            workspace.updateRequests((p) => {
              const { off: _off, ...rest } = p.test_design ?? {};
              return { ...p, test_design: allOff ? rest : { ...rest, off: true } };
            }, ticked);
            announce(allOff ? `${count} back in the code` : `${count} left out of the code`);
          }}
        >
          <EyeOff className="h-3 w-3" aria-hidden="true" />
          {allOff ? "Use" : "Leave out"}
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="col-span-3 h-8 gap-1 px-1 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
          onClick={() => {
            workspace.remove(ticked);
            announce(`Deleted ${count}. Undo brings them back.`);
            onClear();
          }}
        >
          <Trash2 className="h-3 w-3" aria-hidden="true" />
          Delete
        </Button>
      </div>
      {form === "variable" && (
        <div className="space-y-1">
          <label htmlFor="bulk-value" className="block text-xs">
            Which value should come from a variable?
          </label>
          <select
            id="bulk-value"
            autoFocus
            className="h-8 w-full rounded-md border border-input bg-background px-1 text-xs"
            value=""
            onChange={(e) => {
              const pick = shared[Number(e.target.value)];
              if (!pick) return;
              show(null);
              open({ kind: "source", item: pick.item, place: pick.place, among: [...ticked] });
            }}
          >
            <option value="">
              {shared.length ? "Choose a value" : "These requests have no values"}
            </option>
            {shared.map((v, i) => (
              <option key={`${v.item} ${v.place}`} value={i}>
                {v.label} = {v.shown} ({plural(v.requests, "request")})
              </option>
            ))}
          </select>
        </div>
      )}
      {form && form !== "variable" && (
        <form
          className="space-y-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            apply();
          }}
        >
          <div className="flex gap-1">
            <Input
              autoFocus
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setProblem("");
              }}
              className="h-8 min-w-0 flex-1 font-mono text-xs"
              aria-label={
                form === "status" ? "Expected status" : form === "tag" ? "Tags" : "Header name"
              }
              placeholder={form === "status" ? "201" : form === "tag" ? "smoke" : "X-Channel"}
              aria-invalid={problem ? true : undefined}
            />
            {form === "header" && (
              <Input
                value={value}
                onChange={(e) => setValue(e.target.value)}
                className="h-8 min-w-0 flex-1 font-mono text-xs"
                aria-label="Header value"
                placeholder="mobile"
              />
            )}
            <Button type="submit" size="sm" className="h-8 gap-1 px-2 text-xs">
              <Check className="h-3 w-3" aria-hidden="true" />
              Set
            </Button>
          </div>
          {problem && (
            <p role="alert" className="text-xs text-destructive">
              {problem}
            </p>
          )}
        </form>
      )}
    </section>
  );
}
