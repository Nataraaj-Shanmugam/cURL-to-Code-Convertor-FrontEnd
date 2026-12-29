import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import type { ParsedCurl } from "@/types/curl";
import type { CaseRule, CaseValue, Place, RuleTest } from "@/types/design";
import { sameValue, showValue, type ExpandedCases } from "@/lib/design/cases";
import { withTable } from "@/lib/design/editCases";
import { newId } from "@/lib/design/importDesign";
import { placePath } from "@/lib/design/places";
import { infoOf } from "./counts";

const SELECT = "h-8 min-w-0 rounded-md border border-input bg-background px-2 text-xs";

interface CaseRulesProps {
  parsed: ParsedCurl;
  rows: ExpandedCases | null;
  onChange: (parsed: ParsedCurl) => void;
}

/** "When country is IN, currency is INR", and values that never go together. */
export default function CaseRules({ parsed, rows, onChange }: CaseRulesProps) {
  const table = parsed.test_design!.cases!;
  const places = table.fields.map((f) => f.place);
  const [draft, setDraft] = useState<Omit<CaseRule, "id"> | null>(null);
  const setRules = (rules: CaseRule[]) => onChange(withTable(parsed, { ...table, rules }));

  /** The values a rule can speak of: the request's own and the ones listed under "Should work". */
  const valuesOf = (place: Place): CaseValue[] => {
    const info = infoOf(parsed, place);
    const field = table.fields.find((f) => f.place === place);
    const own: CaseValue[] = info ? [{ json: info.json }] : [];
    return [...own, ...(field?.good ?? []).map((g) => g.value)].filter(
      (v, i, all) => all.findIndex((x) => sameValue(x, v)) === i
    );
  };
  /** A secret has no place on the screen; its values go by their position. */
  const say = (place: Place, value: CaseValue) => {
    const info = infoOf(parsed, place);
    if (!info?.secret && !info?.holds) return showValue(value);
    if ("json" in value && sameValue(value, { json: info.json })) return "•••";
    const n = valuesOf(place).findIndex((v) => sameValue(v, value));
    const shown = showValue(value, true);
    return shown === "another value" && n > 0 ? `${shown} (${n})` : shown;
  };
  const words = ({ place, test }: CaseRule["when"]) =>
    "values" in test
      ? `is one of ${test.values.map((v) => say(place, v)).join(", ")}`
      : `${test.op === "is" ? "is" : "is not"} ${say(place, test.value)}`;

  const begin = () => {
    const [a, b] = places;
    if (a === undefined || b === undefined) return;
    setDraft({
      kind: "then",
      when: { place: a, test: { op: "is", value: valuesOf(a)[0] ?? { absent: true } } },
      then: { place: b, test: { op: "is", value: valuesOf(b)[0] ?? { absent: true } } },
    });
  };

  const side = (key: "when" | "then", label: string) => {
    const { place, test } = draft![key];
    const values = valuesOf(place);
    const chosen = "values" in test ? test.values : [test.value];
    const set = (next: { place: Place; test: RuleTest }) => setDraft({ ...draft!, [key]: next });
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span className="w-12 shrink-0">{label}</span>
        <select
          aria-label={`${label}: field`}
          className={`${SELECT} font-mono`}
          value={place}
          onChange={(e) =>
            set({
              place: e.target.value,
              test: { op: "is", value: valuesOf(e.target.value)[0] ?? { absent: true } },
            })
          }
        >
          {places.map((p) => (
            <option key={p} value={p}>
              {placePath(p)}
            </option>
          ))}
        </select>
        <select
          aria-label={`${label}: comparison`}
          className={SELECT}
          value={test.op}
          onChange={(e) => {
            const op = e.target.value as RuleTest["op"];
            set({
              place,
              test: op === "oneOf" ? { op, values: chosen } : { op, value: chosen[0]! },
            });
          }}
        >
          <option value="is">is</option>
          <option value="isNot">is not</option>
          <option value="oneOf">is one of</option>
        </select>
        {test.op === "oneOf" ? (
          <span className="flex flex-wrap gap-2">
            {values.map((v, i) => (
              <label key={i} className="flex cursor-pointer items-center gap-1 font-mono">
                <Checkbox
                  checked={chosen.some((c) => sameValue(c, v))}
                  onCheckedChange={(c) => {
                    const next = c ? [...chosen, v] : chosen.filter((x) => !sameValue(x, v));
                    if (next.length) set({ place, test: { op: "oneOf", values: next } });
                  }}
                />
                {say(place, v)}
              </label>
            ))}
          </span>
        ) : (
          <select
            aria-label={`${label}: value`}
            className={`${SELECT} font-mono`}
            value={values.findIndex((v) => sameValue(v, chosen[0]!))}
            onChange={(e) =>
              set({ place, test: { op: test.op, value: values[Number(e.target.value)]! } })
            }
          >
            {values.map((v, i) => (
              <option key={i} value={i}>
                {say(place, v)}
              </option>
            ))}
          </select>
        )}
      </div>
    );
  };

  return (
    <section aria-label="Rules between fields" className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Rules between fields</h3>
        {!draft && (
          <Button variant="outline" size="sm" className="h-8 gap-1.5 text-xs" onClick={begin}>
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Add a rule
          </Button>
        )}
      </div>
      {table.rules.length > 0 && (
        <ol className="divide-y rounded-lg border text-xs shadow-sm">
          {table.rules.map((rule, i) => (
            <li key={rule.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/15 text-[11px] font-semibold text-primary">
                {i + 1}
              </span>
              <span className="min-w-[12rem] flex-1">
                {rule.kind === "then" ? "When " : "Never together: "}
                <code className="font-mono">{placePath(rule.when.place)}</code> {words(rule.when)}
                {rule.kind === "then" ? ", " : " and "}
                <code className="font-mono">{placePath(rule.then.place)}</code> {words(rule.then)}
              </span>
              <label className="flex cursor-pointer items-center gap-1.5">
                <Checkbox
                  checked={!!rule.breakIt}
                  onCheckedChange={(c) =>
                    setRules(
                      table.rules.map((r) => {
                        if (r.id !== rule.id) return r;
                        const { breakIt: _old, ...rest } = r;
                        return c ? { ...rest, breakIt: true } : rest;
                      })
                    )
                  }
                />
                Also send a row that breaks it
              </label>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 text-destructive hover:text-destructive"
                aria-label={`Delete rule ${i + 1}`}
                onClick={() => setRules(table.rules.filter((r) => r.id !== rule.id))}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </li>
          ))}
        </ol>
      )}
      {!table.rules.length && !draft && rows && (
        <p className="text-xs text-muted-foreground">
          Some values only go together: when country is IN, currency is INR.
        </p>
      )}
      {draft && (
        <div className="space-y-2 rounded-lg border bg-muted/30 p-3 text-xs shadow-inner">
          <select
            aria-label="Kind of rule"
            className={SELECT}
            value={draft.kind}
            onChange={(e) => setDraft({ ...draft, kind: e.target.value as CaseRule["kind"] })}
          >
            <option value="then">When … then …</option>
            <option value="never">These never go together</option>
          </select>
          {side("when", draft.kind === "then" ? "When" : "This")}
          {side("then", draft.kind === "then" ? "Then" : "And")}
          <div className="flex justify-end gap-2">
            <Button
              variant="ghost"
              size="sm"
              className="h-8 text-xs"
              onClick={() => setDraft(null)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              className="h-8 text-xs"
              disabled={draft.when.place === draft.then.place}
              onClick={() => {
                setRules([...table.rules, { ...draft, id: newId("rule") }]);
                setDraft(null);
              }}
            >
              Add rule
            </Button>
          </div>
          {draft.when.place === draft.then.place && (
            <p className="text-muted-foreground">Pick two different fields.</p>
          )}
        </div>
      )}
    </section>
  );
}
