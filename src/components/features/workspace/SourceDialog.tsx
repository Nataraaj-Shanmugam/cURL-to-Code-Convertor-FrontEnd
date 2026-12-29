import { useMemo, useState } from "react";
import { Braces, FlaskConical } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { RadioGroup } from "@/components/ui/radio-group";
import RadioCard from "@/components/features/curl/codegen/RadioCard";
import { SELECT_CLASS } from "@/components/features/curl/codegen/AdvancedSection";
import type { Place, Source, UniqueKind } from "@/types/design";
import { envName } from "@/lib/codegen/model";
import { isVaried, varyField } from "@/lib/design/editCases";
import { settingName } from "@/lib/design/importDesign";
import { placeLabel, placePath } from "@/lib/design/places";
import { nameSecrets } from "@/lib/design/secretNames";
import { variableProblem } from "@/lib/design/settings";
import {
  UNIQUE_NAMES,
  digitsIn,
  plainText,
  sameValues,
  suggestUnique,
  uniqueExample,
  withSource,
} from "@/lib/design/sources";
import { MASK } from "@/lib/utils/redaction";
import { placesOf, plural } from "./counts";
import { useWorkspaceApi } from "./WorkspaceContext";

type Kind = Source["kind"];

const keyOf = (at: { item: string; place: Place }) => `${at.item} ${at.place}`;

/** What fits a field that holds a number. */
const NUMERIC: readonly UniqueKind[] = ["digits", "epoch", "seconds"];

/** Where the test gets one value from, and the other places that hold the same one. */
export default function SourceDialog({
  item: itemId,
  place,
  among,
  onOpenChange,
}: {
  item: string;
  place: Place;
  /** The requests ticked in the list, when the dialog was opened for them. */
  among?: readonly string[];
  onOpenChange: (open: boolean) => void;
}) {
  const { workspace, announce, goTo } = useWorkspaceApi()!;
  const item = workspace.items.find((i) => i.id === itemId);
  const info = item && placesOf(item.parsed).find((p) => p.place === place);
  const design = item?.parsed.test_design;
  const current = design?.sources?.[place];
  // The name the usual rules give the secret, so that opening the dialog shows what is used now.
  const usual = useMemo(
    () =>
      nameSecrets(workspace.items).find((i) => i.id === itemId)?.parsed.test_design?.secretNames?.[
        place
      ],
    [workspace.items, itemId, place]
  );
  const label = info?.label ?? placeLabel(place);
  const suggested = info ? suggestUnique(info) : null;
  const [kind, setKind] = useState<Kind>(current?.kind ?? (info?.secret ? "secret" : "fixed"));
  const [name, setName] = useState(
    current && "name" in current ? current.name : (usual ?? settingName(label))
  );
  const [required, setRequired] = useState(current?.kind === "setting" && !!current.required);
  const [unique, setUnique] = useState<Extract<Source, { kind: "unique" }>>(() => {
    const given = current?.kind === "unique" ? current : suggested;
    // Text in a number's place would break the body.
    if (info?.type === "number")
      return given && NUMERIC.includes(given.make)
        ? given
        : { kind: "unique", make: "digits", length: digitsIn(info.json) };
    return given ?? { kind: "unique", make: "text", prefix: "test-" };
  });
  const [attempted, setAttempted] = useState(false);

  const same = useMemo(
    () => (info ? sameValues(workspace.items, { item: itemId, place }, info.json, !!among) : []),
    [workspace.items, itemId, place, info, among]
  );
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(
    () => new Set(among ? same.filter((s) => !among.includes(s.item)).map(keyOf) : [])
  );
  if (!item || !info) return null;

  const shared = kind === "setting" || kind === "secret";
  const problem = shared ? variableProblem(name) : null;
  const others = shared ? same.filter((s) => !skipped.has(keyOf(s))) : [];
  const value = plainText(info.json);
  const requests = new Set(same.map((s) => s.item)).size;
  const varied = isVaried(item.parsed, place);

  const source = (): Source | null => {
    switch (kind) {
      case "fixed":
        // A value the rules call secret needs the word "fixed" to be written into the test.
        return info.secret ? { kind: "fixed" } : null;
      case "setting":
        return { kind, name: name.trim(), ...(required && { required }) };
      case "secret":
        return { kind, name: name.trim() };
      case "unique":
        return unique;
      case "custom":
        return { kind };
    }
  };

  const save = () => {
    if (problem) {
      setAttempted(true);
      return;
    }
    const next = source();
    workspace.updateRequests((parsed, at) => {
      let out = at.id === itemId ? withSource(parsed, place, next) : parsed;
      for (const other of others)
        if (other.item === at.id) out = withSource(out, other.place, next);
      return out;
    });
    announce(
      others.length
        ? `Set for ${label} and ${plural(others.length, "other place")}`
        : `Set for ${label}`
    );
    onOpenChange(false);
  };

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90vh] max-w-xl flex-col overflow-hidden">
        <DialogHeader className="shrink-0">
          <DialogTitle className="flex items-center gap-2">
            <Braces className="h-5 w-5 text-primary" aria-hidden="true" />
            Where {label} comes from
          </DialogTitle>
          <DialogDescription className="break-all font-mono text-xs">
            {placePath(place)} = {info.secret || kind === "secret" ? MASK : value || "(empty)"}
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
          <RadioGroup
            value={kind}
            onValueChange={(next) => setKind(next as Kind)}
            aria-label="Source"
            className="grid gap-2"
          >
            <RadioCard id="source-fixed" value="fixed" selected={kind === "fixed"} title="Fixed">
              <p>Written into the test as it is.</p>
              {info.secret && kind === "fixed" && (
                <p className="text-amber-800 dark:text-amber-300">
                  This looks like a secret. Everyone who reads the test will see it.
                </p>
              )}
            </RadioCard>
            <RadioCard
              id="source-setting"
              value="setting"
              selected={kind === "setting"}
              title="Setting"
            >
              <p>Changes by environment. This value is the default.</p>
            </RadioCard>
            <RadioCard
              id="source-secret"
              value="secret"
              selected={kind === "secret"}
              title="Secret"
            >
              <p>Read from an environment variable. The value is never written anywhere.</p>
            </RadioCard>
            <RadioCard
              id="source-unique"
              value="unique"
              selected={kind === "unique"}
              title={
                <>
                  New each run
                  {suggested && (
                    <span className="ml-2 rounded-full bg-primary/15 px-2 py-0.5 text-[11px] font-normal text-primary">
                      Suggested
                    </span>
                  )}
                </>
              }
            >
              <p>Made while the test runs, so it can run twice.</p>
            </RadioCard>
            <RadioCard
              id="source-custom"
              value="custom"
              selected={kind === "custom"}
              title="Your own code"
            >
              <p>
                For signatures and encrypted values. The project has one function for you to fill
                in.
              </p>
            </RadioCard>
          </RadioGroup>

          {shared && (
            <div className="space-y-3 rounded-lg border bg-muted/30 p-3 shadow-inner">
              <div>
                <label htmlFor="source-name" className="mb-1 block text-sm font-medium">
                  {kind === "setting" ? "Setting name" : "Environment variable"}
                </label>
                <Input
                  id="source-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  onBlur={() => setAttempted(true)}
                  className="font-mono"
                  aria-invalid={attempted && problem ? true : undefined}
                  aria-describedby={attempted && problem ? "source-name-problem" : undefined}
                />
                {attempted && problem && (
                  <p
                    id="source-name-problem"
                    role="alert"
                    className="mt-1 text-xs text-destructive"
                  >
                    {problem}
                  </p>
                )}
              </div>
              {kind === "setting" && (
                <label className="flex cursor-pointer items-start gap-2 text-sm">
                  <Checkbox
                    checked={required}
                    onCheckedChange={(c) => setRequired(!!c)}
                    className="mt-0.5"
                  />
                  <span>
                    No default
                    <span className="block text-xs text-muted-foreground">
                      The test stops with &quot;Set {name || envName(label)}&quot; until it is set.
                    </span>
                  </span>
                </label>
              )}
              {same.length > 0 && (
                <fieldset className="space-y-1.5">
                  <legend className="mb-1 text-sm font-medium">
                    The same value is in {plural(same.length, "other place")} in{" "}
                    {plural(requests, "request")}. Use it there too?
                  </legend>
                  <div className="max-h-40 space-y-1 overflow-y-auto rounded-md border bg-background p-2">
                    {same.map((s) => (
                      <label
                        key={keyOf(s)}
                        className="flex cursor-pointer items-center gap-2 text-xs"
                      >
                        <Checkbox
                          checked={!skipped.has(keyOf(s))}
                          onCheckedChange={(c) =>
                            setSkipped((prev) => {
                              const next = new Set(prev);
                              if (c) next.delete(keyOf(s));
                              else next.add(keyOf(s));
                              return next;
                            })
                          }
                        />
                        <span className="min-w-0 flex-1 truncate">{s.name}</span>
                        <span className="truncate font-mono text-muted-foreground">
                          {placePath(s.place)}
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}
            </div>
          )}

          {kind === "unique" && (
            <UniqueForm value={unique} onChange={setUnique} number={info.type === "number"} />
          )}
        </div>

        <DialogFooter className="shrink-0 sm:justify-between">
          <Button
            variant="outline"
            className="gap-2"
            onClick={() => {
              if (!varied) workspace.setRequest(itemId, varyField(item.parsed, place, true));
              goTo({ item: itemId, tab: "cases" });
            }}
          >
            <FlaskConical className="h-4 w-4" aria-hidden="true" />
            {varied ? "Show its data cases" : "Vary it in Data cases"}
          </Button>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button onClick={save}>
              {others.length ? `Use in ${plural(others.length + 1, "place")}` : "Use"}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function UniqueForm({
  value,
  onChange,
  number,
}: {
  value: Extract<Source, { kind: "unique" }>;
  onChange: (value: Extract<Source, { kind: "unique" }>) => void;
  /** The field holds a number, so only digits fit. */
  number: boolean;
}) {
  const kinds = (Object.keys(UNIQUE_NAMES) as UniqueKind[]).filter(
    (k) => !number || NUMERIC.includes(k)
  );
  const make = kinds.includes(value.make) ? value.make : "digits";
  const whole = (text: string) => {
    const n = Math.floor(Number(text));
    return text.trim() && Number.isFinite(n) && n !== 0 ? n : undefined;
  };
  return (
    <div className="grid gap-3 rounded-lg border bg-muted/30 p-3 shadow-inner sm:grid-cols-2">
      <div className="sm:col-span-2">
        <label htmlFor="unique-make" className="mb-1 block text-sm font-medium">
          What to make
        </label>
        <select
          id="unique-make"
          className={SELECT_CLASS}
          value={make}
          onChange={(e) => {
            const next = e.target.value as UniqueKind;
            onChange({
              kind: "unique",
              make: next,
              ...(next === "text" && { prefix: value.prefix ?? "test-" }),
              ...(next === "digits" && { length: value.length ?? 10 }),
              ...(next === "days" && { days: value.days ?? 1 }),
            });
          }}
        >
          {kinds.map((k) => (
            <option key={k} value={k}>
              {UNIQUE_NAMES[k]}
            </option>
          ))}
        </select>
      </div>
      {make === "text" && (
        <div>
          <label htmlFor="unique-prefix" className="mb-1 block text-sm font-medium">
            Starts with
          </label>
          <Input
            id="unique-prefix"
            value={value.prefix ?? ""}
            onChange={(e) => onChange({ ...value, prefix: e.target.value })}
            className="font-mono"
          />
        </div>
      )}
      {(make === "text" || make === "email" || make === "digits") && (
        <div>
          <label htmlFor="unique-length" className="mb-1 block text-sm font-medium">
            {make === "digits" ? "How many digits" : "Longest allowed (optional)"}
          </label>
          <Input
            id="unique-length"
            type="number"
            min={1}
            max={250}
            value={value.length ?? ""}
            onChange={(e) => {
              const { length: _old, ...rest } = value;
              const n = whole(e.target.value);
              onChange(n && n > 0 ? { ...rest, length: Math.min(n, 250) } : rest);
            }}
          />
        </div>
      )}
      {make === "days" && (
        <div>
          <label htmlFor="unique-days" className="mb-1 block text-sm font-medium">
            Days from today
          </label>
          <Input
            id="unique-days"
            type="number"
            value={value.days ?? 1}
            onChange={(e) => onChange({ ...value, days: Math.trunc(Number(e.target.value)) || 0 })}
          />
          <p className="mt-1 text-xs text-muted-foreground">A minus sign goes back in time.</p>
        </div>
      )}
      <p className="text-xs text-muted-foreground sm:col-span-2">
        For example <code className="break-all font-mono">{uniqueExample({ ...value, make })}</code>
      </p>
    </div>
  );
}
