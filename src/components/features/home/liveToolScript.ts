/**
 * What the live tool window on the home page plays: the commands it types, the requests the batch editor lists,
 * the code each language shows in the Generate All preview, and the class the result shows. Kept apart from the
 * component so the picture and its tests read the same data.
 */

export const LIVE_CURLS = [
  'curl https://api.example.com/users -H "Authorization: Bearer $TOKEN"',
  "curl -X POST https://api.example.com/orders -H 'Content-Type: application/json' -d '{\"item\":42}'",
  "curl -X DELETE https://api.example.com/carts/9",
] as const;

export const LIVE_ROWS = [
  { method: "GET", path: "/users", headers: 2, body: "—" },
  { method: "POST", path: "/orders", headers: 1, body: "JSON" },
  { method: "DELETE", path: "/carts/9", headers: 0, body: "—" },
] as const;

export const LIVE_LANGUAGES = [
  {
    name: "REST Assured (Java)",
    code: `@Test
public void getUsers() {
  given()
    .header("Authorization", "Bearer " + env("TOKEN"))
  .when()
    .get("/users")
  .then()
    .statusCode(200);
}`,
  },
  {
    name: "Java HttpClient",
    code: `@Test
void getUsers() throws Exception {
  HttpRequest req = HttpRequest.newBuilder()
    .uri(URI.create(BASE + "/users"))
    .header("Authorization", "Bearer " + env("TOKEN"))
    .GET().build();
  assertEquals(200, client.send(req, ofString()).statusCode());
}`,
  },
  {
    name: "Playwright (TypeScript)",
    code: `test('GET /users', async ({ request }) => {
  const res = await request.get('/users', {
    headers: { Authorization: \`Bearer \${env('TOKEN')}\` },
  });
  expect(res.status()).toBe(200);
});`,
  },
  {
    name: "Playwright (Java)",
    code: `@Test
void getUsers() {
  APIResponse res = request.get("/users",
    RequestOptions.create()
      .setHeader("Authorization", "Bearer " + env("TOKEN")));
  assertEquals(200, res.status());
}`,
  },
  {
    name: "pytest (Python)",
    code: `def test_get_users():
    res = requests.get(
        f"{BASE}/users",
        headers={"Authorization": f"Bearer {env('TOKEN')}"},
    )
    assert res.status_code == 200`,
  },
] as const;

export const LIVE_RESULT_TABS = [
  "BatchApiTest.java",
  "pom.xml",
  "build.gradle",
  ".env.example",
] as const;

export const LIVE_RESULT = `// BatchApiTest.java: one test per request
public class BatchApiTest {

  @Test public void getUsers() {
    given().header("Authorization", "Bearer " + env("TOKEN"))
      .when().get("/users").then().statusCode(200);
  }

  @Test public void postOrders() {
    given().contentType(ContentType.JSON).body("{\\"item\\":42}")
      .when().post("/orders").then().statusCode(201);
  }

  @Test public void deleteCarts9() {
    when().delete("/carts/9").then().statusCode(204);
  }
}`;

export const LIVE_ZIP = "BatchApiTest.zip";

const TOKEN =
  /("(?:[^"\\]|\\.)*"|'[^']*'|`[^`]*`|\/\/[^\n]*|@\w+|\b(?:public|void|class|def|const|await|async|assert|throws|return|new|test)\b|\b\d+\b)/;

/** Splits code into plain text and coloured pieces: strings, comments, annotations, keywords and numbers. */
export function tokenize(code: string): Array<{ text: string; kind?: "s" | "c" | "k" | "n" }> {
  // split() with one capturing group puts the matches at the odd places.
  return code
    .split(TOKEN)
    .map((text, i) => {
      if (i % 2 === 0) return { text };
      if (/^["'`]/.test(text)) return { text, kind: "s" as const };
      if (text.startsWith("//")) return { text, kind: "c" as const };
      if (/^\d+$/.test(text)) return { text, kind: "n" as const };
      return { text, kind: "k" as const };
    })
    .filter((part) => part.text !== "");
}
