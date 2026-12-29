import type { Environment } from "@/types/design";
import type { ImportedDesign } from "@/lib/design/importDesign";

export type ImportFormat = "postman" | "openapi" | "har" | "suite" | "unknown";

export interface ImportedRequest {
  id: string;
  name: string;
  method: string;
  url: string;
  curlCommand: string;
  folder?: string;
  /** `{{variables}}` / `:pathVariables` that no collection, folder or environment value resolved. */
  unresolvedVariables?: string[];
  /** "{{baseUrl}}": the variables that hold its host, for the other environments of the collection. */
  hostTemplate?: string;
  /** Things that could not be carried over (unsupported auth type, ...). */
  warnings?: string[];
  /** OpenAPI only: the spec had no absolute host, so a placeholder host was used. Says so in plain words. */
  hostNote?: string;
  /** What the source says beyond the request: checks, an answer, a spec's rules, values passed on. */
  design?: ImportedDesign;
  /** Postman: how many of the request's checks became checks, and how many stay as comments. */
  checks?: { converted: number; kept: number };
}

// Minimal Postman Collection v2.x types
export interface PostmanVariable {
  key?: string;
  id?: string;
  value?: unknown;
  disabled?: boolean;
  type?: string;
}

export interface PostmanQueryParam {
  key?: string | null;
  value?: string | null;
  disabled?: boolean;
}

export interface PostmanUrl {
  raw?: string;
  protocol?: string;
  host?: string | string[];
  port?: string;
  path?: string | string[];
  query?: PostmanQueryParam[];
  variable?: PostmanVariable[];
}

export interface PostmanHeader {
  key: string;
  value: string;
  disabled?: boolean;
}

export interface PostmanFormField {
  key: string;
  value?: string;
  type?: "text" | "file" | string;
  src?: string | string[] | null;
  contentType?: string;
  disabled?: boolean;
}

export interface PostmanBody {
  mode?: "raw" | "urlencoded" | "formdata" | "file" | "graphql";
  raw?: string;
  options?: { raw?: { language?: string } };
  urlencoded?: Array<{ key: string; value?: string | null; disabled?: boolean }>;
  formdata?: PostmanFormField[];
  file?: { src?: string | null; content?: string };
  graphql?: { query?: string; variables?: string | Record<string, unknown> };
}

/** v2.1 stores auth params as `[{key, value}]`; v2.0 as a plain object. Both are accepted. */
export interface PostmanAuth {
  type?: string;
  [scheme: string]: unknown;
}

export interface PostmanRequest {
  method?: string;
  url?: string | PostmanUrl;
  header?: PostmanHeader[] | string;
  body?: PostmanBody;
  auth?: PostmanAuth;
}

/** A script attached to a request, a folder or the collection. */
export interface PostmanEvent {
  listen?: string;
  script?: { exec?: string | string[] };
}

export interface PostmanItem {
  id?: string;
  name?: string;
  request?: PostmanRequest | string;
  item?: PostmanItem[]; // folder
  event?: PostmanEvent[];
  auth?: PostmanAuth;
  variable?: PostmanVariable[];
  /** Saved example answers. */
  response?: PostmanExample[];
}

export interface PostmanExample {
  name?: string;
  code?: number;
  header?: Array<{ key?: string; value?: unknown }> | string | null;
  body?: string | null;
}

export interface PostmanCollection {
  info?: { _postman_id?: string; name?: string; schema?: string };
  item?: PostmanItem[];
  event?: PostmanEvent[];
  auth?: PostmanAuth;
  variable?: PostmanVariable[];
}

/** Postman environment export (`values`) or globals. */
export interface PostmanEnvironment {
  id?: string;
  name?: string;
  values?: Array<{ key?: string; value?: unknown; enabled?: boolean; type?: string }>;
  variable?: PostmanVariable[];
}

// Minimal OpenAPI 3.x types
export interface OpenApiServer {
  url: string;
}
export interface OpenApiMediaType {
  schema?: Record<string, unknown>;
  example?: unknown;
}
export interface OpenApiRequestBody {
  content?: Record<string, OpenApiMediaType>;
}
export interface OpenApiParameter {
  name: string;
  in: "query" | "path" | "header" | "cookie";
  required?: boolean;
  schema?: { type?: string; example?: unknown };
  example?: unknown;
}
export interface OpenApiOperation {
  operationId?: string;
  summary?: string;
  parameters?: OpenApiParameter[];
  requestBody?: OpenApiRequestBody;
  security?: Record<string, string[]>[];
}
export type HttpMethod =
  | "get"
  | "post"
  | "put"
  | "patch"
  | "delete"
  | "head"
  | "options";
export type OpenApiPathItem = Partial<Record<HttpMethod, OpenApiOperation>>;
export interface OpenApiSpec {
  openapi?: string;
  swagger?: string;
  info?: { title?: string };
  servers?: OpenApiServer[];
  host?: string;
  basePath?: string;
  paths?: Record<string, OpenApiPathItem>;
  components?: { schemas?: Record<string, unknown> };
  definitions?: Record<string, unknown>;
}

/** A Postman environment: its values by setting, and by variable, to work out a host with. */
export interface ImportedEnvironment extends Environment {
  variables?: Record<string, string>;
  /** The collection it was imported with. */
  collection?: string;
  /** What the environment itself gave of these, without secrets. */
  given?: Record<string, string>;
  /** The names of all it gave. */
  names?: string[];
}
