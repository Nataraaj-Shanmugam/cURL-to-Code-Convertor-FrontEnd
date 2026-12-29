import { useMemo, useState } from "react";
import { Check, Search, Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import type { ParsedCurl } from "@/types/curl";
import type { CaseField, CaseValue, Place } from "@/types/design";
import { requiredValues, sameValue, showValue } from "@/lib/design/cases";
import {
  addValue,
  dismissValue,
  editField,
  removeValue,
  requireFields,
  varyFields,
} from "@/lib/design/editCases";
import { placeLabel, placePath, type PlaceInfo } from "@/lib/design/places";
import { ruleFor } from "@/lib/design/spec";
import { suggestValues } from "@/lib/design/suggest";
import { infoOf, missingPlaces, placesOf } from "./counts";
import ValueBox from "./ValueBox";

interface CaseFieldsProps {
  parsed: ParsedCurl;
  onChange: (parsed: ParsedCurl) => void;
}

const KINDS: Record<PlaceInfo["kind"], string> = {
  body: "Body",
  query: "Query",
  path: "Path",
  header: "Headers",
  cookie: "Cookies",
  form: "Form",
  part: "Form",
  xml: "Body",
};

/** Which fields vary, and which the API requires. */
export function FieldPicker({ parsed, onChange }: CaseFieldsProps) {
  const [search, setSearch] = useState("");
  const places = useMemo(() => [...placesOf(parsed), ...missingPlaces(parsed)], [parsed]);
  const inRequest = useMemo(() => new Set(placesOf(parsed).map((p) => p.place)), [parsed]);
  const table = parsed.test_design?.cases;
  const fields = useMemo(() => new Map(table?.fields.map((f) => [f.place, f])), [table]);

  const groups = useMemo(() => {
    const wanted = search.trim().toLowerCase();
    const out = new Map<string, PlaceInfo[]>();
    for (const p of places) {
      if (p.place === "") continue;
      if (wanted && !placePath(p.place).toLowerCase().includes(wanted)) continue;
      const inside = p.kind === "body" || p.kind === "xml" ? p.parent.replace(/^xml /, "") : "";
      const name = !inRequest.has(p.place)
        ? "In the spec, not in the request"
        : inside && inside !== "/" && !/^\/[^/]+$/.test(p.kind === "xml" ? inside : "")
          ? `${KINDS[p.kind]} · ${p.kind === "xml" ? inside : placePath(p.parent)}`
          : KINDS[p.kind];
      out.set(name, [...(out.get(name) ?? []), p]);
    }
    return [...out];
  }, [places, search, inRequest]);
  const shown = groups.flatMap(([, list]) => list);
  const all = shown.map((p) => p.place);
  const canRequire = (p: PlaceInfo) => !(p.alwaysSent && !p.place.startsWith("/"));
  const requirable = (list: readonly PlaceInfo[]) => list.filter(canRequire).map((p) => p.place);

  const tick = (list: readonly PlaceInfo[], what: "vary" | "required") => {
    const wanted = what === "vary" ? list.map((p) => p.place) : requirable(list);
    const on = !wanted.every((p) => (what === "vary" ? fields.has(p) : fields.get(p)?.required));
    onChange(what === "vary" ? varyFields(parsed, wanted, on) : requireFields(parsed, wanted, on));
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[12rem] flex-1">
          <Search
            className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Find a field"
            aria-label="Find a field"
            className="h-8 pl-8 text-xs"
          />
        </div>
        <Button
          variant="outline"
          size="sm"
          className="h-8 text-xs"
          onClick={() => tick(shown, "vary")}
          disabled={!all.length}
        >
          {all.length > 0 && all.every((p) => fields.has(p)) ? "Vary none" : "Vary all"}
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="h-8 text-xs"
          onClick={() => tick(shown, "required")}
          disabled={!requirable(shown).length}
        >
          {requirable(shown).length > 0 && requirable(shown).every((p) => fields.get(p)?.required)
            ? "Required: none"
            : "Required: all"}
        </Button>
      </div>
      <div className="max-h-80 overflow-y-auto rounded-lg border shadow-inner">
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-muted text-left">
            <tr>
              <th scope="col" className="px-3 py-1.5 font-medium">
                Field
              </th>
              <th scope="col" className="hidden px-2 py-1.5 font-medium sm:table-cell">
                Value
              </th>
              <th scope="col" className="w-16 px-2 py-1.5 text-center font-medium">
                Vary
              </th>
              <th scope="col" className="w-20 px-2 py-1.5 text-center font-medium">
                Required
              </th>
            </tr>
          </thead>
          {groups.map(([name, list]) => (
            <tbody key={name}>
              <tr className="border-t bg-muted/40">
                <th colSpan={2} scope="rowgroup" className="px-3 py-1 text-left font-semibold">
                  {name}
                </th>
                {(["vary", "required"] as const).map((what) => {
                  const on =
                    what === "vary"
                      ? list.every((p) => fields.has(p.place))
                      : requirable(list).length > 0 &&
                        requirable(list).every((p) => fields.get(p)?.required);
                  return (
                    <td key={what} className="px-2 py-1 text-center">
                      <button
                        type="button"
                        onClick={() => tick(list, what)}
                        disabled={what === "required" && !requirable(list).length}
                        aria-pressed={on}
                        className="rounded px-1.5 text-[11px] text-primary hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
                        aria-label={`${what === "vary" ? "Vary" : "Required"}: all of ${name}`}
                      >
                        All
                      </button>
                    </td>
                  );
                })}
              </tr>
              {list.map((p) => {
                const field = fields.get(p.place);
                const own = p.secret ? "•••" : showValue({ json: p.json });
                return (
                  <tr key={p.place} className="border-t hover:bg-accent/30">
                    <th scope="row" className="px-3 py-1.5 text-left font-mono font-normal">
                      {p.label}
                      {field?.required === "spec" && (
                        <span className="ml-2 font-sans text-[10px] text-primary">
                          required by the spec
                        </span>
                      )}
                    </th>
                    <td className="hidden max-w-[14rem] truncate px-2 py-1.5 font-mono text-muted-foreground sm:table-cell">
                      {!inRequest.has(p.place)
                        ? "not sent"
                        : p.type === "object"
                          ? "object"
                          : p.type === "list"
                            ? "list"
                            : own}
                    </td>
                    <td className="px-2 py-1.5 text-center">
                      <Checkbox
                        checked={!!field}
                        onCheckedChange={(c) => onChange(varyFields(parsed, [p.place], !!c))}
                        aria-label={`Vary ${placePath(p.place)}`}
                      />
                    </td>
                    <td className="px-2 py-1.5 text-center">
                      <Checkbox
                        checked={!!field?.required}
                        disabled={!canRequire(p)}
                        title={canRequire(p) ? undefined : p.alwaysSent}
                        onCheckedChange={(c) => onChange(requireFields(parsed, [p.place], !!c))}
                        aria-label={`${placePath(p.place)} is required${canRequire(p) ? "" : `. ${p.alwaysSent}`}`}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          ))}
        </table>
        {!shown.length && (
          <p className="p-4 text-center text-sm text-muted-foreground">
            {search ? "No field has this name." : "This request has no values to vary."}
          </p>
        )}
      </div>
    </div>
  );
}

const CHIP =
  "inline-flex max-w-full items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-xs shadow-sm";

/** The values of one field, in the two groups, with what is worth trying in between. */
export function FieldValues({ parsed, onChange, field }: CaseFieldsProps & { field: CaseField }) {
  const { place } = field;
  const info = infoOf(parsed, place);
  const sent = placesOf(parsed).some((p) => p.place === place);
  const label = placeLabel(place);
  const rule = ruleFor(parsed.test_design?.spec, place);
  const automatic = requiredValues(field, info, !!rule?.nullable);
  const placed = [...automatic, ...field.good, ...field.bad].map((v) => v.value);
  const waiting = (info ? suggestValues(info, rule) : []).filter(
    ({ value }) =>
      !placed.some((v) => sameValue(v, value)) && !field.dismissed?.includes(JSON.stringify(value))
  );
  const edit = (change: (f: CaseField) => CaseField) => onChange(editField(parsed, place, change));
  const add = (group: "good" | "bad") => (values: CaseValue[]) =>
    edit((f) => values.reduce((out, value) => addValue(out, value, group), f));
  const hidden = !!info?.secret;

  const chip = (value: CaseValue, group: "good" | "bad", text?: string) => (
    <li key={JSON.stringify(value)} className={`${CHIP} bg-background`}>
      <span className="truncate">{text ?? showValue(value, hidden && "json" in value)}</span>
      <button
        type="button"
        aria-label={`Remove ${text ?? showValue(value, hidden)} from what ${group === "good" ? "should work" : "should be rejected"}`}
        onClick={() => edit((f) => removeValue(f, value))}
        className="rounded text-muted-foreground hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <X className="h-3 w-3" aria-hidden="true" />
      </button>
    </li>
  );

  return (
    <section
      aria-label={`Values of ${label}`}
      className="overflow-hidden rounded-lg border bg-card shadow-sm"
    >
      <h4 className="flex items-center gap-2 border-b bg-muted/40 px-3 py-1.5 font-mono text-sm font-semibold">
        <span className="truncate">{placePath(place)}</span>
        {rule && (
          <span className="font-sans text-[11px] font-normal text-muted-foreground">
            {limits(rule)}
          </span>
        )}
      </h4>
      <div className="grid gap-px bg-border lg:grid-cols-2">
        <div className="space-y-2 bg-card p-3">
          <p className="text-xs font-medium text-emerald-800 dark:text-emerald-300">Should work</p>
          <ul className="flex flex-wrap gap-1.5">
            <li
              className={`${CHIP} border-dashed bg-muted/60 text-muted-foreground`}
              title="The request's own value is always tested"
            >
              <span className="truncate">
                {!sent || !info ? "not sent" : hidden ? "•••" : showValue({ json: info.json })}
              </span>
              <span className="font-sans text-[10px]">in the request</span>
            </li>
            {field.good.map(({ value }) => chip(value, "good"))}
          </ul>
          <ValueBox info={info} label={`Value that should work for ${label}`} onAdd={add("good")} />
        </div>
        <div className="space-y-2 bg-card p-3">
          <p className="text-xs font-medium text-red-800 dark:text-red-300">Should be rejected</p>
          {automatic.length + field.bad.length > 0 ? (
            <ul className="flex flex-wrap gap-1.5">
              {automatic.map(({ value }) => (
                <li
                  key={JSON.stringify(value)}
                  className={`${CHIP} border-dashed bg-muted/60 text-muted-foreground`}
                >
                  {showValue(value)}
                  <span className="font-sans text-[10px]">required</span>
                </li>
              ))}
              {field.bad.map(({ value, label: text }) => chip(value, "bad", text))}
            </ul>
          ) : (
            <p className="text-xs text-muted-foreground">
              Tick the field as required, or click a value it must refuse.
            </p>
          )}
          <ValueBox
            info={info}
            label={`Value that should be rejected for ${label}`}
            onAdd={add("bad")}
          />
        </div>
      </div>
      {waiting.length > 0 && (
        <div className="border-t bg-muted/20 p-3">
          <p className="mb-1.5 flex items-center gap-1.5 text-xs text-muted-foreground">
            <Sparkles className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            Not placed: should the API take these?
          </p>
          <ul className="flex flex-wrap gap-1.5">
            {waiting.map(({ value, label: text, hint }) => (
              <li
                key={text}
                title={hint}
                className="inline-flex items-center overflow-hidden rounded-md border bg-background text-xs shadow-sm"
              >
                <span className="px-2 py-0.5">{text}</span>
                <button
                  type="button"
                  className={`${PLACE} text-emerald-700 hover:bg-emerald-500/10 dark:text-emerald-300`}
                  aria-label={`${text} should work for ${label}`}
                  title="Should work"
                  onClick={() => edit((f) => addValue(f, value, "good"))}
                >
                  <Check className="h-3 w-3" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className={`${PLACE} text-red-700 hover:bg-red-500/10 dark:text-red-300`}
                  aria-label={`${text} should be rejected for ${label}`}
                  title="Should be rejected"
                  onClick={() => edit((f) => addValue(f, value, "bad", text))}
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className={`${PLACE} text-[10px] text-muted-foreground hover:bg-muted`}
                  aria-label={`Don't offer ${text} for ${label} again`}
                  title="Don't offer this again"
                  onClick={() => edit((f) => dismissValue(f, value))}
                >
                  hide
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

const PLACE =
  "border-l px-1.5 py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

/** The spec's rules for a field in one line. */
function limits(rule: NonNullable<ReturnType<typeof ruleFor>>): string {
  const out: string[] = [];
  if (rule.enum) out.push(`one of ${rule.enum.length}`);
  if (rule.min !== undefined) out.push(`${rule.exclusiveMin ? "above" : "from"} ${rule.min}`);
  if (rule.max !== undefined) out.push(`${rule.exclusiveMax ? "below" : "up to"} ${rule.max}`);
  if (rule.minLength !== undefined) out.push(`at least ${rule.minLength} characters`);
  if (rule.maxLength !== undefined) out.push(`at most ${rule.maxLength} characters`);
  if (rule.pattern) out.push(`pattern ${rule.pattern}`);
  return out.join(", ");
}

/** Places of the table whose field has values to show, in the order they were ticked. */
export const fieldPlaces = (parsed: ParsedCurl): Place[] =>
  (parsed.test_design?.cases?.fields ?? []).map((f) => f.place);
