import { Download } from "lucide-react";
import { MethodBadge } from "@/components/ui/method-badge";

const PANEL =
  "absolute rounded-xl border border-border bg-card shadow-2xl shadow-primary/10 overflow-hidden";

const TABS = ["REST Assured", "HttpClient", "Playwright", "pytest"] as const;

/**
 * The hero picture: the cURL command, the editor and the generated test as three panels tilted in 3D, back to
 * front, the way a request moves through the app. CSS transforms only (no WebGL), decorative, and still when the
 * reader asks for reduced motion.
 */
export default function HeroStack3D() {
  return (
    <div aria-hidden="true" className="group relative h-[420px] [perspective:1400px]">
      <div className="absolute inset-0 animate-float-3d">
        <div className="relative h-full transition-transform duration-700 ease-out [transform-style:preserve-3d] [transform:rotateX(12deg)_rotateY(-24deg)_rotateZ(2deg)] group-hover:[transform:rotateX(6deg)_rotateY(-14deg)_rotateZ(1deg)]">
          {/* Back: the cURL command */}
          <div className={`${PANEL} left-0 top-0 w-[74%] [transform:translateZ(-70px)]`}>
            <div className="flex items-center gap-2 px-3 py-2 bg-muted/60 border-b border-border">
              <span className="w-2.5 h-2.5 rounded-full bg-red-400/70" />
              <span className="w-2.5 h-2.5 rounded-full bg-yellow-400/70" />
              <span className="w-2.5 h-2.5 rounded-full bg-green-400/70" />
              <span className="ml-1 text-[11px] text-muted-foreground font-mono">terminal</span>
            </div>
            <div className="p-4 font-mono text-xs leading-relaxed text-muted-foreground">
              <p>
                <span className="text-primary">$</span> curl -X POST \
              </p>
              <p className="pl-3">"https://api.example.com/users" \</p>
              <p className="pl-3">
                -H <span className="text-accent-foreground">"Authorization: Bearer …"</span> \
              </p>
              <p className="pl-3">
                -d <span className="text-accent-foreground">'{`{"name": "John"}`}'</span>
              </p>
            </div>
          </div>

          {/* Middle: the parsed request in the editor */}
          <div className={`${PANEL} left-[13%] top-[27%] w-[70%] [transform:translateZ(0px)]`}>
            <div className="flex items-center gap-2 px-3 py-2 border-b border-border">
              <MethodBadge method="POST" />
              <span className="font-mono text-xs font-semibold text-foreground">/users</span>
              <span className="ml-auto text-[10px] text-muted-foreground">Editor</span>
            </div>
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 p-3 text-[11px]">
              <dt className="text-muted-foreground">Base URL</dt>
              <dd className="font-mono truncate">https://api.example.com</dd>
              <dt className="text-muted-foreground">Authorization</dt>
              <dd className="font-mono">Bearer ••••••••</dd>
              <dt className="text-muted-foreground">name</dt>
              <dd className="font-mono">"John"</dd>
            </dl>
          </div>

          {/* Front: the generated test, in any of the targets, ready to download */}
          <div
            className={`${PANEL} left-[26%] top-[55%] w-[72%] border-code-border bg-code [transform:translateZ(80px)]`}
          >
            <div className="flex items-center gap-1 px-2 pt-2 border-b border-code-border">
              {TABS.map((tab, i) => (
                <span
                  key={tab}
                  className={
                    i === 0
                      ? "rounded-t-md bg-primary px-2 py-1 text-[10px] font-semibold text-primary-foreground"
                      : "px-2 py-1 text-[10px] text-code-foreground/60"
                  }
                >
                  {tab}
                </span>
              ))}
            </div>
            <pre className="m-0 px-3 py-2.5 font-mono text-[11px] leading-relaxed text-code-foreground">
              {`given()
    .header("Authorization", token)
    .body(Map.of("name", "John"))
.when().post("/users")
.then().statusCode(201);`}
            </pre>
            <div className="flex items-center justify-end px-3 pb-2.5">
              <span className="inline-flex items-center gap-1.5 rounded-md bg-primary px-2.5 py-1 text-[10px] font-semibold text-primary-foreground">
                <Download className="h-3 w-3" />
                Download All
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
