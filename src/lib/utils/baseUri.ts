const GIVEN_CALL = /\bgiven\(\)/;
const BASE_URI_SET = /\.baseUri\s*\(|RestAssured\.baseURI\s*=/;

/** Escapes a value for a Java string literal. */
const javaString = (value: string) =>
  value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r/g, "\\r").replace(/\n/g, "\\n");

/**
 * Points one generated test method at its own host.
 *
 * A method generated on its own ("Test Method Only") carries a relative path such as "/posts/1"
 * and relies on the class's @BeforeClass to set RestAssured.baseURI. The batch dialog builds its
 * class from methods alone, so without this every request would go to RestAssured's default
 * (localhost). The request-scoped `.baseUri()` also lets one class hold requests to different hosts.
 */
export function withBaseUri(methodCode: string, baseUrl: string | null | undefined): string {
  const url = (baseUrl ?? "").trim();
  if (!url || BASE_URI_SET.test(methodCode)) return methodCode;
  if (GIVEN_CALL.test(methodCode)) {
    return methodCode.replace(GIVEN_CALL, `given().baseUri("${javaString(url)}")`);
  }
  // Unexpected code shape: say where the request should go rather than let it hit localhost.
  return `// NOTE: set the base URI for this request: ${url}\n${methodCode}`;
}
