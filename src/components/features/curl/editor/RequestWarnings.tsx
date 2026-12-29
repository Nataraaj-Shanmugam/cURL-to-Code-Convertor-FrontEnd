import { useMemo } from "react";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { MASK, collectSecretValues, redactText } from "@/lib/utils/redaction";
import type { ParsedCurl } from "@/types/curl";
import { MaskedString } from "./SecretValue";

/** In place of the parser's wording, whose "-u flag" reads like a sign-in to the redaction. */
const CREDENTIALS_NOTE =
  "The address holds a user name and password. The code sends them as basic auth.";

/** What the parser noticed about the pasted command. Notes to read, not part of the request, so nothing to edit. */
export default function RequestWarnings({ parsed }: { parsed: ParsedCurl }) {
  const notes = useMemo(() => {
    if (!parsed.warnings?.length) return [];
    const knownSecrets = collectSecretValues(parsed);
    return parsed.warnings.map((w) =>
      w.startsWith("Warning: Credentials detected in URL")
        ? CREDENTIALS_NOTE
        : redactText(String(w), { knownSecrets, placeholder: MASK })
    );
  }, [parsed]);
  if (notes.length === 0) return null;
  return (
    <Alert variant="warning" aria-label="Notes on this command">
      <AlertTitle>
        {notes.length === 1
          ? "One thing to know about this command"
          : `${notes.length} things to know about this command`}
      </AlertTitle>
      <ul className="list-disc space-y-0.5 pl-4 text-xs">
        {notes.map((note, i) => (
          <li key={i} className="[overflow-wrap:anywhere]">
            <MaskedString text={note} />
          </li>
        ))}
      </ul>
    </Alert>
  );
}
