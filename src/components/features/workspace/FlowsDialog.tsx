import { useMemo, useState } from "react";
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  ClipboardPaste,
  Link2,
  Plus,
  Trash2,
  Workflow,
} from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { MethodBadge } from "@/components/ui/method-badge";
import { Textarea } from "@/components/ui/textarea";
import type { BatchItem } from "@/types/batch";
import type { Flow, FlowLink, FlowStep, LinkSource, StepKind } from "@/types/design";
import { forLinks, readAnswer } from "@/lib/design/answer";
import { answerOf, rememberAnswer } from "@/lib/design/answers";
import {
  findLinks,
  flowIssues,
  linkIsSecret,
  looksLikeSignIn,
  type LinkOffer,
} from "@/lib/design/flows";
import { linkName, newId } from "@/lib/design/importDesign";
import { readPath, showPath } from "@/lib/design/paths";
import { placeLabel, placePath } from "@/lib/design/places";
import { namePathPart } from "@/lib/design/sources";
import { readTags } from "./BulkActions";
import { placesOf, plural } from "./counts";
import { useWorkspaceApi } from "./WorkspaceContext";

const KINDS: Record<StepKind, string> = {
  signIn: "Sign in (once, first)",
  step: "Step",
  wait: "Wait until",
  cleanUp: "Clean up (last, always)",
};
const SELECT =
  "h-8 min-w-0 rounded-md border border-input bg-background px-2 text-xs focus:outline-none focus:ring-2 focus:ring-ring";

/** A flow of the given requests, in the order of the list, each with the part it seems to play. */
export function makeFlow(name: string, items: readonly BatchItem[]): Flow {
  const signIn = items.findIndex((i) => looksLikeSignIn(i.parsed));
  return {
    id: newId("f"),
    name,
    links: [],
    steps: items.map((item, i) => ({
      id: newId("s"),
      item: item.id,
      kind:
        i === signIn && i < items.length - 1
          ? "signIn"
          : i > 0 && i === items.length - 1 && item.parsed.method.toUpperCase() === "DELETE"
            ? "cleanUp"
            : "step",
    })),
  };
}

export default function FlowsDialog({
  onOpenChange,
  flow: openId,
  make,
}: {
  onOpenChange: (open: boolean) => void;
  flow?: string;
  /** Requests ticked in the list, to start a flow with. */
  make?: string[];
}) {
  const { workspace, announce } = useWorkspaceApi()!;
  const { items, suite, setSuite } = workspace;
  const [chosen, setChosen] = useState(openId ?? suite.flows[0]?.id ?? "");
  const [picking, setPicking] = useState<ReadonlySet<string> | null>(() =>
    make ? new Set(make) : suite.flows.length ? null : new Set()
  );
  const flow = suite.flows.find((f) => f.id === chosen) ?? suite.flows[0];

  const edit = (update: (flow: Flow) => Flow) =>
    setSuite((s) => ({ ...s, flows: s.flows.map((f) => (f.id === flow!.id ? update(f) : f)) }));

  const create = () => {
    const steps = items.filter((i) => picking!.has(i.id));
    const taken = new Set(suite.flows.map((f) => f.name));
    let name = suite.flows.length ? "" : "main flow";
    for (let n = suite.flows.length + 1; !name || taken.has(name); n++) name = `flow ${n}`;
    const next = makeFlow(name, steps);
    setSuite((s) => ({ ...s, flows: [...s.flows, next] }));
    setChosen(next.id);
    setPicking(null);
    announce(`Made a flow of ${plural(steps.length, "step")}`);
  };

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[92vh] max-w-4xl flex-col overflow-hidden">
        <DialogHeader className="shrink-0">
          <DialogTitle className="flex items-center gap-2">
            <Workflow className="h-5 w-5 text-primary" aria-hidden="true" />
            Flows
          </DialogTitle>
          <DialogDescription>
            Requests that run in order as one test, where a value of one answer goes into the next
            request.
          </DialogDescription>
        </DialogHeader>

        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {suite.flows.map((f) => (
            <Button
              key={f.id}
              size="sm"
              variant={f === flow && !picking ? "default" : "outline"}
              aria-pressed={f === flow && !picking}
              className="h-8 text-xs"
              onClick={() => {
                setChosen(f.id);
                setPicking(null);
              }}
            >
              {f.name}
            </Button>
          ))}
          <Button
            size="sm"
            variant="ghost"
            className="h-8 gap-1 text-xs"
            onClick={() => setPicking(new Set())}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            New flow
          </Button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto pr-1">
          {picking ? (
            <div className="space-y-3">
              <p className="text-sm">Tick the requests in it. They run in the order of the list.</p>
              <ul className="max-h-[50vh] divide-y overflow-y-auto rounded-lg border shadow-sm">
                {items.map((item) => (
                  <li key={item.id}>
                    <label className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-accent/30">
                      <Checkbox
                        checked={picking.has(item.id)}
                        onCheckedChange={(c) =>
                          setPicking((prev) => {
                            const next = new Set(prev);
                            if (c) next.add(item.id);
                            else next.delete(item.id);
                            return next;
                          })
                        }
                      />
                      <MethodBadge method={item.parsed.method} />
                      <span className="truncate">{item.name}</span>
                    </label>
                  </li>
                ))}
              </ul>
              <div className="flex justify-end gap-2">
                {suite.flows.length > 0 && (
                  <Button variant="outline" onClick={() => setPicking(null)}>
                    Cancel
                  </Button>
                )}
                <Button onClick={create} disabled={picking.size < 2}>
                  Make the flow
                </Button>
              </div>
            </div>
          ) : flow ? (
            <FlowEditor
              key={flow.id}
              flow={flow}
              items={items}
              onEdit={edit}
              onDelete={() => {
                setSuite((s) => ({ ...s, flows: s.flows.filter((f) => f.id !== flow.id) }));
                announce(`Deleted ${flow.name}. The requests stay.`);
                if (suite.flows.length === 1) setPicking(new Set());
              }}
            />
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}

interface FlowEditorProps {
  flow: Flow;
  items: readonly BatchItem[];
  onEdit: (update: (flow: Flow) => Flow) => void;
  onDelete: () => void;
}

function FlowEditor({ flow, items, onEdit, onDelete }: FlowEditorProps) {
  const { change } = useWorkspaceApi()!.workspace;
  const [pasting, setPasting] = useState<string | null>(null);
  // Pasted answers live outside React; this counts them, so the offers are looked for again.
  const [pasted, setPasted] = useState(0);
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const issues = useMemo(() => flowIssues(flow, items), [flow, items]);
  const nameOf = (step: string) => {
    const item = byId.get(flow.steps.find((s) => s.id === step)?.item ?? "");
    return item?.name ?? "a request that is gone";
  };
  const offers = useMemo(() => {
    const used = new Set(flow.links.flatMap((l) => l.uses.map((u) => `${u.step} ${u.place}`)));
    const order = [
      ...flow.steps.filter((s) => s.kind === "signIn"),
      ...flow.steps.filter((s) => s.kind !== "signIn" && s.kind !== "cleanUp"),
      ...flow.steps.filter((s) => s.kind === "cleanUp"),
    ];
    return findLinks(
      order.flatMap((s) => {
        const item = byId.get(s.item);
        return item
          ? [
              {
                id: item.id,
                name: item.name,
                parsed: item.parsed,
                step: s.id,
                answer: answerOf(item.id),
                shape: item.parsed.test_design?.answer,
              },
            ]
          : [];
      })
    ).flatMap((offer) => {
      const uses = offer.link.uses.filter((u) => !used.has(`${u.step} ${u.place}`));
      return uses.length ? [{ ...offer, link: { ...offer.link, uses } }] : [];
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flow, byId, pasted]);

  const setStep = (id: string, patch: Partial<FlowStep>) =>
    onEdit((f) => ({ ...f, steps: f.steps.map((s) => (s.id === id ? { ...s, ...patch } : s)) }));
  const move = (index: number, by: number) =>
    onEdit((f) => {
      const steps = [...f.steps];
      const [step] = steps.splice(index, 1);
      steps.splice(index + by, 0, step!);
      return { ...f, steps };
    });
  const names = new Set(flow.links.map((l) => l.name));
  const free = (name: string) => {
    let out = name;
    for (let n = 2; names.has(out); n++) out = `${name}${n}`;
    return out;
  };
  const accept = ({ link, parts = [] }: LinkOffer) =>
    change((doc) => ({
      items: doc.items.map((item) => {
        const part = parts.find((p) => p.item === item.id);
        return part ? { ...item, parsed: namePathPart(item.parsed, part.index, part.name) } : item;
      }),
      suite: {
        ...doc.suite,
        flows: doc.suite.flows.map((f) =>
          f.id === flow.id
            ? { ...f, links: [...f.links, { ...link, id: newId("l"), name: free(link.name) }] }
            : f
        ),
      },
    }));
  const setLink = (id: string, patch: Partial<FlowLink>) =>
    onEdit((f) => ({ ...f, links: f.links.map((l) => (l.id === id ? { ...l, ...patch } : l)) }));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-3">
        <label className="min-w-[12rem] flex-1 text-xs">
          Name
          <Input
            key={flow.name}
            defaultValue={flow.name}
            className="mt-1 h-9"
            onBlur={(e) => {
              const name = e.target.value.trim();
              if (!name) e.target.value = flow.name;
              else if (name !== flow.name) onEdit((f) => ({ ...f, name }));
            }}
          />
        </label>
        <label className="w-48 text-xs">
          Tags
          <Input
            key={flow.tags?.join()}
            defaultValue={flow.tags?.join(", ") ?? ""}
            placeholder="smoke"
            className="mt-1 h-9 font-mono text-xs"
            onBlur={(e) => {
              const tags = readTags(e.target.value);
              if (tags.join() === (flow.tags ?? []).join()) return;
              onEdit(({ tags: _old, ...f }) => ({ ...f, ...(tags.length && { tags }) }));
            }}
          />
        </label>
        <Button
          variant="ghost"
          size="sm"
          className="h-9 gap-1.5 text-destructive hover:text-destructive"
          onClick={onDelete}
        >
          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          Delete flow
        </Button>
      </div>

      {issues.length > 0 && (
        <Alert variant="destructive" role="alert">
          <ul className="space-y-0.5">
            {issues.map((issue, i) => (
              <li key={i}>{issue.text}</li>
            ))}
          </ul>
        </Alert>
      )}

      <section aria-label="Steps">
        <h3 className="mb-2 text-sm font-semibold">Steps</h3>
        <ol className="relative space-y-2 before:absolute before:bottom-6 before:left-[15px] before:top-6 before:w-0.5 before:bg-gradient-to-b before:from-primary/60 before:to-primary/10">
          {flow.steps.map((step, index) => {
            const item = byId.get(step.item);
            const broken = issues.some((i) => i.id === step.id);
            return (
              <li key={step.id} className="relative flex items-start gap-3">
                <span className="z-10 mt-2 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 border-primary/40 bg-background text-xs font-semibold text-primary shadow-md">
                  {index + 1}
                </span>
                <div
                  className={`min-w-0 flex-1 rounded-lg border bg-card p-2.5 shadow-sm ${broken ? "border-destructive" : ""}`}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    {item && <MethodBadge method={item.parsed.method} />}
                    <span className="min-w-[8rem] flex-1 truncate text-sm">
                      {item?.name ?? "This request is gone"}
                    </span>
                    <select
                      aria-label={`Kind of step ${index + 1}`}
                      className={SELECT}
                      value={step.kind}
                      onChange={(e) => {
                        const kind = e.target.value as StepKind;
                        setStep(step.id, {
                          kind,
                          wait:
                            kind === "wait"
                              ? (step.wait ?? {
                                  path: "/status",
                                  value: '"DONE"',
                                  everySeconds: 2,
                                  upToSeconds: 60,
                                })
                              : undefined,
                        });
                      }}
                    >
                      {(Object.keys(KINDS) as StepKind[]).map((k) => (
                        <option key={k} value={k}>
                          {KINDS[k]}
                        </option>
                      ))}
                    </select>
                    <span className="flex">
                      <IconButton
                        label={`Move step ${index + 1} up`}
                        icon={ArrowUp}
                        disabled={index === 0}
                        onClick={() => move(index, -1)}
                      />
                      <IconButton
                        label={`Move step ${index + 1} down`}
                        icon={ArrowDown}
                        disabled={index === flow.steps.length - 1}
                        onClick={() => move(index, 1)}
                      />
                      <IconButton
                        label={`Paste the response of step ${index + 1}`}
                        icon={ClipboardPaste}
                        onClick={() => setPasting(pasting === step.id ? null : step.id)}
                      />
                      <IconButton
                        label={`Remove step ${index + 1}`}
                        icon={Trash2}
                        onClick={() =>
                          onEdit((f) => ({ ...f, steps: f.steps.filter((s) => s.id !== step.id) }))
                        }
                      />
                    </span>
                  </div>
                  {step.kind === "wait" && step.wait && (
                    <WaitForm wait={step.wait} onChange={(wait) => setStep(step.id, { wait })} />
                  )}
                  {pasting === step.id && item && (
                    <PasteAnswer
                      onRead={(answer) => {
                        rememberAnswer(item.id, answer);
                        setPasted((n) => n + 1);
                        setPasting(null);
                      }}
                    />
                  )}
                  {item && (
                    <label className="mt-2 flex w-fit cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                      <Checkbox
                        checked={flow.alsoAlone?.includes(item.id) ?? false}
                        onCheckedChange={(c) =>
                          onEdit((f) => ({
                            ...f,
                            alsoAlone: c
                              ? [...(f.alsoAlone ?? []), item.id]
                              : (f.alsoAlone ?? []).filter((id) => id !== item.id),
                          }))
                        }
                      />
                      Also a test of its own
                    </label>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
        <label className="ml-11 mt-2 flex w-fit items-center gap-2 text-xs">
          Add a step
          <select
            className={`${SELECT} max-w-[16rem]`}
            value=""
            onChange={(e) => {
              const item = e.target.value;
              if (item)
                onEdit((f) => ({
                  ...f,
                  steps: [...f.steps, { id: newId("s"), item, kind: "step" }],
                }));
            }}
          >
            <option value="">Pick a request</option>
            {items.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name}
              </option>
            ))}
          </select>
        </label>
      </section>

      <section aria-label="Links" className="space-y-2">
        <h3 className="text-sm font-semibold">Values that are passed on</h3>
        {offers.length > 0 && (
          <ul className="space-y-1.5" aria-label="Links worth making">
            {offers.map((offer, i) => (
              <li
                key={i}
                className="flex flex-wrap items-center gap-2 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-sm shadow-sm"
              >
                <Link2 className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                <span className="min-w-[14rem] flex-1">
                  {offer.rank === 1
                    ? `${offer.link.uses.length === 1 ? "One request sends" : `${offer.link.uses.length} requests share`} a token. Take it from "${nameOf(offer.link.from)}"?`
                    : `${sourceWords(offer.link.source)} of "${nameOf(offer.link.from)}" is the ${placeLabel(offer.link.uses[0]!.place)} of "${nameOf(offer.link.uses[0]!.step)}"${offer.link.uses.length > 1 ? ` and in ${plural(offer.link.uses.length - 1, "other place")}` : ""}.`}
                </span>
                <Button size="sm" className="h-8" onClick={() => accept(offer)}>
                  Link
                </Button>
              </li>
            ))}
          </ul>
        )}
        {flow.links.map((link) => (
          <LinkCard
            key={link.id}
            link={link}
            flow={flow}
            byId={byId}
            issue={issues.find((i) => i.id === link.id)?.text}
            onChange={(patch) => setLink(link.id, patch)}
            onDelete={() =>
              onEdit((f) => ({ ...f, links: f.links.filter((l) => l.id !== link.id) }))
            }
          />
        ))}
        {!flow.links.length && !offers.length && (
          <p className="text-sm text-muted-foreground">
            Nothing found to pass on yet. Paste a step&apos;s response, or add a link yourself.
          </p>
        )}
        <Button
          variant="outline"
          size="sm"
          className="gap-1.5"
          disabled={flow.steps.length < 2}
          onClick={() =>
            onEdit((f) => ({
              ...f,
              links: [
                ...f.links,
                {
                  id: newId("l"),
                  name: free("value"),
                  from: f.steps[0]!.id,
                  source: { kind: "body", path: "/id" },
                  uses: [],
                },
              ],
            }))
          }
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          Add a link
        </Button>
      </section>
    </div>
  );
}

const sourceWords = (source: LinkSource): string =>
  source.kind === "body"
    ? `${showPath(source.path) || "The answer"} in the answer`
    : source.kind === "header"
      ? `The header ${source.name}`
      : `The cookie ${source.name}`;

function IconButton({
  label,
  icon: Icon,
  ...props
}: {
  label: string;
  icon: typeof Plus;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="h-8 w-8"
      aria-label={label}
      title={label}
      {...props}
    >
      <Icon className="h-3.5 w-3.5" />
    </Button>
  );
}

function WaitForm({
  wait,
  onChange,
}: {
  wait: NonNullable<FlowStep["wait"]>;
  onChange: (wait: NonNullable<FlowStep["wait"]>) => void;
}) {
  const text = wait.value.startsWith('"') ? (JSON.parse(wait.value) as string) : wait.value;
  const seconds = (value: string, old: number) => {
    const n = Math.floor(Number(value));
    return n > 0 ? n : old;
  };
  const box = "h-7 font-mono text-xs";
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
      Repeat until
      <Input
        key={wait.path}
        defaultValue={showPath(wait.path)}
        aria-label="Field to wait for"
        className={`${box} w-28`}
        onBlur={(e) => onChange({ ...wait, path: readPath(e.target.value) })}
      />
      is
      <Input
        key={wait.value}
        defaultValue={text}
        aria-label="Value to wait for"
        className={`${box} w-28`}
        onBlur={(e) => {
          const value = e.target.value;
          onChange({
            ...wait,
            value: /^(true|false|-?\d+(\.\d+)?)$/.test(value) ? value : JSON.stringify(value),
          });
        }}
      />
      every
      <Input
        type="number"
        min={1}
        defaultValue={wait.everySeconds}
        aria-label="Seconds between tries"
        className={`${box} w-16`}
        onBlur={(e) =>
          onChange({ ...wait, everySeconds: seconds(e.target.value, wait.everySeconds) })
        }
      />
      s, up to
      <Input
        type="number"
        min={1}
        defaultValue={wait.upToSeconds}
        aria-label="Seconds in all"
        className={`${box} w-16`}
        onBlur={(e) =>
          onChange({ ...wait, upToSeconds: seconds(e.target.value, wait.upToSeconds) })
        }
      />
      s
    </div>
  );
}

function PasteAnswer({ onRead }: { onRead: (answer: ReturnType<typeof forLinks>) => void }) {
  const [text, setText] = useState("");
  const [problem, setProblem] = useState("");
  return (
    <div className="mt-2 space-y-1.5">
      <Textarea
        autoFocus
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setProblem("");
        }}
        spellCheck={false}
        aria-label="Response of this step"
        placeholder={'{"access_token": "…", "id": 8812}'}
        className="min-h-[80px] font-mono text-xs"
      />
      {problem && (
        <p role="alert" className="text-xs text-destructive">
          {problem}
        </p>
      )}
      <div className="flex items-center gap-2">
        <Button
          size="sm"
          className="h-7 text-xs"
          disabled={!text.trim()}
          onClick={() => {
            const read = readAnswer(text);
            if ("problem" in read) setProblem(read.problem);
            else onRead(forLinks(read.answer));
          }}
        >
          Look for values
        </Button>
        <span className="text-xs text-muted-foreground">Read here, never saved.</span>
      </div>
    </div>
  );
}

function LinkCard({
  link,
  flow,
  byId,
  issue,
  onChange,
  onDelete,
}: {
  link: FlowLink;
  flow: Flow;
  byId: ReadonlyMap<string, BatchItem>;
  issue?: string;
  onChange: (patch: Partial<FlowLink>) => void;
  onDelete: () => void;
}) {
  const [step, setStep] = useState("");
  const { source } = link;
  const label = (id: string) => {
    const at = flow.steps.findIndex((s) => s.id === id);
    const item = byId.get(flow.steps[at]?.item ?? "");
    return at < 0 ? "a step that is gone" : `${at + 1}. ${item?.name ?? "gone"}`;
  };
  // What its name or its place says is a secret stays hidden, ticked or not.
  const plainToSee = linkIsSecret(flow, { ...link, secret: undefined }, byId);
  const target = byId.get(flow.steps.find((s) => s.id === step)?.item ?? "");
  const places = target
    ? placesOf(target.parsed).filter((p) => p.type !== "object" && p.type !== "list")
    : [];
  return (
    <article
      aria-label={`Link ${link.name}`}
      className={`space-y-2 rounded-lg border bg-card p-3 text-xs shadow-sm ${issue ? "border-destructive" : ""}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Input
          key={link.name}
          defaultValue={link.name}
          aria-label="Name of the value"
          className="h-8 w-36 font-mono text-xs font-semibold"
          onBlur={(e) => {
            const name = linkName(e.target.value);
            const taken = flow.links.some((l) => l.id !== link.id && l.name === name);
            if (!e.target.value.trim() || taken) e.target.value = link.name;
            else if (name !== link.name) onChange({ name });
          }}
        />
        is
        <select
          aria-label="Where in the answer"
          className={SELECT}
          value={source.kind}
          onChange={(e) => {
            const kind = e.target.value as LinkSource["kind"];
            onChange({
              source:
                kind === "body"
                  ? { kind, path: "/id" }
                  : { kind, name: kind === "header" ? "Location" : "session" },
            });
          }}
        >
          <option value="body">a field</option>
          <option value="header">a header</option>
          <option value="cookie">a cookie</option>
        </select>
        <Input
          key={source.kind === "body" ? source.path : source.name}
          defaultValue={source.kind === "body" ? showPath(source.path) : source.name}
          aria-label={source.kind === "body" ? "Path of the field" : `Name of the ${source.kind}`}
          className="h-8 w-44 font-mono text-xs"
          onBlur={(e) => {
            const text = e.target.value.trim();
            if (!text) return;
            onChange({
              source:
                source.kind === "body"
                  ? { ...source, path: readPath(text) }
                  : { ...source, name: text },
            });
          }}
        />
        in the answer of
        <select
          aria-label="Step that gives it"
          className={`${SELECT} max-w-[14rem]`}
          value={link.from}
          onChange={(e) => onChange({ from: e.target.value })}
        >
          {!flow.steps.some((s) => s.id === link.from) && (
            <option value={link.from}>a step that is gone</option>
          )}
          {flow.steps.map((s) => (
            <option key={s.id} value={s.id}>
              {label(s.id)}
            </option>
          ))}
        </select>
        <Button
          variant="ghost"
          size="icon"
          className="ml-auto h-8 w-8 text-destructive hover:text-destructive"
          aria-label={`Delete the link ${link.name}`}
          onClick={onDelete}
        >
          <Trash2 className="h-3.5 w-3.5" />
        </Button>
      </div>
      {source.kind === "body" && (
        <ItemPicker source={source} onChange={(next) => onChange({ source: next })} />
      )}
      <ul className="flex flex-wrap items-center gap-1.5" aria-label="Where it goes">
        {link.uses.map((use, i) => (
          <li
            key={`${use.step} ${use.place}`}
            className="inline-flex max-w-full items-center gap-1 rounded-md border bg-muted/50 py-0.5 pl-2 pr-1 shadow-sm"
          >
            <span className="truncate">
              {label(use.step)} ·{" "}
              <span className="font-mono">
                {placePath(use.place)}
                {(use.before || use.after) &&
                  ` = ${use.before ?? ""}{${link.name}}${use.after ?? ""}`}
              </span>
            </span>
            <button
              type="button"
              className="rounded p-0.5 text-muted-foreground hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-label={`Don't use ${link.name} in ${label(use.step)}, ${placePath(use.place)}`}
              onClick={() => onChange({ uses: link.uses.filter((_, j) => j !== i) })}
            >
              <Trash2 className="h-3 w-3" aria-hidden="true" />
            </button>
          </li>
        ))}
        <li className="flex flex-wrap items-center gap-1.5">
          <select
            aria-label={`Step that gets ${link.name}`}
            className={`${SELECT} max-w-[12rem]`}
            value={step}
            onChange={(e) => setStep(e.target.value)}
          >
            <option value="">Use it in…</option>
            {flow.steps
              .filter((s) => s.id !== link.from)
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {label(s.id)}
                </option>
              ))}
          </select>
          {step && (
            <select
              aria-label={`Value of the step that becomes ${link.name}`}
              className={`${SELECT} max-w-[14rem] font-mono`}
              value=""
              onChange={(e) => {
                const place = e.target.value;
                if (!place) return;
                const info = places.find((p) => p.place === place);
                const text = info?.json.startsWith('"') ? (JSON.parse(info.json) as string) : "";
                const before =
                  /^header authorization$/i.test(place) && /^[A-Za-z]+ /.exec(text)?.[0];
                onChange({
                  uses: [
                    ...link.uses.filter((u) => !(u.step === step && u.place === place)),
                    { step, place, ...(before && { before }) },
                  ],
                });
                setStep("");
              }}
            >
              <option value="">Pick a value</option>
              {places.map((p) => (
                <option key={p.place} value={p.place}>
                  {placePath(p.place)}
                </option>
              ))}
            </select>
          )}
        </li>
      </ul>
      <label className="flex w-fit cursor-pointer items-center gap-2 text-muted-foreground">
        <Checkbox
          checked={!!link.secret || plainToSee}
          disabled={plainToSee}
          onCheckedChange={(c) => onChange({ secret: c ? true : undefined })}
        />
        A secret: hide it in every report
      </label>
      {issue && (
        <p role="alert" className="flex items-center gap-1.5 text-destructive">
          <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
          {issue}
        </p>
      )}
    </article>
  );
}

/** For a list: its first entry, or the one where a field has a value. */
function ItemPicker({
  source,
  onChange,
}: {
  source: Extract<LinkSource, { kind: "body" }>;
  onChange: (source: LinkSource) => void;
}) {
  const { item } = source;
  if (!item)
    return (
      <button
        type="button"
        className="rounded text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onClick={() => {
          // /data/0/id → the list /data, and id of the entry that is found.
          const m = /^(.*)\/\d+(\/.*)?$/.exec(source.path);
          onChange({
            kind: "body",
            path: m ? m[1]! : source.path,
            item: { field: "/type", value: '""', then: m?.[2] ?? "/id" },
          });
        }}
      >
        Pick an entry of a list by one of its fields
      </button>
    );
  const text = item.value.startsWith('"') ? (JSON.parse(item.value) as string) : item.value;
  const set = (patch: Partial<typeof item>) => onChange({ ...source, item: { ...item, ...patch } });
  return (
    <div className="flex flex-wrap items-center gap-2">
      of the entry where
      <Input
        key={item.field}
        defaultValue={showPath(item.field)}
        aria-label="Field of the entry"
        className="h-7 w-28 font-mono text-xs"
        onBlur={(e) => set({ field: readPath(e.target.value) })}
      />
      is
      <Input
        key={item.value}
        defaultValue={text}
        aria-label="Value of that field"
        className="h-7 w-28 font-mono text-xs"
        onBlur={(e) => {
          const v = e.target.value;
          set({ value: /^(true|false|-?\d+(\.\d+)?)$/.test(v) ? v : JSON.stringify(v) });
        }}
      />
      , take its
      <Input
        key={item.then}
        defaultValue={showPath(item.then)}
        aria-label="Field to take from the entry"
        className="h-7 w-28 font-mono text-xs"
        onBlur={(e) => set({ then: readPath(e.target.value) })}
      />
      <Button
        variant="ghost"
        size="sm"
        className="h-7 text-xs"
        onClick={() => onChange({ kind: "body", path: `${source.path}/0${item.then}` })}
      >
        Use the first entry
      </Button>
    </div>
  );
}
