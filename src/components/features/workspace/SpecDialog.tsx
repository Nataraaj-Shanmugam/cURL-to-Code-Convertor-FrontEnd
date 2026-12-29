import { useMemo, useState } from "react";
import { BookOpenCheck, Check, Minus } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { withTable } from "@/lib/design/editCases";
import { matchSpec } from "@/lib/design/compare";
import { coverage, nameSpecPath, specCases, type SpecOperation } from "@/lib/design/spec";
import { rejectedStatus } from "@/lib/design/status";
import { plural, rowsOf, statusOf } from "./counts";
import PasteOrFile from "./PasteOrFile";
import { readVersion } from "./readFile";
import { useWorkspaceApi } from "./WorkspaceContext";

/** The API's own description: attach it to the requests here, and see which documented answers have a case. */
export default function SpecDialog({
  onOpenChange,
  operations: loaded,
  onOperations,
}: {
  onOpenChange: (open: boolean) => void;
  /** Read earlier in this visit; the file itself is not kept. */
  operations: SpecOperation[] | null;
  onOperations: (operations: SpecOperation[]) => void;
}) {
  const { workspace, announce } = useWorkspaceApi()!;
  const { items, suite, updateRequests } = workspace;
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [note, setNote] = useState("");

  // Without the file, the operations the requests remember are enough for a list of their own.
  const operations = useMemo<SpecOperation[]>(() => {
    if (loaded) return loaded;
    const seen = new Map<string, SpecOperation>();
    for (const { parsed } of items) {
      const rules = parsed.test_design?.spec;
      if (!rules?.operation || seen.has(rules.operation)) continue;
      const [method = "", path = ""] = rules.operation.split(" ");
      seen.set(rules.operation, { method, path, name: rules.operation, rules });
    }
    return [...seen.values()];
  }, [loaded, items]);
  const matched = useMemo(() => matchSpec(items, operations), [items, operations]);
  const unmatched = items.filter((i) => !matched.has(i.id));
  const withoutRules = items.filter(
    (i) => matched.has(i.id) && i.parsed.test_design?.spec !== matched.get(i.id)!.rules
  );
  const rows = useMemo(
    () =>
      coverage(
        operations,
        items
          .filter((i) => !i.parsed.test_design?.off)
          .map((i) => {
            const made = rowsOf(i.parsed, suite);
            const bad = rejectedStatus(i.parsed.test_design, suite);
            return {
              name: i.name,
              parsed: i.parsed,
              expected: [
                ...statusOf(i.parsed),
                ...(made?.rejected ?? []).flatMap((r) => r.expected ?? bad),
                ...(made?.accepted ?? []).flatMap((r) => r.expected ?? []),
              ],
            };
          })
      ),
    [operations, items, suite]
  );
  const asked = rows.reduce((n, r) => n + r.statuses.length, 0);
  const covered = rows.reduce(
    (n, r) => n + (r.request ? r.statuses.filter((s) => s.covered).length : 0),
    0
  );

  const read = async (text: string) => {
    setBusy(true);
    setProblem("");
    try {
      const result = await readVersion(text);
      if ("problem" in result) setProblem(result.problem);
      else if (!result.operations) setProblem("This is not an OpenAPI or Swagger file.");
      else {
        onOperations(result.operations);
        const found = matchSpec(items, result.operations);
        updateRequests((parsed, item) => {
          const op = found.get(item.id);
          return op
            ? { ...parsed, test_design: { ...parsed.test_design, spec: op.rules } }
            : parsed;
        });
        setNote(`The rules of ${plural(found.size, "request")} are attached.`);
      }
    } catch (e) {
      setProblem(e instanceof Error ? e.message : "This could not be read.");
    } finally {
      setBusy(false);
    }
  };

  const suggest = () => {
    updateRequests((parsed) => {
      const { spec, off } = parsed.test_design ?? {};
      if (!spec?.operation || off || (!spec.fields.length && !spec.variants?.length)) return parsed;
      const next = nameSpecPath(parsed, spec.operation);
      return withTable(next, specCases(next));
    });
    announce("Cases filled in from the spec for every request it describes");
    setNote("Cases are filled in from the spec. Look them over in each request's Data cases tab.");
  };

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90vh] max-w-3xl flex-col overflow-hidden">
        <DialogHeader className="shrink-0">
          <DialogTitle className="flex items-center gap-2">
            <BookOpenCheck className="h-5 w-5 text-primary" aria-hidden="true" />
            API spec
          </DialogTitle>
          <DialogDescription>
            An OpenAPI or Swagger file gives limits, required fields, expected statuses and the
            shape of the answers to the requests it describes.
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
          {note && <Alert variant="success">{note}</Alert>}
          <details open={!operations.length} className="rounded-lg border">
            <summary className="cursor-pointer px-3 py-2 text-sm font-medium">
              {operations.length ? "Attach another file" : "Attach the file"}
            </summary>
            <div className="border-t p-3">
              <PasteOrFile
                label="OpenAPI or Swagger file"
                placeholder="Paste the OpenAPI or Swagger file, JSON or YAML"
                button="Attach"
                accept=".json,.yaml,.yml"
                busy={busy}
                problem={problem}
                onRead={(text) => void read(text)}
              />
              <p className="mt-2 text-xs text-muted-foreground">
                What you changed by hand stays. References to other files are not followed: put
                everything in one file first.
              </p>
            </div>
          </details>
          {operations.length > 0 && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm" role="status">
                  {covered} of {asked} documented answers have a case.
                  {withoutRules.length > 0 &&
                    ` ${plural(withoutRules.length, "request")} not attached yet.`}
                </p>
                <Button size="sm" onClick={suggest}>
                  Suggest cases for all
                </Button>
              </div>
              <div className="overflow-x-auto rounded-lg border shadow-sm">
                <table className="w-full text-xs">
                  <thead className="bg-muted text-left">
                    <tr>
                      <th scope="col" className="p-2 font-medium">
                        Operation
                      </th>
                      <th scope="col" className="p-2 font-medium">
                        Documented answers
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr key={row.operation} className="border-t align-top">
                        <th scope="row" className="p-2 text-left font-normal">
                          <span className="font-mono">{row.operation}</span>
                          <span className="block text-muted-foreground">
                            {row.request ?? "No request here"}
                          </span>
                        </th>
                        <td className="p-2">
                          <ul className="flex flex-wrap gap-1.5">
                            {row.statuses.map(({ status, covered: has }) => {
                              const ok = has && row.request !== null;
                              return (
                                <li
                                  key={status}
                                  className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono shadow-sm ${
                                    ok
                                      ? "border-success/40 bg-success/10 text-success"
                                      : "border-dashed text-muted-foreground"
                                  }`}
                                >
                                  {ok ? (
                                    <Check className="h-3 w-3" aria-hidden="true" />
                                  ) : (
                                    <Minus className="h-3 w-3" aria-hidden="true" />
                                  )}
                                  {status}
                                  <span className="sr-only">{ok ? "has a case" : "no case"}</span>
                                </li>
                              );
                            })}
                          </ul>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-xs text-muted-foreground">
                Answers a test can&apos;t cause when it likes, such as 429 and 5xx, are left out.
              </p>
              {unmatched.length > 0 && (
                <Alert variant="warning">
                  Not in the spec:{" "}
                  {unmatched
                    .slice(0, 8)
                    .map((i) => i.name)
                    .join(", ")}
                  {unmatched.length > 8 && ` and ${unmatched.length - 8} more`}.
                </Alert>
              )}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
