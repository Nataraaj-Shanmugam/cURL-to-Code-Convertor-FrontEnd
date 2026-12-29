import { useId, useMemo, useState, type ReactNode } from "react";
import { Eraser, FileKey2, KeyRound, Pencil, PenLine, Server, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import type { ParsedCurl } from "@/types/curl";
import type { TestDesign } from "@/types/design";
import { hostSettings } from "@/lib/codegen/hosts";
import { browserHeaders } from "@/lib/curl/browserHeaders";
import {
  fixPathPart,
  looksLikeId,
  namePathPart,
  pathParts,
  setPathValue,
  suggestPathName,
  type PathPart,
} from "@/lib/design/sources";
import { deriveItemName } from "@/lib/hooks/useBatchEditor";
import { MASK, isSecretName } from "@/lib/utils/redaction";
import { readStatuses, readTags } from "./BulkActions";
import { plural, statusOf } from "./counts";
import { useWorkspaceApi } from "./WorkspaceContext";

/** What a request has beside its cURL: the test's name and status, the variables of its address, its certificate. */
export default function RequestExtras({
  parsed,
  itemId,
  onChange,
}: {
  parsed: ParsedCurl;
  itemId: string;
  onChange: (parsed: ParsedCurl) => void;
}) {
  const { workspace, open } = useWorkspaceApi()!;
  const design = parsed.test_design;
  const setDesign = (patch: Partial<TestDesign>) => {
    const next: Record<string, unknown> = { ...design, ...patch };
    for (const [key, value] of Object.entries(patch)) if (value === undefined) delete next[key];
    onChange({ ...parsed, test_design: next as TestDesign });
  };
  const id = useId();
  const [statusProblem, setStatusProblem] = useState("");
  const status = statusOf(parsed);
  const setting = useMemo(
    () =>
      hostSettings(
        workspace.items.map((i) => i.parsed.base_url || ""),
        workspace.suite.hosts
      ).get(parsed.base_url || ""),
    [workspace.items, workspace.suite.hosts, parsed.base_url]
  );
  const extraHeaders = useMemo(() => browserHeaders(parsed).length, [parsed]);
  const ssl = (parsed.ssl_config?.basic ?? {}) as Record<string, unknown>;
  const hasCertificate = !!(ssl.cert || ssl.cacert || ssl.key);
  const [certificate, setCertificate] = useState(false);
  const sigv4 = !!(parsed.auth_config as Record<string, unknown> | undefined)?.aws_sigv4;
  const index = workspace.items.findIndex((i) => i.id === itemId);

  return (
    <div className="mb-3 space-y-2.5 rounded-lg border bg-gradient-to-b from-muted/60 to-card p-3 shadow-sm">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-[12rem] flex-1">
          <label htmlFor={`${id}name`} className="mb-1 block text-xs text-muted-foreground">
            Test name
          </label>
          <Input
            key={design?.name ?? ""}
            id={`${id}name`}
            defaultValue={design?.name ?? ""}
            placeholder={deriveItemName(parsed, Math.max(index, 0))}
            className="h-8 bg-background text-sm"
            onBlur={(e) => {
              const name = e.target.value.trim();
              if (name !== (design?.name ?? "")) setDesign({ name: name || undefined });
            }}
          />
        </div>
        <div className="w-28">
          <label htmlFor={`${id}status`} className="mb-1 block text-xs text-muted-foreground">
            Expected status
          </label>
          <Input
            key={status.join()}
            id={`${id}status`}
            defaultValue={status.join(" or ")}
            className="h-8 bg-background font-mono text-sm"
            aria-invalid={statusProblem ? true : undefined}
            aria-describedby={statusProblem ? `${id}status-error` : undefined}
            onChange={() => setStatusProblem("")}
            onBlur={(e) => {
              const read = readStatuses(e.target.value);
              if (typeof read === "string") return setStatusProblem(read);
              if (read.join() !== status.join()) setDesign({ status: read });
            }}
          />
          {statusProblem && (
            <p
              id={`${id}status-error`}
              role="alert"
              className="mt-0.5 text-[11px] text-destructive"
            >
              {statusProblem}
            </p>
          )}
        </div>
        <div className="w-40">
          <label htmlFor={`${id}tags`} className="mb-1 block text-xs text-muted-foreground">
            Tags
          </label>
          <Input
            key={design?.tags?.join() ?? ""}
            id={`${id}tags`}
            defaultValue={design?.tags?.join(", ") ?? ""}
            placeholder="smoke, PAY-123"
            className="h-8 bg-background font-mono text-xs"
            onBlur={(e) => {
              const tags = readTags(e.target.value);
              if (tags.join() !== (design?.tags ?? []).join())
                setDesign({ tags: tags.length ? tags : undefined });
            }}
          />
        </div>
        <label className="mt-5 flex h-8 cursor-pointer items-center gap-2 text-xs">
          <Checkbox
            checked={!!design?.off}
            onCheckedChange={(c) => setDesign({ off: c ? true : undefined })}
          />
          Leave out of the code
        </label>
      </div>

      <Address
        parsed={parsed}
        setting={setting}
        onHost={() => open({ kind: "environments" })}
        onChange={onChange}
        onSource={(name) => open({ kind: "source", item: itemId, place: `path ${name}` })}
        beside={
          !hasCertificate &&
          !certificate && (
            <Button
              variant="ghost"
              size="sm"
              className="-my-1 h-6 gap-1.5 px-2 text-xs text-muted-foreground"
              onClick={() => setCertificate(true)}
            >
              <FileKey2 className="h-3.5 w-3.5" aria-hidden="true" />
              Add client certificate
            </Button>
          )
        }
      />

      {(hasCertificate || certificate) && (
        <Certificate ssl={ssl} parsed={parsed} onChange={onChange} />
      )}

      <div className="flex flex-wrap gap-2 empty:hidden">
        {extraHeaders > 0 && (
          <Button
            variant="outline"
            size="sm"
            className="h-7 gap-1.5 text-xs"
            onClick={() => open({ kind: "headers" })}
          >
            <Eraser className="h-3.5 w-3.5" aria-hidden="true" />
            Remove {plural(extraHeaders, "browser header")}?
          </Button>
        )}
        {sigv4 && (
          <Button
            variant="outline"
            size="sm"
            className="h-7 gap-1.5 text-xs"
            title="Your code gets the finished request and returns the headers to add"
            onClick={() =>
              onChange({
                ...parsed,
                auth_config: undefined,
                headers: { ...parsed.headers, Authorization: "AWS4-HMAC-SHA256" },
                test_design: {
                  ...design,
                  sources: { ...design?.sources, "header Authorization": { kind: "custom" } },
                },
              })
            }
          >
            <PenLine className="h-3.5 w-3.5" aria-hidden="true" />
            Sign AWS requests with my own code
          </Button>
        )}
      </div>
    </div>
  );
}

function Address({
  parsed,
  setting,
  onHost,
  onChange,
  onSource,
  beside,
}: {
  parsed: ParsedCurl;
  /** What stands on the line above the address. */
  beside: ReactNode;
  setting: string | undefined;
  onHost: () => void;
  onChange: (parsed: ParsedCurl) => void;
  onSource: (name: string) => void;
}) {
  const labelId = useId();
  const parts = pathParts(parsed);
  const [editing, setEditing] = useState<number | null>(null);
  const part = parts.find((p) => p.index === editing);
  return (
    <div>
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground" id={labelId}>
          Address: choose a part to make it a variable
        </p>
        {beside}
      </div>
      <div
        role="group"
        aria-labelledby={labelId}
        className="flex flex-wrap items-center gap-1 rounded-md border bg-background p-1.5 font-mono text-xs shadow-inner"
      >
        <button
          type="button"
          onClick={onHost}
          title={`${parsed.base_url || "No host"}: change its name and its value per environment`}
          className="inline-flex items-center gap-1.5 rounded border border-primary/30 bg-primary/5 px-2 py-1 text-primary shadow-sm transition-transform hover:-translate-y-px focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Server className="h-3 w-3" aria-hidden="true" />
          {setting ?? "BASE_URL"}
          <span className="max-w-[14rem] truncate text-muted-foreground">
            {(parsed.base_url || "").replace(/^https?:\/\//, "")}
          </span>
        </button>
        {parts.map((p) => {
          const secret = isSecretPart(parsed, p);
          return (
            <span key={p.index} className="inline-flex items-center gap-1">
              <span aria-hidden="true" className="text-muted-foreground">
                /
              </span>
              <button
                type="button"
                aria-expanded={editing === p.index}
                aria-label={
                  p.name
                    ? `Variable ${p.name}, now ${p.value ? (secret ? "a secret" : p.value) : "without a value"}`
                    : `Part ${p.text}`
                }
                onClick={() => setEditing(editing === p.index ? null : p.index)}
                className={`rounded px-1.5 py-1 transition-transform hover:-translate-y-px focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  p.name
                    ? p.value
                      ? "border border-success/40 bg-success/10 text-success shadow-sm"
                      : "border border-destructive/50 bg-destructive/10 text-destructive shadow-sm"
                    : looksLikeId(p.text)
                      ? "border border-dashed border-amber-500/60 bg-amber-500/10 text-amber-900 dark:text-amber-200"
                      : "hover:bg-accent"
                }`}
              >
                {p.name ? (
                  <>
                    {p.name}
                    <span className="ml-1 text-muted-foreground">
                      {p.value ? (secret ? MASK : p.value) : "no value"}
                    </span>
                  </>
                ) : (
                  p.value
                )}
              </button>
            </span>
          );
        })}
      </div>
      {part && (
        <PartForm
          key={part.index}
          part={part}
          parts={parts}
          parsed={parsed}
          onChange={onChange}
          onSource={onSource}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

/** A part of the address that is a secret, by its name or because the user said so. */
const isSecretPart = (parsed: ParsedCurl, part: PathPart): boolean =>
  !!part.name &&
  (isSecretName(part.name) ||
    parsed.test_design?.sources?.[`path ${part.name}`]?.kind === "secret");

function PartForm({
  part,
  parts,
  parsed,
  onChange,
  onSource,
  onClose,
}: {
  part: PathPart;
  parts: readonly PathPart[];
  parsed: ParsedCurl;
  onChange: (parsed: ParsedCurl) => void;
  onSource: (name: string) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(part.name ?? suggestPathName(parts, part));
  const [value, setValue] = useState(part.value);
  const taken = parts.some((p) => p !== part && p.name === name.trim());
  const problem = !/^[A-Za-z_]\w*$/.test(name.trim())
    ? "Letters, digits and _ only"
    : taken
      ? "Another part has this name"
      : "";
  const save = () => {
    if (problem) return;
    const named =
      name.trim() === part.name ? parsed : namePathPart(parsed, part.index, name.trim());
    onChange(value === part.value ? named : setPathValue(named, name.trim(), value));
    onClose();
  };
  return (
    <form
      className="mt-2 flex flex-wrap items-end gap-2 rounded-md border bg-card p-2 shadow-md"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <label className="text-xs">
        Variable
        <Input
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="mt-0.5 h-8 w-36 font-mono text-xs"
          aria-invalid={problem ? true : undefined}
        />
      </label>
      <label className="text-xs">
        Value
        <Input
          type={isSecretPart(parsed, part) || isSecretName(name.trim()) ? "password" : "text"}
          autoComplete="off"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className="mt-0.5 h-8 w-44 font-mono text-xs"
        />
      </label>
      <Button type="submit" size="sm" className="h-8" disabled={!!problem}>
        {part.name ? "Save" : "Make a variable"}
      </Button>
      {part.name && (
        <>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-8 gap-1.5"
            onClick={() => onSource(part.name!)}
          >
            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
            Where it comes from
          </Button>
          {part.value && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-8 gap-1.5"
              onClick={() => {
                onChange(fixPathPart(parsed, part.index));
                onClose();
              }}
            >
              <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
              Plain text again
            </Button>
          )}
        </>
      )}
      {problem && (
        <p role="alert" className="w-full text-xs text-destructive">
          {problem}
        </p>
      )}
    </form>
  );
}

const FILES: Array<[string, string, string]> = [
  ["cert", "Certificate", "client.pem or client.p12"],
  ["key", "Private key", "client.key"],
  ["cacert", "Private CA", "ca.pem"],
];

function Certificate({
  ssl,
  parsed,
  onChange,
}: {
  ssl: Record<string, unknown>;
  parsed: ParsedCurl;
  onChange: (parsed: ParsedCurl) => void;
}) {
  // curl takes the password with the file (--cert client.pem:password); here it has a box of its own.
  const [, file, inline] = /^((?:[A-Za-z]:[\\/])?[^:]+):(.+)$/s.exec(String(ssl.cert ?? "")) ?? [];
  const shown: Record<string, unknown> = inline
    ? { ...ssl, cert: file, pass: ssl.pass ?? inline }
    : ssl;
  const set = (key: string, value: string) => {
    if (String(shown[key] ?? "") === value) return;
    const { [key]: _old, ...basic } = shown;
    onChange({
      ...parsed,
      ssl_config: { ...parsed.ssl_config, basic: value ? { ...basic, [key]: value } : basic },
    });
  };
  return (
    <fieldset className="rounded-md border bg-card p-2.5 shadow-sm">
      <legend className="flex items-center gap-1.5 px-1 text-xs font-medium">
        <FileKey2 className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
        Client certificate
      </legend>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {FILES.map(([key, label, placeholder]) => (
          <label key={key} className="text-xs">
            {label}
            <Input
              key={String(shown[key] ?? "")}
              defaultValue={String(shown[key] ?? "")}
              placeholder={placeholder}
              className="mt-0.5 h-8 font-mono text-xs"
              onBlur={(e) => set(key, e.target.value.trim())}
            />
          </label>
        ))}
        <label className="text-xs">
          Password of the key
          <Input
            type="password"
            autoComplete="off"
            key={String(shown.pass ?? "")}
            defaultValue={String(shown.pass ?? "")}
            className="mt-0.5 h-8 font-mono text-xs"
            onBlur={(e) => set("pass", e.target.value)}
          />
        </label>
      </div>
      <p className="mt-1.5 flex items-center gap-1.5 text-[11px] text-muted-foreground">
        <KeyRound className="h-3 w-3" aria-hidden="true" />
        The tests read the files by path and the password from CLIENT_KEY_PASSWORD. The README says
        how to make a .p12 for Java.
      </p>
    </fieldset>
  );
}
