import { useMemo, useState } from "react";
import { KeyRound, Plus, SlidersHorizontal, Trash2 } from "lucide-react";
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
import {
  renameSetting,
  suiteSecrets,
  suiteSettings,
  variableProblem,
  type SettingRow,
} from "@/lib/design/settings";
import { isOpenHost } from "@/lib/codegen/hosts";
import { envSlug } from "@/lib/parsers/importRequests";
import { isSecretName } from "@/lib/utils/redaction";
import { plural } from "./counts";
import { useWorkspaceApi } from "./WorkspaceContext";

/** A cell that saves when it is left, so one edit is one step of undo. */
function Cell({
  value,
  label,
  placeholder,
  onSave,
  check,
  mono = true,
}: {
  value: string;
  label: string;
  placeholder?: string;
  onSave: (value: string) => void;
  check?: (value: string) => string | null;
  mono?: boolean;
}) {
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <>
      <Input
        key={value}
        defaultValue={value}
        aria-label={label}
        aria-invalid={problem ? true : undefined}
        placeholder={placeholder}
        title={problem ?? undefined}
        className={`h-8 min-w-[9rem] text-xs ${mono ? "font-mono" : "font-medium"} ${problem ? "border-destructive" : ""}`}
        onChange={() => setProblem(null)}
        onBlur={(e) => {
          const next = e.target.value.trim();
          if (next === value) return setProblem(null);
          const wrong = check?.(next) ?? null;
          setProblem(wrong);
          if (!wrong) onSave(next);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
      />
      {problem && (
        <p role="alert" className="mt-0.5 text-[11px] text-destructive">
          {problem}
        </p>
      )}
    </>
  );
}

/** One row per setting, one column per environment. Secrets are listed by name only. */
export default function EnvironmentsDialog({
  onOpenChange,
}: {
  onOpenChange: (open: boolean) => void;
}) {
  const { workspace, announce } = useWorkspaceApi()!;
  const { items, suite, setSuite, change } = workspace;
  const rows = useMemo(() => suiteSettings(items, suite), [items, suite]);
  const secrets = useMemo(() => suiteSecrets(items), [items]);
  const names = new Set([...rows.map((r) => r.name), ...secrets.map((s) => s.name)]);

  const setValue = (at: number, name: string, value: string) =>
    setSuite((s) => ({
      ...s,
      environments: s.environments.map((e, i) => {
        if (i !== at) return e;
        const { [name]: _old, ...rest } = e.values;
        return { ...e, values: value ? { ...rest, [name]: value } : rest };
      }),
    }));

  const add = () => {
    const taken = new Set(suite.environments.map((e) => e.name));
    const name =
      ["qa", "staging", "dev", "prod"].find((n) => !taken.has(n)) ?? `env-${taken.size + 1}`;
    setSuite((s) => ({ ...s, environments: [...s.environments, { name, values: {} }] }));
    announce(`Added the environment ${name}`);
  };

  const rename = (row: SettingRow) => (name: string) =>
    change((doc) => renameSetting(doc, row, name));
  const checkName = (row: SettingRow) => (name: string) =>
    variableProblem(name) ??
    (isSecretName(name) && row.host === undefined
      ? "This is a secret's name. Settings are written into the project's files."
      : names.has(name) && name !== row.name
        ? "Another setting has this name"
        : null);
  const setRequired = (row: SettingRow, required: boolean) => {
    if (row.host !== undefined) {
      const host = row.host;
      setSuite((s) => ({
        ...s,
        hosts: { ...s.hosts, [host]: { ...s.hosts[host], name: row.name, required } },
      }));
      return;
    }
    workspace.updateRequests((parsed) => {
      const sources = parsed.test_design?.sources;
      if (!Object.values(sources ?? {}).some((s) => s.kind === "setting" && s.name === row.name))
        return parsed;
      const next = Object.fromEntries(
        Object.entries(sources!).map(([place, s]) => {
          if (s.kind !== "setting" || s.name !== row.name) return [place, s];
          return [place, { kind: s.kind, name: s.name, ...(required && { required }) }];
        })
      );
      return { ...parsed, test_design: { ...parsed.test_design, sources: next } };
    });
  };

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90vh] max-w-4xl flex-col overflow-hidden">
        <DialogHeader className="shrink-0">
          <DialogTitle className="flex items-center gap-2">
            <SlidersHorizontal className="h-5 w-5 text-primary" aria-hidden="true" />
            Environments
          </DialogTitle>
          <DialogDescription>
            The first column is used unless you run with{" "}
            <code className="font-mono">TEST_ENV=qa</code>. An empty cell uses the value from your
            requests.
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-auto rounded-lg border shadow-sm">
          <table className="w-full border-collapse text-sm">
            <thead className="sticky top-0 z-10 bg-muted text-left text-xs">
              <tr>
                <th scope="col" className="p-2 font-medium">
                  Setting
                </th>
                {suite.environments.map((environment, i) => (
                  <th key={i} scope="col" className="p-2 font-medium">
                    <div className="flex items-start gap-1">
                      <div>
                        <Cell
                          value={environment.name}
                          label={`Name of environment ${i + 1}`}
                          mono={false}
                          check={(name) =>
                            !name || envSlug(name) !== name.toLowerCase()
                              ? "Letters, digits and - only"
                              : suite.environments.some(
                                    (e, j) => j !== i && e.name.toLowerCase() === name.toLowerCase()
                                  )
                                ? "Another environment has this name"
                                : null
                          }
                          onSave={(name) =>
                            setSuite((s) => ({
                              ...s,
                              environments: s.environments.map((e, j) =>
                                j === i ? { ...e, name } : e
                              ),
                            }))
                          }
                        />
                      </div>
                      {i > 0 && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 shrink-0 text-muted-foreground hover:text-destructive"
                          aria-label={`Remove the environment ${environment.name}`}
                          onClick={() =>
                            setSuite((s) => ({
                              ...s,
                              environments: s.environments.filter((_, j) => j !== i),
                            }))
                          }
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  </th>
                ))}
                <th scope="col" className="w-24 p-2 font-medium">
                  No default
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.name} className="border-t align-top hover:bg-muted/30">
                  <th scope="row" className="p-2 text-left font-normal">
                    <Cell
                      value={row.name}
                      label={`Name of the setting ${row.name}`}
                      check={checkName(row)}
                      onSave={rename(row)}
                    />
                    <span className="mt-1 block text-[11px] text-muted-foreground">
                      {row.host !== undefined ? "Host of " : "In "}
                      {plural(row.used.length, "request")}
                    </span>
                  </th>
                  {suite.environments.map((environment, i) => (
                    <td key={i} className="p-2">
                      <Cell
                        value={environment.values[row.name] ?? ""}
                        label={`${row.name} in ${environment.name}`}
                        placeholder={row.value ?? "has to be set"}
                        onSave={(value) => setValue(i, row.name, value)}
                      />
                    </td>
                  ))}
                  <td className="p-2 pt-4">
                    <Checkbox
                      checked={row.value === null}
                      disabled={row.host !== undefined && isOpenHost(row.host)}
                      onCheckedChange={(c) => setRequired(row, !!c)}
                      aria-label={`${row.name} has no default: the tests stop until it is set`}
                    />
                  </td>
                </tr>
              ))}
              {secrets.map((secret) => (
                <tr key={secret.name} className="border-t bg-muted/20 text-xs">
                  <th scope="row" className="p-2 text-left font-normal">
                    <span className="flex items-center gap-2 font-mono">
                      <KeyRound className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                      {secret.name}
                    </span>
                    <span className="mt-1 block text-[11px] text-muted-foreground">
                      In {plural(secret.used.length, "request")}
                    </span>
                  </th>
                  <td colSpan={suite.environments.length + 1} className="p-2 text-muted-foreground">
                    A secret: set it where the tests run. Its value is never written here.
                  </td>
                </tr>
              ))}
              {!rows.length && !secrets.length && (
                <tr>
                  <td colSpan={9} className="p-6 text-center text-muted-foreground">
                    No settings yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">
            To make any other value a setting, press <span className="font-mono">{"{ }"}</span>{" "}
            beside it in the Request tab.
          </p>
          <Button variant="outline" size="sm" className="gap-1.5" onClick={add}>
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Add environment
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
