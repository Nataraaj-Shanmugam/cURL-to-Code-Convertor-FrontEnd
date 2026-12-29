/**
 * What the user designs around a request: where its values come from, its data cases, its checks. It is stored on
 * the request itself (`parsed.test_design`), so undo, the working copy, reload and batch carry it. What belongs
 * to the whole suite (flows, environments) is a SuiteDesign.
 */

/**
 * Where a value is: "/contact/email" in a JSON body (JSON Pointer), "header X-Channel", "query limit",
 * "query tag#2" (the second `tag`), "path userId", "cookie sid", "form tag#2", "part file", or
 * "xml /order/id" and "xml /order/@id" in an XML body.
 */
export type Place = string;

/** "epoch" counts milliseconds, "seconds" whole seconds. */
export type UniqueKind =
  "email" | "text" | "digits" | "uuid" | "now" | "date" | "epoch" | "seconds" | "days";

/** Where a test gets a value. A value with no entry is fixed, or secret when the secret rules match its name. */
export type Source =
  | { kind: "fixed" }
  /** Not secret, changes by environment; the request's value is the default unless `required`. */
  | { kind: "setting"; name: string; required?: boolean }
  /** An environment variable with no default. */
  | { kind: "secret"; name: string }
  | {
      kind: "unique";
      make: UniqueKind;
      /** "text" only. */
      prefix?: string;
      /** "digits": how many; "text" and "email": the longest value allowed. */
      length?: number;
      /** "days" only: days from today. */
      days?: number;
    }
  /** Made by the user's own code: the request goes through Custom.sign before it is sent. */
  | { kind: "custom" };

/** A value of a data case. `json` is JSON text, so a number keeps every digit ("10.00", "20 digits"). */
export type CaseValue =
  | { json: string }
  | { absent: true }
  /** An environment variable, with text around it: "Bearer " + OTHER_USER_TOKEN. */
  | { secret: string; before?: string }
  /** Very long text, written as code. */
  | { repeat: string; count: number }
  /** For a file part. */
  | { file: string };

export interface GoodValue {
  value: CaseValue;
}

export interface BadValue {
  value: CaseValue;
  /** Shown in the case's name: "null", "too long". The value itself when absent. */
  label?: string;
  /** Expected statuses when they differ from the table's. */
  expected?: number[];
}

export interface CaseField {
  place: Place;
  /** Required by the API: said by the spec, or ticked by the user. */
  required?: "spec" | "user";
  /** Values that should work, the request's own not included (it is always the first). */
  good: GoodValue[];
  /** Values that should be rejected, besides those `required` adds. */
  bad: BadValue[];
  /** Suggestions the user turned down (their JSON text), so they are not offered again. */
  dismissed?: string[];
}

export type Combine = "each" | "pairs" | "all";

export type RuleTest =
  { op: "is" | "isNot"; value: CaseValue } | { op: "oneOf"; values: CaseValue[] };

/** "When country is IN, currency is INR", or "these never go together". */
export interface CaseRule {
  id: string;
  when: { place: Place; test: RuleTest };
  then: { place: Place; test: RuleTest };
  /** "never": the two tests are never both true. */
  kind: "then" | "never";
  /** Also add one rejected row that breaks the rule. */
  breakIt?: boolean;
}

/** One row of the table, as it is generated. */
export interface CaseRow {
  id: string;
  name: string;
  /** What differs from the request, in order. */
  set: Array<{ place: Place; value: CaseValue }>;
  /** Only when it differs from the table's own expected status. */
  expected?: number[];
  /** Rejected rows: a text the answer must hold. */
  contains?: string;
}

export interface PinnedRow extends CaseRow {
  group: "good" | "bad";
}

export interface CaseTable {
  fields: CaseField[];
  combine: Combine;
  rules: CaseRule[];
  /** Rows written by hand or edited: they come first and survive changes. */
  pinned: PinnedRow[];
  /** Ids of generated rows the user deleted. */
  deleted: string[];
  /** Access rows, when the request has credentials. */
  access?: {
    none?: { expected: number[] };
    wrong?: { expected: number[] };
    other?: { expected: number[]; env: string };
  };
  /** "An ID that doesn't exist" for a path value: its place and a value of the right shape. */
  unknownIds?: Array<{ place: Place; value: string; expected: number[] }>;
}

export type JsonType = "text" | "number" | "bool" | "object" | "list";

export type Check =
  | { id: string; kind: "there"; path: string }
  /** `optional`: only when the field is in the answer. */
  | { id: string; kind: "type"; path: string; type: JsonType; optional?: boolean }
  | { id: string; kind: "sent"; path: string; place: Place }
  | { id: string; kind: "equals"; path: string; value: string }
  | { id: string; kind: "oneOf"; path: string; values: string[] }
  | { id: string; kind: "format"; path: string; format: "uuid" | "date" | "date-time" | "email" }
  | { id: string; kind: "above" | "below"; path: string; value: string }
  | { id: string; kind: "length"; path: string; value: number }
  /** Every item of the list at `path` has `item` (a pointer inside the item, "" for the item itself). */
  | { id: string; kind: "every"; path: string; item: string; type: JsonType }
  | { id: string; kind: "absent"; path: string }
  | { id: string; kind: "contains"; text: string }
  | { id: string; kind: "header"; name: string; value: string }
  | { id: string; kind: "noErrors" }
  | { id: string; kind: "empty" }
  | { id: string; kind: "time"; ms: number }
  /** The answer matches the spec's response schema (`SpecRules.responses`). */
  | { id: string; kind: "schema"; status: string }
  | { id: string; kind: "xmlThere"; path: string }
  | { id: string; kind: "xmlEquals"; path: string; value: string };

/** Field names and types of the pasted response: the response itself is never kept. */
export interface AnswerShape {
  /** JSON Pointer → type ("null" when the sample had null). */
  fields: Array<{ path: string; type: JsonType | "null" }>;
  /** How many responses were pasted. */
  samples: number;
}

/** What an OpenAPI or Swagger file says about one value. */
export interface FieldRule {
  place: Place;
  type?: "string" | "integer" | "number" | "boolean" | "object" | "array";
  format?: string;
  required?: boolean;
  nullable?: boolean;
  /** JSON texts. */
  enum?: string[];
  min?: string;
  max?: string;
  exclusiveMin?: boolean;
  exclusiveMax?: boolean;
  multipleOf?: string;
  minLength?: number;
  maxLength?: number;
  minItems?: number;
  maxItems?: number;
  pattern?: string;
  example?: string;
}

export interface SpecRules {
  /** "POST /v1/accounts/{id}" as the spec writes it. */
  operation: string;
  fields: FieldRule[];
  /** Documented statuses, "default" and ranges such as "4XX" included. */
  statuses: string[];
  /** Response schemas by status, as JSON Schema draft-07. */
  responses?: Record<string, unknown>;
  /** Words of the schema that draft-07 lacks and that were left out. */
  leftOut?: string[];
  /** A body with oneOf/anyOf: each variant with its own rules; `variant` is the one in use (the first when absent). */
  variants?: Array<{ name: string; fields: FieldRule[] }>;
  variant?: number;
}

/** A comment kept above the test: a Postman check that could not be converted. */
export interface KeptNote {
  title: string;
  text: string;
}

export interface TestDesign {
  /** The test's name, when the user typed one. */
  name?: string;
  /** Expected statuses of the request itself; its method's usual one when absent. */
  status?: number[];
  tags?: string[];
  /** Kept in the suite and left out of the code: a request the API no longer has, or one that isn't ready. */
  off?: boolean;
  sources?: Record<Place, Source>;
  /** Values of path parts turned into variables: { userId: "123" }. */
  pathValues?: Record<string, string>;
  /** Environment variable names of secrets, by place: they are saved, the values are not. */
  secretNames?: Record<Place, string>;
  /** Secrets of a JSON body that are numbers, not text: a value that was taken out doesn't show it any more. */
  secretRaw?: Place[];
  cases?: CaseTable;
  checks?: Check[];
  answer?: AnswerShape;
  spec?: SpecRules;
  notes?: KeptNote[];
  /** Cases and checks of fields no longer in the request: kept, left out of the code. */
  parked?: { fields: CaseField[]; checks: Check[]; rules: CaseRule[]; pinned: PinnedRow[] };
}

// ── the suite ────────────────────────────────────────────────────────────────

export type LinkSource =
  /** `item` picks one entry of a list: its first, or the one where `field` equals `value` (JSON text). */
  | { kind: "body"; path: string; item?: { field: string; value: string; then: string } }
  | { kind: "header"; name: string }
  | { kind: "cookie"; name: string };

export interface FlowLink {
  id: string;
  /** A valid identifier: orderId. */
  name: string;
  /** The step whose answer holds the value. */
  from: string;
  source: LinkSource;
  /** A credential: hidden like any secret. */
  secret?: boolean;
  /** Where it goes: `before` and `after` are text around it ("Bearer "). */
  uses: Array<{ step: string; place: Place; before?: string; after?: string }>;
}

export type StepKind = "signIn" | "step" | "wait" | "cleanUp";

export interface FlowStep {
  id: string;
  /** The request (BatchItem id). */
  item: string;
  kind: StepKind;
  /** "wait": repeat until the answer's `path` equals `value` (JSON text). */
  wait?: { path: string; value: string; everySeconds: number; upToSeconds: number };
}

export interface Flow {
  id: string;
  name: string;
  steps: FlowStep[];
  links: FlowLink[];
  tags?: string[];
  /** Requests of the flow that also get a test of their own (BatchItem ids). */
  alsoAlone?: string[];
}

export interface Environment {
  name: string;
  /** Setting name → value; a secret is never here. */
  values: Record<string, string>;
}

/** The setting that holds a host. */
export interface HostSetting {
  name: string;
  /** No default: the test stops with "Set BASE_URL". */
  required?: boolean;
  /**
   * By collection: the variable that held it, and what stood behind the host there, which the requests have in their
   * address. Another environment gives it another host.
   */
  reads?: Record<string, { variable: string; path?: string }>;
  /** Environments that hold another path there than the requests have. */
  paths?: Record<string, { variable: string; here: string; there: string }>;
}

/** "My framework": the user's own base class, client or fixture. */
export interface FrameworkForm {
  /** Java package, or the folder of the TypeScript and Python tests. */
  location: string;
  baseClass: string;
  /** An expression for the specification, client or context; the fixture's name in TypeScript and Python. */
  client: string;
  /** TypeScript: the file that exports `test` and `expect`. */
  fixtures: string;
  setsBaseUrl: boolean;
  addsCredentials: boolean;
  /** A test name pattern: {name} is the request's own. */
  namePattern: string;
}

export type SetupChoice = "shared" | "single" | "framework";
export type LogChoice = "always" | "onFailure" | "never";

export interface SuiteDesign {
  name: string;
  flows: Flow[];
  environments: Environment[];
  /** "https://qa.example.com" → its setting. */
  hosts: Record<string, HostSetting>;
  /** What the API says to a bad value. */
  badValueStatus: number[];
  framework: FrameworkForm;
  /** By collection and environment: the values it was imported with, to read a new version of it the same way. */
  collections?: Record<string, Record<string, Record<string, string>>>;
  /** Opened from a file of a newer version of the app, whose file must not be written over. Never saved in one. */
  newer?: boolean;
}
