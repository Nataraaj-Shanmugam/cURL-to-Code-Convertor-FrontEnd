import { Eye } from "lucide-react";
import { MethodBadge } from "@/components/ui/method-badge";

const ROWS: Array<{ label: string; value: string; hidden?: boolean }> = [
  { label: "Base URL", value: "https://api.example.com" },
  { label: "Endpoint", value: "/users" },
  { label: "Authorization", value: "Bearer ••••••••", hidden: true },
  { label: "Content-Type", value: "application/json" },
  { label: "name", value: '"John"' },
];

const CODE = `@Test
public void createUser() {
    given()
        .baseUri("https://api.example.com")
        .header("Authorization", "Bearer " + System.getenv("API_TOKEN"))
        .contentType(ContentType.JSON)
        .body(Map.of("name", "John"))
    .when()
        .post("/users")
    .then()
        .statusCode(201);
}`;

/**
 * A drawing of the editor with the live code beside it, in the app's own colours, so it follows the theme. It is
 * an illustration of the product, not a capture of a real session.
 */
export default function ProductPreview() {
  return (
    <figure className="mx-auto max-w-5xl">
      <div
        className="overflow-hidden rounded-xl border border-border bg-card shadow-2xl shadow-primary/5"
        aria-hidden="true"
      >
        <div className="flex items-center gap-2 border-b border-border bg-muted/60 px-4 py-2.5">
          <div className="flex gap-1.5">
            <span className="h-3 w-3 rounded-full bg-red-400/70" />
            <span className="h-3 w-3 rounded-full bg-yellow-400/70" />
            <span className="h-3 w-3 rounded-full bg-green-400/70" />
          </div>
          <span className="ml-2 font-mono text-xs text-muted-foreground">Curl Craft Assured: editor</span>
        </div>
        <div className="grid gap-4 p-4 md:grid-cols-2">
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-sm font-semibold">
              Request details <MethodBadge method="POST" />
            </div>
            {ROWS.map((row) => (
              <div key={row.label} className="rounded-md border border-border bg-muted/40 px-3 py-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                  {row.label}
                  {row.hidden && <Eye className="h-3 w-3 text-muted-foreground" />}
                </div>
                <div className="truncate font-mono text-xs text-muted-foreground">{row.value}</div>
              </div>
            ))}
          </div>
          <div className="flex min-w-0 flex-col gap-2">
            <div className="flex items-center justify-between text-sm font-semibold">
              Live code
              <span className="rounded border border-border px-2 py-0.5 text-xs font-normal text-muted-foreground">
                REST Assured (Java)
              </span>
            </div>
            <pre className="flex-1 overflow-hidden rounded-md border border-code-border bg-code p-3 font-mono text-[11px] leading-relaxed text-code-foreground">
              {CODE}
            </pre>
          </div>
        </div>
      </div>
      <figcaption className="mt-3 text-center text-sm text-muted-foreground">
        Edit the request on the left and the test code on the right follows as you type.
      </figcaption>
    </figure>
  );
}
