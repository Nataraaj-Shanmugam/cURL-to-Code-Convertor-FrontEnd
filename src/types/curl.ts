/**
 * Type definitions for cURL parsing and handling
 */

export interface ParsedCurl {
  // Core fields — always returned by BE /api/parse
  method: string;
  url?: string;
  base_url: string;
  endpoint: string;
  path_template?: string;
  path_parameters?: unknown[];
  query_params?: Record<string, unknown>;
  headers?: Record<string, string>;
  data?: string | object;
  form_data?: Record<string, unknown>;
  /** `-F 'field=value;type=…'`: the part's content type, by field name. */
  form_data_types?: Record<string, string>;
  form_files?: Record<string, string>;
  form_file_types?: Record<string, string>;
  cookies?: Record<string, unknown>;
  /** The body as given (before --data-urlencode parts are added). */
  data_raw?: string;
  data_type?: "json" | "form-urlencoded" | "raw" | "multipart";
  data_file?: string;
  cookie_file?: string;
  warnings?: string[];

  // Config sections — returned by BE as grouped objects
  auth_config?: Record<string, unknown>;
  proxy_config?: Record<string, unknown>;
  network_config?: Record<string, unknown>;
  ssl_config?: Record<string, unknown>;
  transfer_config?: Record<string, unknown>;
  protocol_config?: Record<string, unknown>;
  output_config?: Record<string, unknown>;
  ftp_config?: Record<string, unknown>;
  mail_config?: Record<string, unknown>;
  misc_flags?: Record<string, unknown>;

  // Legacy/defensive fields — not returned by current BE parser
  // but referenced in editor skip-lists for forward compatibility
  raw_data?: string | null;
  auth?: unknown;
  proxy?: string | null;
  user_agent?: string | null;
  referer?: string | null;
  flags?: Record<string, unknown>;
  all_options?: unknown[];
  meta?: Record<string, unknown> | null;
}


export interface MultipartField {
  name: string;
  value: string | File;
  filename?: string;
  contentType?: string;
}

export interface ParsedCurlResponse {
  success: boolean;
  data: ParsedCurl;
  meta?: Record<string, unknown>;
  error?: ApiError;
}

export type FilterState = Record<string, boolean>;

// API Error type matching backend v2.0.0
export interface ApiError {
  code: string;
  message: string;
  details?: unknown;
}

// API Response wrapper type
export interface ApiResponse<T = unknown> {
  success: boolean;
  data?: T;
  error?: ApiError | string;
  message?: string;
  meta?: Record<string, unknown>;
}

// Code generation response from backend v2.0.0. Field names are production's (origin/master):
// generated_code, pojo_code, pomXml; pojo_classes / complete_code are optional extras.
export interface CodeGenerationResponse {
  success: boolean;
  generated_code?: string;
  pojo_code?: string;
  pojo_classes?: Record<string, string>;
  complete_code?: string;
  /** Generated pom.xml (full POM or dependencies only, as requested in config.pomConfig). */
  pomXml?: string;
  warnings?: string[];
  /** Dependencies a method-only snippet needs, when no pom.xml was asked for. */
  pom_dependencies?: string;
  /** Names of the environment variables the test reads (secrets as environment variables). */
  env_example?: string;
  structured_json?: unknown;
  language?: string;
  error?: ApiError | string;
  meta?: Record<string, unknown>;
}

// ---- POM / full generate contract (mirrors production's CodeGenerationConfig, origin/master) ----
export interface PomProjectInfo {
  groupId: string;
  artifactId: string;
  version: string;
  name: string;
  description: string;
}

export interface PomGenerationConfig {
  pomType: "full" | "dependencies_only";
  projectInfo?: PomProjectInfo;
  includeJunit: boolean;
  includeAllure: boolean;
  includeExtent: boolean;
  includeExcel: boolean;
  includeFaker: boolean;
  includeLogging: boolean;
  includeCommonsIo: boolean;
  javaVersion: "8" | "11" | "17" | "21";
}

export type DataFormat = "json" | "xml" | "both";

/** The `config` object of POST /api/generate-from-parsed, exactly the field set production sends. */
export interface CodeGenerationConfig {
  option: "full" | "method";
  /** The test class name (production calls it serviceName). */
  serviceName?: string;
  methodName: string;
  assertionRequired: boolean;
  statusCode?: string;
  loggingRequired: boolean;
  needPojo: boolean;
  /** Base name of the generated POJO class; only sent when needPojo is true. */
  pojoClassName?: string;
  /** given().when().then() in place of a RequestSpecification variable. */
  useFluentApi: boolean;
  includeRetry: boolean;
  /** Attempts and delay (ms) when includeRetry is on; 3 and 1000 when absent. */
  maxRetries?: number;
  retryDelay?: number;
  /** Test framework; TestNG when absent. */
  testFramework?: "testng" | "junit5";
  /** Read secret headers, cookies, query parameters, passwords and tokens from environment variables. */
  secretsAsEnv?: boolean;
  testGroups?: string[];
  testPriority?: number;
  testDescription?: string;
  assertResponseTime: boolean;
  maxResponseTimeMs?: number;
  generatePom: boolean;
  dataFormat?: DataFormat;
  pomConfig?: PomGenerationConfig;
}

// Code generation config matching backend v2.0.0
export interface CodeGenConfig {
  option: string;
  className: string;
  methodName: string;
  assertionRequired: boolean;
  statusCode: string;
  loggingRequired: boolean;
  needPojo: boolean;
}
