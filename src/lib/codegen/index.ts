/**
 * Code generation in the browser: a parsed cURL command becomes a request model, and an emitter per target
 * turns the model into a test. generateResponse() returns the shape the 3.0 back end's generate endpoints did.
 */
import type {
  CodeGenerationConfig,
  CodeGenerationResponse,
  DataFormat,
  ParsedCurl,
} from "@/types/curl";
import { buildRequestModel, resolveFormat, type RequestModel } from "./model";
import { emitRestAssured, type RestAssuredOptions } from "./emitters/restAssured";
import { generatePom, javaMajor, type PomOptions } from "./pom";

export type TargetId = "java-restassured";

export interface TargetInfo {
  id: TargetId;
  label: string;
  /** Language for syntax highlighting. */
  language: "java" | "typescript" | "python";
  fileExtension: string;
}

export const TARGETS: readonly TargetInfo[] = [
  { id: "java-restassured", label: "Java · REST Assured", language: "java", fileExtension: "java" },
];

/** Lines of the .env.example file: the variable names only, never the values from the cURL command. */
export function envExample(model: RequestModel): string {
  if (!model.secrets.length) return "";
  return [
    "# Environment variables the generated test reads. Set them before running it;",
    "# never commit real values.",
    ...model.secrets.map((s) => `${s.env}=`),
    "",
  ].join("\n");
}

export function pomOptions(
  config: CodeGenerationConfig,
  needPojo: boolean,
  format: DataFormat,
  dependenciesOnly: boolean
): PomOptions {
  const pom = config.pomConfig;
  return {
    pomType: dependenciesOnly ? "dependencies_only" : (pom?.pomType ?? "full"),
    projectInfo: pom?.projectInfo,
    needPojo,
    dataFormat: format,
    // The pom follows the test framework the code uses.
    includeJunit: config.testFramework === "junit5" || !!pom?.includeJunit,
    includeAllure: !!pom?.includeAllure,
    includeExtent: !!pom?.includeExtent,
    includeExcel: !!pom?.includeExcel,
    includeFaker: !!pom?.includeFaker,
    includeLogging: pom?.includeLogging ?? true,
    includeCommonsIo: !!pom?.includeCommonsIo,
    javaVersion: pom?.javaVersion ?? "11",
  };
}

/** The emitter options for `parsed` under `config`, as the 3.0 back end read them. */
export function restAssuredOptions(
  parsed: ParsedCurl,
  config: CodeGenerationConfig,
  format: DataFormat
): RestAssuredOptions {
  return {
    option: config.option === "method" ? "method" : "full",
    className: config.serviceName || "ApiTest",
    methodName: config.methodName,
    assertStatus: config.assertionRequired,
    statusCode: config.statusCode ?? "200",
    logging: config.loggingRequired,
    needPojo: config.needPojo,
    pojoClassName: config.pojoClassName,
    style: config.useFluentApi ? "fluent" : "spec",
    framework: config.testFramework ?? "testng",
    retry: config.includeRetry,
    maxRetries: config.maxRetries,
    retryDelay: config.retryDelay,
    testGroups: config.testGroups ?? [],
    priority: config.testPriority,
    description: config.testDescription,
    assertResponseTime: config.assertResponseTime,
    maxResponseTimeMs: config.maxResponseTimeMs,
    dataFormat: format,
    javaMajor: config.generatePom ? javaMajor(config.pomConfig?.javaVersion ?? "11") : 11,
    rawBody: parsed.data,
  };
}

/** A test for `parsed`, in the response shape of the 3.0 back end (plus env_example). */
export function generateResponse(
  parsed: ParsedCurl,
  config: CodeGenerationConfig
): CodeGenerationResponse {
  const format = resolveFormat(parsed, config.dataFormat);
  const model = buildRequestModel(parsed, { secrets: config.secretsAsEnv ? "env" : "inline" });
  const result = emitRestAssured(model, restAssuredOptions(parsed, config, format));
  const hasPojo = Object.keys(result.pojoClasses).length > 0;
  const response: CodeGenerationResponse = {
    success: true,
    generated_code: result.code,
    complete_code: hasPojo ? `${result.pojoCode}\n\n${result.code}` : result.code,
    language: "java-restassured",
    warnings: result.warnings,
  };
  if (hasPojo) {
    response.pojo_code = result.pojoCode;
    response.pojo_classes = result.pojoClasses;
  }
  if (config.generatePom)
    response.pomXml = generatePom(pomOptions(config, config.needPojo, format, false));
  else if (config.option === "method")
    response.pom_dependencies = generatePom(pomOptions(config, hasPojo, format, true));
  const env = envExample(model);
  if (env) response.env_example = env;
  return response;
}
