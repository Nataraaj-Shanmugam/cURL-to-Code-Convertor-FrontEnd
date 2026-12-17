import { useId } from "react";
import { Input } from "@/components/ui/input";
import { buildProxy, parseProxy, proxyUser, type ProxyParts } from "@/lib/utils/proxyUrl";
import { MASK } from "@/lib/utils/redaction";
import { MaskedString } from "./SecretValue";

interface ProxyValueProps {
  value: string;
  editing: boolean;
  /** Whether the password may be shown. */
  revealed: boolean;
  onChange: (next: string) => void;
}

/** A proxy address shown and edited as host, port and sign-in, not as one URL. */
export default function ProxyValue({ value, editing, revealed, onChange }: ProxyValueProps) {
  const id = useId();
  const parts = parseProxy(value);
  const set = (patch: Partial<ProxyParts>) => onChange(buildProxy({ ...parts, ...patch }));

  if (editing) {
    return (
      <div className="grid gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <label htmlFor={`${id}-host`} className="text-xs text-muted-foreground">
          Host
          <Input
            id={`${id}-host`}
            value={parts.host}
            onChange={(e) => set({ host: e.target.value })}
            autoComplete="off"
            className="mt-1 font-mono text-xs"
          />
        </label>
        <label htmlFor={`${id}-port`} className="text-xs text-muted-foreground">
          Port
          <Input
            id={`${id}-port`}
            value={parts.port}
            inputMode="numeric"
            onChange={(e) => set({ port: e.target.value.replace(/\D/g, "") })}
            autoComplete="off"
            className="mt-1 font-mono text-xs"
          />
        </label>
        <label htmlFor={`${id}-auth`} className="text-xs text-muted-foreground sm:col-span-2">
          Sign-in (user:password, optional)
          <Input
            id={`${id}-auth`}
            value={parts.credentials}
            type={revealed ? "text" : "password"}
            onChange={(e) => set({ credentials: e.target.value })}
            autoComplete="off"
            className="mt-1 font-mono text-xs"
          />
        </label>
      </div>
    );
  }

  const user = proxyUser(parts.credentials);
  const rows: Array<[string, string]> = [
    ["Host", parts.host || "N/A"],
    ["Port", parts.port || "1080 (curl's default)"],
  ];
  if (parts.scheme) rows.push(["Type", parts.scheme]);
  if (parts.credentials) {
    rows.push([
      "Sign-in",
      revealed ? parts.credentials : user === parts.credentials ? user : `${user}:${MASK}`,
    ]);
  }
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 rounded border border-border bg-muted/50 p-2 font-mono text-xs">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="font-sans text-muted-foreground">{k}</dt>
          <dd className="break-words [overflow-wrap:anywhere]">
            <MaskedString text={v} />
          </dd>
        </div>
      ))}
    </dl>
  );
}
