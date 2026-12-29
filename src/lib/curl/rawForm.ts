/** A form that a browser wrote out as one body (Chrome's "Copy as cURL" of a FormData post), read back into its fields. */
import type { ParsedCurl } from "@/types/curl";

interface Field {
  name: string;
  file: string | null;
  type: string | null;
  text: string;
}

/** The fields, or null when one of them could not be sent by -F as it stands here. */
function readFields(body: string, boundary: string): Field[] | null {
  const pieces = body.replace(/\r?\n/g, "\r\n").split(`--${boundary}`);
  const last = pieces.pop()!;
  if (pieces.length < 2 || pieces[0]!.trim() || !/^--\s*$/.test(last)) return null;
  const fields: Field[] = [];
  for (const piece of pieces.slice(1)) {
    const at = piece.indexOf("\r\n\r\n");
    if (at < 0 || !piece.startsWith("\r\n") || !piece.endsWith("\r\n")) return null;
    const field: Field = {
      name: "",
      file: null,
      type: null,
      text: at + 4 > piece.length - 2 ? "" : piece.slice(at + 4, -2),
    };
    for (const line of piece.slice(2, at).split("\r\n")) {
      const [, header = "", value = ""] = /^([\w-]+):\s*(.*)$/.exec(line) ?? [];
      if (/^content-type$/i.test(header)) field.type = value.trim();
      else if (/^content-disposition$/i.test(header)) {
        const found = /^form-data;\s*name="([^"]+)"(?:;\s*filename="([^"]*)")?\s*$/i.exec(value);
        if (!found) return null;
        field.name = found[1]!;
        field.file = found[2] ?? null;
      } else return null;
    }
    // A form that was sent without a file chosen, or with a file's bytes in the command, stays as it was written.
    if (!field.name || field.file === "" || (field.file !== null && field.text)) return null;
    if (fields.some((f) => f.name === field.name)) return null;
    fields.push(field);
  }
  return fields;
}

/** The request with its form as fields, each of which can be a secret, a setting or a case; or as it was. */
export function withFormFields(parsed: ParsedCurl): ParsedCurl {
  const type = Object.entries(parsed.headers ?? {}).find(([n]) => /^content-type$/i.test(n));
  const boundary = /^multipart\/form-data;\s*boundary="?([^";]+)"?\s*$/i.exec(
    String(type?.[1] ?? "")
  )?.[1];
  if (!boundary || typeof parsed.data !== "string" || parsed.form_data || parsed.form_files)
    return parsed;
  const fields = readFields(parsed.data, boundary);
  if (!fields) return parsed;
  const texts = fields.filter((f) => f.file === null);
  const files = fields.filter((f) => f.file !== null);
  const record = (list: Field[], value: (f: Field) => string | null) =>
    Object.fromEntries(
      list.flatMap((f) => {
        const given = value(f);
        return given === null ? [] : [[f.name, given] as const];
      })
    );
  const some = (key: string, value: Record<string, string>) =>
    Object.keys(value).length ? { [key]: value } : {};
  const literal = texts.filter((f) => /^[@<]/.test(f.text)).map((f) => f.name);
  const { data: _data, data_raw: _raw, ...rest } = parsed;
  return {
    ...rest,
    headers: Object.fromEntries(
      Object.entries(parsed.headers ?? {}).map(([n, v]) => [
        n,
        n === type![0] ? "multipart/form-data" : v,
      ])
    ),
    ...some(
      "form_data",
      record(texts, (f) => f.text)
    ),
    ...some(
      "form_data_types",
      record(texts, (f) => f.type)
    ),
    ...(literal.length && { form_data_literal: literal }),
    ...some(
      "form_files",
      record(files, (f) => f.file)
    ),
    ...some(
      "form_file_types",
      record(files, (f) => f.type)
    ),
    data_type: "multipart",
  };
}
