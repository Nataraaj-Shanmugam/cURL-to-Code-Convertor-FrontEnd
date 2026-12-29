/**
 * What the live tool window on the home page plays: the commands it types, the requests the Batch Editor lists,
 * the result tabs and the start of the class that Generate All makes for them (REST Assured, the dialog's
 * defaults, "Full project file" for pom.xml), and the .zip that Download All saves. Kept apart from the component
 * so the picture and its tests read the same data. The class is the generator's real output for these commands.
 */

export const LIVE_CURLS = [
  'curl https://api.example.com/users -H "Authorization: Bearer $API_TOKEN"',
  "curl -X POST https://api.example.com/orders -H 'Content-Type: application/json' -d '{\"item\":42}'",
  "curl -X DELETE https://api.example.com/carts/9",
] as const;

export const LIVE_ROWS = [
  { method: "GET", path: "/users" },
  { method: "POST", path: "/orders" },
  { method: "DELETE", path: "/carts/9" },
] as const;

export const LIVE_POM_OPTIONS = ["Dependencies only", "Full project file", "None"] as const;

export const LIVE_RESULT_TABS = [
  "Combined Test Class",
  "pom.xml",
  "build.gradle",
  "testng.xml",
  ".env.example",
] as const;

export const LIVE_RESULT = `public class BatchApiTest {

    @Test
    public void testGet_users() {
        // Secrets come from environment variables or a .env file (names in .env.example)
        String apiToken = env("API_TOKEN");

        RequestSpecification request = RestAssured.given().baseUri(setting("BASE_URL", "https://api.example.com"));

        // Request configuration: secret headers hidden from the log
        request.config(RestAssured.config()`;

export const LIVE_ZIP = "BatchApiTest.zip";

const TOKEN =
  /("(?:[^"\\]|\\.)*"|\/\/[^\n]*|@\w+|\b(?:public|private|static|void|class|new|return)\b|\b\d+\b)/;

/** Splits code into plain text and coloured pieces: strings, comments, annotations, keywords and numbers. */
export function tokenize(code: string): Array<{ text: string; kind?: "s" | "c" | "k" | "n" }> {
  // split() with one capturing group puts the matches at the odd places.
  return code
    .split(TOKEN)
    .map((text, i) => {
      if (i % 2 === 0) return { text };
      if (text.startsWith('"')) return { text, kind: "s" as const };
      if (text.startsWith("//")) return { text, kind: "c" as const };
      if (/^\d+$/.test(text)) return { text, kind: "n" as const };
      return { text, kind: "k" as const };
    })
    .filter((part) => part.text !== "");
}
