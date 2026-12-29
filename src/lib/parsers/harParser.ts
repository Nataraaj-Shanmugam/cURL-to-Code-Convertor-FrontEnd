/** A browser's recording (HAR): its API calls as cURL commands, each with the answer it got. */
import type { ImportedDesign } from "@/lib/design/importDesign";
import { textField, fileFieldText } from "@/lib/curl/formField";
import type { ImportedRequest } from "@/types/import";
import { type CurlForm, hasHeaderNamed, renderCurl } from "./curlText";

interface Pair {
  name?: string;
  value?: string;
}
interface HarEntry {
  startedDateTime?: string;
  _resourceType?: string;
  _webSocketMessages?: unknown;
  request?: {
    method?: string;
    url?: string;
    headers?: Pair[];
    cookies?: Pair[];
    postData?: {
      mimeType?: string;
      text?: string;
      params?: Array<Pair & { fileName?: string; contentType?: string }>;
    };
  };
  response?: {
    status?: number;
    headers?: Pair[];
    content?: { mimeType?: string; text?: string; encoding?: string };
    _error?: string | null;
  };
}
export interface Har {
  log?: { entries?: HarEntry[]; creator?: { name?: string } };
}

export interface HarRequest extends ImportedRequest {
  /** The page's own files, pictures and scripts are not calls to an API. */
  api: boolean;
  /** Entries that do the same share a group; the first one is picked. */
  group: string;
  design: ImportedDesign;
}

export interface HarResult {
  requests: HarRequest[];
  /** Entries that can't become a request, by reason. */
  skipped: Array<{ what: string; count: number }>;
  /** Answers were fine but no request carries credentials: the export left them out. */
  signInMissing: boolean;
}

export const isHar = (value: unknown): value is Har =>
  typeof value === "object" && value !== null && Array.isArray((value as Har).log?.entries);

const NOT_API =
  /^(image|font|stylesheet|script|media|manifest|document|ping|beacon|texttrack|cspviolationreport)$/i;
const FILE = /\.(js|mjs|css|png|jpe?g|gif|svg|webp|avif|ico|woff2?|ttf|otf|map|mp4|webm|mp3)$/i;
/** Headers curl makes itself, or that belong to the browser's connection. */
const CONNECTION =
  /^(:.*|host|connection|content-length|transfer-encoding|accept-encoding|cookie)$/i;

export function parseHar(har: Har): HarResult {
  const skipped = new Map<string, number>();
  const skip = (what: string) => skipped.set(what, (skipped.get(what) ?? 0) + 1);
  const requests: HarRequest[] = [];
  let answered = false;
  let signedIn = false;
  for (const entry of har.log?.entries ?? []) {
    const { request, response } = entry;
    if (!request?.url || !request.method) {
      skip("without an address");
      continue;
    }
    const url = request.url;
    const answerType = response?.content?.mimeType ?? "";
    if (entry._webSocketMessages || /^wss?:/i.test(url) || entry._resourceType === "websocket") {
      skip("websocket");
      continue;
    }
    if (/^(data|blob|chrome-extension|about):/i.test(url)) {
      skip("inside the page");
      continue;
    }
    if (/event-stream/i.test(answerType) || entry._resourceType === "eventsource") {
      skip("streamed");
      continue;
    }
    if (!response?.status) {
      skip("failed or blocked");
      continue;
    }
    if (request.method.toUpperCase() === "OPTIONS") {
      skip("the browser's own check before a call (OPTIONS)");
      continue;
    }
    const headers = (request.headers ?? [])
      .filter((h) => h.name && !CONNECTION.test(h.name))
      .map((h): [string, string] => [h.name!, h.value ?? ""]);
    const cookieHeader = request.headers?.find((h) => h.name?.toLowerCase() === "cookie")?.value;
    const cookie =
      cookieHeader ||
      (request.cookies ?? []).map((c) => `${c.name}=${c.value ?? ""}`).join("; ") ||
      undefined;
    const body = bodyOf(request.postData, headers);
    const path = pathOf(url);
    if (response.status >= 200 && response.status < 300) answered = true;
    if (
      cookie ||
      headers.some(([n]) => /^(authorization|x-api-key)$/i.test(n)) ||
      /token|key|session/i.test(headers.map(([n]) => n).join(" "))
    )
      signedIn = true;
    const api =
      /json|xml|graphql/i.test(answerType) && !/html|svg/i.test(answerType)
        ? !FILE.test(path)
        : /^(xhr|fetch)$/i.test(entry._resourceType ?? "")
          ? !FILE.test(path)
          : !NOT_API.test(entry._resourceType ?? "other") &&
            !FILE.test(path) &&
            !/^(text\/(html|css|javascript)|image|font|application\/(javascript|wasm|font))/i.test(
              answerType
            );
    const text = answerText(response.content);
    const operation = operationName(request.postData?.text);
    requests.push({
      id: String(requests.length),
      name: operation ?? nameOf(request.method, path),
      method: request.method.toUpperCase(),
      url,
      api,
      group: groupOf(request.method, path, request.postData?.text, operation),
      curlCommand: renderCurl({
        method: request.method,
        url,
        headers: body.forms ? headers.filter(([n]) => n.toLowerCase() !== "content-type") : headers,
        cookie,
        ...body,
      }),
      design: {
        sample: {
          status: response.status,
          headers: (response.headers ?? [])
            .filter((h) => h.name)
            .map((h): [string, string] => [h.name!, h.value ?? ""]),
          body: text,
        },
      },
    });
  }
  return {
    requests,
    skipped: [...skipped].map(([what, count]) => ({ what, count })),
    signInMissing: answered && !signedIn,
  };
}

const pathOf = (url: string): string => {
  try {
    return new URL(url).pathname;
  } catch {
    return url.split("?")[0]!;
  }
};

/** "POST /v1/accounts" as words of its last fixed part: "Post accounts". */
const nameOf = (method: string, path: string): string => {
  const parts = path.split("/").filter((p) => p && !/^\d+$|^[0-9a-f-]{16,}$|^v\d+$|^api$/i.test(p));
  return `${method.toUpperCase()} ${parts.slice(-2).join("/") || "/"}`;
};

/** The fields in the text of a multipart body. Chrome writes a file's name only there, not in its list of fields. */
function multipartOf(
  text: string | undefined,
  type: string
): Array<Pair & { fileName?: string }> | null {
  const boundary = /boundary="?([^";]+)/i.exec(type)?.[1];
  if (!text || !boundary) return null;
  const parts = text
    .split(`--${boundary}`)
    .slice(1, -1)
    .map((part) => {
      const end = /\r?\n\r?\n/.exec(part);
      const head = part.slice(0, end?.index);
      const name = /\bname="([^"]*)"/.exec(head)?.[1];
      const fileName = /\bfilename="([^"]*)"/.exec(head)?.[1];
      const value = end ? part.slice(end.index + end[0].length).replace(/\r?\n$/, "") : "";
      return { name, value, ...(fileName && { fileName }) };
    });
  return parts.length && parts.every((p) => p.name) ? parts : null;
}

function bodyOf(
  post: NonNullable<HarEntry["request"]>["postData"],
  headers: Array<[string, string]>
): { data?: string; forms?: CurlForm[] } {
  if (!post) return {};
  const type = post.mimeType ?? "";
  if (/^multipart\//i.test(type)) {
    const parts = multipartOf(post.text, type) ?? post.params;
    if (parts?.length)
      return {
        forms: parts.map((p) =>
          p.fileName
            ? { field: fileFieldText(p.name ?? "file", p.fileName) }
            : textField(p.name ?? "", p.value ?? "")
        ),
      };
  }
  if (type && !hasHeaderNamed(headers, "Content-Type")) headers.push(["Content-Type", type]);
  if (post.text) return { data: post.text };
  if (post.params?.length)
    return {
      data: post.params
        .map((p) => `${encodeURIComponent(p.name ?? "")}=${encodeURIComponent(p.value ?? "")}`)
        .join("&"),
    };
  return {};
}

function answerText(content: NonNullable<HarEntry["response"]>["content"]): string {
  if (!content?.text) return "";
  if (content.encoding !== "base64") return content.text;
  try {
    return new TextDecoder().decode(Uint8Array.from(atob(content.text), (c) => c.charCodeAt(0)));
  } catch {
    return "";
  }
}

/** The name of a GraphQL operation: `operationName`, or the first name in the query. */
function operationName(body: string | undefined): string | null {
  if (!body || !/"query"\s*:/.test(body)) return null;
  try {
    const parsed = JSON.parse(body) as { operationName?: unknown; query?: unknown };
    if (typeof parsed.operationName === "string" && parsed.operationName)
      return parsed.operationName;
    const m = /^\s*(?:query|mutation|subscription)?\s*(\w+)?[^{]*\{\s*(\w+)/.exec(
      String(parsed.query ?? "")
    );
    return m?.[1] ?? m?.[2] ?? null;
  } catch {
    return null;
  }
}

/** Calls that do the same: method and path, plus the operation or the body's field names and types. */
function groupOf(
  method: string,
  path: string,
  body: string | undefined,
  operation: string | null
): string {
  const same = path.replace(/\/(\d+|[0-9a-f]{8}-[0-9a-f-]{27}|[0-9a-f]{24,})(?=\/|$)/gi, "/{id}");
  const base = `${method.toUpperCase()} ${same}`;
  if (operation) return `${base} ${operation}`;
  if (!body || /^(GET|DELETE|HEAD)$/i.test(method)) return base;
  try {
    const shape = (v: unknown): unknown =>
      Array.isArray(v)
        ? v.slice(0, 1).map(shape)
        : v && typeof v === "object"
          ? Object.fromEntries(
              Object.keys(v)
                .sort()
                .map((k) => [k, shape((v as Record<string, unknown>)[k])])
            )
          : typeof v;
    return `${base} ${JSON.stringify(shape(JSON.parse(body)))}`;
  } catch {
    return `${base} ${[...new URLSearchParams(body).keys()].sort().join("&")}`;
  }
}
