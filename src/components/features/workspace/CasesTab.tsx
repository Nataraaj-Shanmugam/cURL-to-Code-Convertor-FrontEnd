import { Suspense, lazy, useId, useMemo, useState } from "react";
import { FileSpreadsheet, FlaskConical, Plus, ShieldCheck, Trash2, Wand2 } from "lucide-react";
import { toast } from "sonner";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { usePageHeadingLevel } from "@/components/layout/PageHeading";
import type { ParsedCurl } from "@/types/curl";
import type { CaseTable, Combine } from "@/types/design";
import { MANY_ROWS, showValue } from "@/lib/design/cases";
import { requestCredentials } from "@/lib/design/credentials";
import { addRow, restoreRows, tableOf, withTable } from "@/lib/design/editCases";
import { bodyKind, placePath } from "@/lib/design/places";
import { nameSpecPath, specCases, unknownId, withVariantRows } from "@/lib/design/spec";
import { rejectedStatus } from "@/lib/design/status";
import { variableProblem } from "@/lib/design/settings";
import { Input } from "@/components/ui/input";
import { readStatuses } from "./BulkActions";
import { FieldPicker, FieldValues } from "./CaseFields";
import { infoOf, missingPlaces, placesOf, plural, rowsOf, statusOf } from "./counts";
import { useWorkspaceApi } from "./WorkspaceContext";

const AcceptedRows = lazy(() => import("./CaseRows").then((m) => ({ default: m.AcceptedRows })));
const RejectedRows = lazy(() => import("./CaseRows").then((m) => ({ default: m.RejectedRows })));
const RowMaker = lazy(() => import("./CaseRows").then((m) => ({ default: m.RowMaker })));
const CaseRules = lazy(() => import("./CaseRules"));
const CaseImport = lazy(() => import("./CaseImport"));

const COMBINE: Array<[Combine, string, string]> = [
  ["each", "Each value once", "Every value is in at least one row"],
  ["pairs", "Every pair", "Every two values of different fields meet in a row"],
  ["all", "All", "Every combination"],
];

const LOADING = <div className="h-24 animate-pulse rounded-lg bg-muted" />;

interface CasesTabProps {
  parsed: ParsedCurl;
  itemId: string;
  onChange: (parsed: ParsedCurl) => void;
}

/** Which values should work, which should be rejected, and the rows they make. */
export default function CasesTab({ parsed, onChange }: CasesTabProps) {
  const api = useWorkspaceApi()!;
  const { suite, setSuite } = api.workspace;
  const design = parsed.test_design;
  const table = tableOf(parsed);
  const rows = rowsOf(parsed, suite);
  const places = placesOf(parsed);
  const credentials = useMemo(() => requestCredentials(parsed), [parsed]);
  const kind = useMemo(() => bodyKind(parsed), [parsed]);
  const [making, setMaking] = useState(false);
  const [importing, setImporting] = useState(false);
  const [openFields, setOpenFields] = useState(6);
  const headingId = useId();
  const setTable = (next: CaseTable) => onChange(withTable(parsed, next));

  const accepted = rows?.accepted.length ?? 0;
  const rejected = rows?.rejected.length ?? 0;
  const total = accepted + rejected;
  const method = parsed.method.toUpperCase();
  const fromSpec = useMemo(() => {
    if (!design?.spec?.fields.length && !design?.spec?.variants?.length) return null;
    const next = nameSpecPath(parsed, design.spec.operation);
    const filled = withTable(next, specCases(next));
    if (JSON.stringify(filled.test_design?.cases) === JSON.stringify(design.cases)) return null;
    return { filled, rows: rowsOf(filled, suite) };
  }, [parsed, design, suite]);

  const fields = table.fields;
  const usualBad = rejectedStatus(design, suite);

  return (
    <div className="space-y-4">
      <Card className="overflow-hidden sm:shadow-md">
        <CardHeader className="border-b bg-gradient-to-r from-primary/10 to-transparent pb-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <CardTitle
              as={usePageHeadingLevel()}
              id={headingId}
              className="flex items-center gap-2 text-lg"
            >
              <FlaskConical className="h-5 w-5 text-primary" aria-hidden="true" />
              Data cases
            </CardTitle>
            <div className="flex flex-wrap items-center gap-2">
              {fromSpec && (
                <Button
                  size="sm"
                  className="gap-1.5 shadow-md"
                  onClick={() => {
                    onChange(fromSpec.filled);
                    api.announce("Filled in from the spec");
                  }}
                >
                  <Wand2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Suggest cases from the spec
                  {fromSpec.rows && (
                    <span className="font-normal opacity-90">
                      {fromSpec.rows.accepted.length} + {fromSpec.rows.rejected.length} rows
                    </span>
                  )}
                </Button>
              )}
              <Button
                size="sm"
                variant="outline"
                className="gap-1.5"
                aria-expanded={importing}
                onClick={() => setImporting((v) => !v)}
              >
                <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
                From a file
              </Button>
            </div>
          </div>
          <p role="status" className="text-sm text-muted-foreground">
            {total
              ? `${plural(accepted, "row")} should work, ${rejected} should be rejected.${
                  method === "POST" && accepted > 0
                    ? ` Creates about ${accepted} on every run.`
                    : ""
                }${total >= MANY_ROWS ? " That is a lot of requests for one run." : ""}`
              : "Tick the fields to vary, then give them values that should work and values that should be rejected."}
          </p>
        </CardHeader>
        <CardContent className="space-y-5 pt-5">
          {importing && (
            <Suspense fallback={LOADING}>
              <CaseImport
                parsed={parsed}
                onImport={(next, count) => {
                  onChange(next);
                  setImporting(false);
                  toast.success(`${plural(count, "row")} read from the file`);
                }}
              />
            </Suspense>
          )}
          {rows?.problem && <Alert variant="destructive">{rows.problem}</Alert>}
          {(kind === "file" || kind === "text") && (
            <Alert variant="warning">
              {kind === "file"
                ? "The body is read from a file, so its fields can't be told apart. The address, headers and access can still vary."
                : "The body is plain text, so its fields can't be told apart. The address, headers and access can still vary."}
            </Alert>
          )}
          {design?.spec?.variants && design.spec.variants.length > 1 && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <label htmlFor={`${headingId}-kind`}>
                The spec allows several kinds of body. This request is
              </label>
              <select
                id={`${headingId}-kind`}
                className="h-8 rounded-md border border-input bg-background px-2 text-sm"
                value={design.spec.variant ?? 0}
                onChange={(e) =>
                  onChange({
                    ...parsed,
                    test_design: {
                      ...design,
                      spec: { ...design.spec!, variant: Number(e.target.value) },
                    },
                  })
                }
              >
                {design.spec.variants.map((v, i) => (
                  <option key={i} value={i}>
                    {v.name || `kind ${i + 1}`}
                  </option>
                ))}
              </select>
              <Button
                variant="outline"
                size="sm"
                disabled={withVariantRows(parsed) === parsed}
                onClick={() => onChange(withVariantRows(parsed))}
              >
                Add the other kinds as rows
              </Button>
            </div>
          )}

          <section aria-labelledby={`${headingId}-fields`} className="space-y-2">
            <h3 id={`${headingId}-fields`} className="text-sm font-semibold">
              1. Fields
            </h3>
            <FieldPicker parsed={parsed} onChange={onChange} />
          </section>

          {fields.length > 0 && (
            <section aria-labelledby={`${headingId}-values`} className="space-y-2">
              <h3 id={`${headingId}-values`} className="text-sm font-semibold">
                2. Values
              </h3>
              <div className="space-y-3">
                {fields.slice(0, openFields).map((field) => (
                  <FieldValues
                    key={field.place}
                    parsed={parsed}
                    onChange={onChange}
                    field={field}
                  />
                ))}
              </div>
              {fields.length > openFields && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-xs"
                  onClick={() => setOpenFields((n) => n + 20)}
                >
                  Show the values of {Math.min(20, fields.length - openFields)} more fields
                </Button>
              )}
              <BadStatus
                value={suite.badValueStatus}
                fromSpec={usualBad.join() !== suite.badValueStatus.join() ? usualBad : null}
                onChange={(badValueStatus) => setSuite((s) => ({ ...s, badValueStatus }))}
              />
            </section>
          )}

          {fields.length > 1 && (
            <Suspense fallback={LOADING}>
              <CaseRules parsed={parsed} rows={rows} onChange={onChange} />
            </Suspense>
          )}

          <AccessRows parsed={parsed} table={table} credentials={credentials} onChange={setTable} />

          <section aria-labelledby={`${headingId}-rows`} className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 id={`${headingId}-rows`} className="text-sm font-semibold">
                Rows
              </h3>
              <div className="flex flex-wrap items-center gap-2">
                {table.deleted.length > 0 && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-8 text-xs"
                    onClick={() => onChange(restoreRows(parsed))}
                  >
                    Bring back {plural(table.deleted.length, "deleted row")}
                  </Button>
                )}
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 gap-1.5 text-xs"
                  aria-expanded={making}
                  onClick={() => setMaking((v) => !v)}
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  Row by hand
                </Button>
              </div>
            </div>
            {rows && fields.some((f) => f.good.length > 0) && (
              <div
                role="radiogroup"
                aria-label="How the values that should work are combined"
                className="inline-flex flex-wrap gap-1 rounded-lg bg-muted p-1 shadow-inner"
              >
                {COMBINE.map(([id, label, hint]) => (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={table.combine === id}
                    title={hint}
                    onClick={() => setTable({ ...table, combine: id })}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium transition-shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                      table.combine === id
                        ? "bg-background text-foreground shadow"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {label}{" "}
                    <span className="font-mono">{rows.counts[id].toLocaleString("en-US")}</span>
                  </button>
                ))}
              </div>
            )}
            {rows && rows.impossible.length > 0 && (
              <Alert variant="warning">
                {rows.impossible
                  .map(
                    (v) =>
                      `${showValue(v.value, !!infoOf(parsed, v.place)?.secret)} of ${placePath(v.place)} never appears: rule ${v.rule}.`
                  )
                  .join(" ")}
              </Alert>
            )}
            <Suspense fallback={LOADING}>
              {making && (
                <RowMaker
                  parsed={parsed}
                  places={[...places, ...missingPlaces(parsed)].filter((p) => p.place !== "")}
                  onAdd={(group, set) => {
                    onChange(addRow(parsed, group, { name: "", set }));
                    api.announce("Row added");
                  }}
                />
              )}
              {rows && accepted > 0 && (
                <div className="space-y-1.5">
                  <h4 className="text-xs font-medium text-emerald-800 dark:text-emerald-300">
                    Should work ({accepted}), expects {statusOf(parsed).join(" or ")}
                  </h4>
                  <AcceptedRows
                    parsed={parsed}
                    rows={rows}
                    onChange={onChange}
                    announce={api.announce}
                  />
                </div>
              )}
              {rows && rejected > 0 && (
                <div className="space-y-1.5">
                  <h4 className="text-xs font-medium text-red-800 dark:text-red-300">
                    Should be rejected ({rejected}), expects {usualBad.join(" or ")}
                  </h4>
                  <RejectedRows
                    parsed={parsed}
                    rows={rows}
                    usual={usualBad}
                    onChange={onChange}
                    announce={api.announce}
                  />
                </div>
              )}
            </Suspense>
          </section>

          <Parked parsed={parsed} onChange={onChange} />
        </CardContent>
      </Card>
    </div>
  );
}

/** Asked once for the whole suite. */
function BadStatus({
  value,
  fromSpec,
  onChange,
}: {
  value: number[];
  fromSpec: number[] | null;
  onChange: (value: number[]) => void;
}) {
  const known = ["400", "422", "400,422"];
  const now = value.join();
  const [other, setOther] = useState(!known.includes(now));
  const [problem, setProblem] = useState("");
  return (
    <div className="space-y-1 rounded-lg border bg-muted/30 p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="bad-status">What does this API answer to a bad value?</label>
        <select
          id="bad-status"
          className="h-8 rounded-md border border-input bg-background px-2 text-sm"
          value={other ? "other" : now}
          onChange={(e) => {
            setOther(e.target.value === "other");
            if (e.target.value !== "other") onChange(e.target.value.split(",").map(Number));
          }}
        >
          <option value="400">400</option>
          <option value="422">422</option>
          <option value="400,422">400 or 422 (weaker check)</option>
          <option value="other">Other</option>
        </select>
        {other && (
          <Input
            defaultValue={value.join(", ")}
            aria-label="Statuses for a bad value"
            aria-invalid={problem ? true : undefined}
            className="h-8 w-28 font-mono text-xs"
            onBlur={(e) => {
              const read = readStatuses(e.target.value);
              setProblem(typeof read === "string" ? read : "");
              if (typeof read !== "string") onChange(read);
            }}
          />
        )}
      </div>
      {problem && (
        <p role="alert" className="text-xs text-destructive">
          {problem}
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        {fromSpec
          ? `The spec documents ${fromSpec.join(" or ")} for this request, so that is used here.`
          : "Used for every request of the suite, unless its spec or the row says otherwise."}
      </p>
    </div>
  );
}

function StatusInput({
  value,
  label,
  onSave,
}: {
  value: number[];
  label: string;
  onSave: (value: number[]) => void;
}) {
  return (
    <Input
      key={value.join()}
      defaultValue={value.join(", ")}
      aria-label={label}
      className="h-7 w-20 font-mono text-xs"
      onBlur={(e) => {
        const read = readStatuses(e.target.value);
        if (typeof read === "string") e.target.value = value.join(", ");
        else if (read.join() !== value.join()) onSave(read);
      }}
    />
  );
}

/** Requests without credentials, with wrong ones and as somebody else, and IDs that don't exist. */
function AccessRows({
  parsed,
  table,
  credentials,
  onChange,
}: {
  parsed: ParsedCurl;
  table: CaseTable;
  credentials: ReturnType<typeof requestCredentials>;
  onChange: (table: CaseTable) => void;
}) {
  const access = table.access ?? {};
  const paths = placesOf(parsed).filter((p) => p.kind === "path");
  const setAccess = (next: NonNullable<CaseTable["access"]>) => {
    const { access: _old, ...rest } = table;
    onChange(Object.keys(next).length ? { ...rest, access: next } : rest);
  };
  const toggle = (key: "none" | "wrong" | "other", on: boolean) => {
    const { [key]: _old, ...rest } = access;
    if (!on) return setAccess(rest);
    if (key === "other")
      setAccess({ ...rest, other: { expected: [403], env: "OTHER_USER_TOKEN" } });
    else setAccess({ ...rest, [key]: { expected: [401] } });
  };
  if (!credentials.places.length && !credentials.unlisted.length && !paths.length) return null;
  const touched = credentials.places.map((c) => placePath(c.place)).join(", ");
  const line = "flex flex-wrap items-center gap-2 text-sm";
  return (
    <section aria-label="Access and unknown IDs" className="space-y-2">
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <ShieldCheck className="h-4 w-4 text-primary" aria-hidden="true" />
        Access and unknown IDs
      </h3>
      <div className="space-y-2 rounded-lg border p-3 shadow-sm">
        {credentials.places.length > 0 && (
          <>
            <p className="text-xs text-muted-foreground">Changes {touched}.</p>
            {(
              [
                ["none", "No credentials"],
                ["wrong", "Wrong credentials"],
                ["other", "Another user"],
              ] as const
            ).map(([key, label]) => (
              <div key={key} className={line}>
                <label className="flex cursor-pointer items-center gap-2">
                  <Checkbox checked={!!access[key]} onCheckedChange={(c) => toggle(key, !!c)} />
                  {label}
                </label>
                {access[key] && (
                  <StatusInput
                    value={access[key].expected}
                    label={`Expected status: ${label.toLowerCase()}`}
                    onSave={(expected) =>
                      setAccess({ ...access, [key]: { ...access[key], expected } } as typeof access)
                    }
                  />
                )}
                {key === "other" && access.other && (
                  <Input
                    key={access.other.env}
                    defaultValue={access.other.env}
                    aria-label="Variable with the other user's token"
                    className="h-7 w-48 font-mono text-xs"
                    onBlur={(e) => {
                      const env = e.target.value.trim();
                      if (variableProblem(env)) e.target.value = access.other!.env;
                      else if (env !== access.other!.env)
                        setAccess({ ...access, other: { ...access.other!, env } });
                    }}
                  />
                )}
              </div>
            ))}
          </>
        )}
        {credentials.unlisted.length > 0 && (
          <p className="text-xs text-muted-foreground">
            No such rows for {credentials.unlisted.join(" and ")}: a refused sign-in there gives no
            status to check.
          </p>
        )}
        {paths.map((p) => {
          const id = table.unknownIds?.find((u) => u.place === p.place);
          const others = (table.unknownIds ?? []).filter((u) => u.place !== p.place);
          return (
            <div key={p.place} className={line}>
              <label className="flex cursor-pointer items-center gap-2">
                <Checkbox
                  checked={!!id}
                  onCheckedChange={(c) =>
                    onChange({
                      ...table,
                      unknownIds: c
                        ? [
                            ...others,
                            {
                              place: p.place,
                              value: unknownId(JSON.parse(p.json) as string),
                              expected: [404],
                            },
                          ]
                        : others,
                    })
                  }
                />
                A {p.label} that doesn&apos;t exist
              </label>
              {id && (
                <>
                  <Input
                    key={id.value}
                    defaultValue={id.value}
                    aria-label={`A ${p.label} that doesn't exist`}
                    className="h-7 w-48 font-mono text-xs"
                    onBlur={(e) => {
                      const value = e.target.value.trim();
                      if (value && value !== id.value)
                        onChange({ ...table, unknownIds: [...others, { ...id, value }] });
                    }}
                  />
                  <StatusInput
                    value={id.expected}
                    label={`Expected status: unknown ${p.label}`}
                    onSave={(expected) =>
                      onChange({ ...table, unknownIds: [...others, { ...id, expected }] })
                    }
                  />
                </>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** What belongs to fields the request no longer has: kept, and back in the code when the field is. */
function Parked({ parsed, onChange }: { parsed: ParsedCurl; onChange: (p: ParsedCurl) => void }) {
  const parked = parsed.test_design?.parked;
  if (!parked) return null;
  const names = [
    ...parked.fields.map((f) => placePath(f.place)),
    ...(parked.checks.length ? [plural(parked.checks.length, "check")] : []),
    ...(parked.pinned.length ? [plural(parked.pinned.length, "row")] : []),
    ...(parked.rules.length ? [plural(parked.rules.length, "rule")] : []),
  ];
  return (
    <section className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed p-3 text-sm">
      <p>
        <span className="font-medium">No longer in the request:</span>{" "}
        <span className="text-muted-foreground">
          {names.join(", ")}. Kept, left out of the code, and back when the field is.
        </span>
      </p>
      <Button
        variant="ghost"
        size="sm"
        className="gap-1.5 text-xs text-destructive hover:text-destructive"
        onClick={() => {
          const { parked: _old, ...design } = parsed.test_design!;
          onChange({ ...parsed, test_design: design });
        }}
      >
        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
        Forget them
      </Button>
    </section>
  );
}
