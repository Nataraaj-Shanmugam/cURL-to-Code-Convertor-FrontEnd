// Powerful Features: a small scene per feature, each showing the feature at work on the same
// request that How It Works uses (POST https://shop.test/users for John). Every scene is decorative: the feature's
// title and line carry the meaning, so the scene is aria-hidden where it is used.
//
// Depth: each scene has a back layer and a front layer. The front layer sits at translateZ(var(--lift)), so a
// parent with perspective and preserve-3d shows it floating above the back one; --lift defaults to 28px.
import type { CSSProperties, ReactNode } from "react";
import { Check, CheckCircle2, ChevronDown, FileCode2, KeyRound, Lock } from "lucide-react";
import { MethodBadge } from "@/components/ui/method-badge";

const MONO = "font-mono text-[11px] leading-[1.15rem]";

function Back({ children, className = "p-3" }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={`rounded-lg border border-border bg-card/95 shadow-md [transform:translateZ(0)] ${className}`}
    >
      {children}
    </div>
  );
}

function Front({
  children,
  className = "",
  style,
}: {
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <div
      className={`absolute rounded-lg border border-primary/30 bg-card shadow-xl shadow-primary/10 [transform:translateZ(var(--lift,28px))] ${className}`}
      style={style}
    >
      {children}
    </div>
  );
}

function Window({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Back className="">
      <div className="flex items-center gap-1.5 border-b border-border px-3 py-1.5">
        <span className="h-2 w-2 rounded-full bg-red-400/80" />
        <span className="h-2 w-2 rounded-full bg-amber-400/80" />
        <span className="h-2 w-2 rounded-full bg-emerald-400/80" />
        <span className="ml-2 font-mono text-[10px] text-muted-foreground">{title}</span>
      </div>
      <div className="p-3">{children}</div>
    </Back>
  );
}

/** Smart parsing: a raw cURL line, and the parts it was read into floating above it. */
export function ParseScene() {
  return (
    <div className="relative [transform-style:preserve-3d]">
      <Window title="Terminal">
        <pre className={`${MONO} whitespace-pre-wrap break-all text-muted-foreground`}>
          <span className="text-primary">$</span> curl -X POST https://shop.test/users \{"\n"}
          {"  "}-H &quot;Accept: application/json&quot; \{"\n"}
          {"  "}--json &apos;{"{"}&quot;name&quot;:&quot;John&quot;{"}"}&apos;
        </pre>
      </Window>
      <Front className="-bottom-5 right-2 flex flex-wrap items-center gap-1.5 px-2.5 py-2">
        <MethodBadge method="POST" />
        <span className={`${MONO} text-foreground`}>/users</span>
        <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px]">2 headers</span>
        <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px]">JSON body</span>
      </Front>
    </div>
  );
}

/** Visual editor: a header table with one value being edited in place. */
export function EditorScene() {
  const rows = [
    ["Accept", "application/json"],
    ["Content-Type", "application/json"],
  ];
  return (
    <div className="relative [transform-style:preserve-3d]">
      <Window title="Headers">
        <div className={`${MONO} grid grid-cols-[auto_1fr] gap-x-3 gap-y-1`}>
          {rows.map(([k, v]) => (
            <div key={k} className="contents">
              <span className="text-muted-foreground">{k}</span>
              <span className="truncate">{v}</span>
            </div>
          ))}
          <span className="text-muted-foreground">X-Request-Id</span>
          <span className="text-muted-foreground/60">…</span>
        </div>
      </Window>
      <Front className="-bottom-4 left-6 right-6 flex items-center gap-2 px-2.5 py-1.5">
        <span className={`${MONO} text-muted-foreground`}>X-Request-Id</span>
        <span
          className={`${MONO} flex-1 rounded border border-primary/50 bg-background px-1.5 text-foreground`}
        >
          order-42
          <span className="ml-px inline-block h-3 w-px translate-y-0.5 animate-pulse bg-primary" />
        </span>
      </Front>
    </div>
  );
}

/** Ready-to-run tests: the assertion in the code, and the passing run floating above it. */
export function TestsScene() {
  return (
    <div className="relative [transform-style:preserve-3d]">
      <Window title="CreateUserTest.java">
        <pre className={`${MONO} whitespace-pre-wrap break-words text-muted-foreground`}>
          given().body(requestBody){"\n"}
          .when().post(&quot;/users&quot;){"\n"}
          .then().log().all(){"\n"}
          {"      "}
          <span className="text-foreground">.statusCode(201)</span>;
        </pre>
      </Window>
      <Front className="-bottom-5 right-3 flex items-center gap-2 border-success/40 px-2.5 py-1.5">
        <CheckCircle2 className="h-4 w-4 text-success" />
        <span className={`${MONO} text-foreground`}>createUser</span>
        <span className="rounded bg-success/15 px-1.5 font-mono text-[10px] font-semibold text-success">
          201 · 142 ms
        </span>
      </Front>
    </div>
  );
}

/** JSON body editor: the body as a tree, with the nested object open and one value picked. */
export function JsonScene() {
  return (
    <div className="relative [transform-style:preserve-3d]">
      <Window title="Body · JSON">
        <div className={`${MONO} space-y-0.5`}>
          <div className="flex items-center gap-1">
            <ChevronDown className="h-3 w-3 text-muted-foreground" />
            <span className="text-muted-foreground">body</span>
          </div>
          <div className="pl-4">
            <span className="text-primary">name</span>: &quot;John&quot;
          </div>
          <div className="flex items-center gap-1 pl-4">
            <ChevronDown className="h-3 w-3 text-muted-foreground" />
            <span className="text-primary">address</span>
          </div>
          <div className="pl-8">
            <span className="rounded bg-primary/10 px-1 text-foreground">
              city: &quot;Chennai&quot;
            </span>
          </div>
          <div className="pl-8 text-muted-foreground">zip: &quot;600001&quot;</div>
          <div className="pl-4 text-muted-foreground">tags: [2]</div>
        </div>
      </Window>
      <Front className="-bottom-4 right-3 px-2.5 py-1.5">
        <span className={`${MONO} text-muted-foreground`}>address.city</span>{" "}
        <span className={`${MONO} rounded bg-primary/10 px-1 text-foreground`}>
          &quot;Chennai&quot;
        </span>
      </Front>
    </div>
  );
}

/** Secrets kept out: the pasted token is masked, and the code reads it from the environment. */
export function SecretsScene() {
  return (
    <div className="relative [transform-style:preserve-3d]">
      <Window title="Pasted cURL">
        <div className={`${MONO} text-muted-foreground`}>
          -H &quot;Authorization: Bearer{" "}
          <span className="rounded bg-muted px-1 tracking-widest text-foreground">••••••••</span>
          &quot;
        </div>
        {/* The room below keeps this line clear of the card in front, which covers the window's lower edge. */}
        <div className="mb-8 mt-2 flex items-center gap-1.5 text-[10px] text-muted-foreground">
          <Lock className="h-3 w-3" /> Token masked, never written into the test
        </div>
      </Window>
      <Front className="-bottom-6 left-4 right-4 px-2.5 py-1.5">
        <div className="mb-1 flex items-center gap-1.5 text-[10px] text-muted-foreground">
          <KeyRound className="h-3 w-3 text-primary" /> In the test
        </div>
        <code className="break-all font-mono text-[10px] leading-4 text-foreground sm:text-[11px]">
          System.getenv(&quot;API_TOKEN&quot;)
        </code>
      </Front>
    </div>
  );
}

/** Build files included: the three build files, fanned out in depth. */
export function BuildScene() {
  const files = [
    { name: "pom.xml", line: "<artifactId>rest-assured</artifactId>" },
    { name: "package.json", line: '"@playwright/test": "^1.66.0"' },
    { name: "requirements.txt", line: "requests>=2.32,<3\npytest>=8" },
  ];
  return (
    <div className="relative h-36 [transform-style:preserve-3d]">
      {files.map((f, i) => (
        <div
          key={f.name}
          className="absolute left-0 right-0 rounded-lg border border-border bg-card p-2.5 shadow-lg"
          style={{
            top: `${i * 34}px`,
            transform: `translateZ(calc(var(--lift, 28px) * ${i * 0.6}))`,
          }}
        >
          <div className="mb-1 flex items-center gap-1.5">
            <FileCode2 className="h-3.5 w-3.5 text-primary" />
            <span className="font-mono text-[11px] font-semibold">{f.name}</span>
            {i === files.length - 1 && <Check className="ml-auto h-3.5 w-3.5 text-success" />}
          </div>
          <pre className="font-mono text-[10px] leading-4 text-muted-foreground whitespace-pre-wrap break-all">
            {f.line}
          </pre>
        </div>
      ))}
    </div>
  );
}

/** Class or method, with POJOs: a Lombok POJO for the body, and the choice of a full class or the method alone. */
export function PojoScene() {
  return (
    <div className="relative [transform-style:preserve-3d]">
      <Window title="User.java">
        <pre className={`${MONO} whitespace-pre-wrap break-words text-muted-foreground`}>
          <span className="text-primary">@Data @Builder</span>
          {"\n"}public class User {"{"}
          {"\n"}
          {"  "}private String name;{"\n"}
          {"  "}private Address address;{"\n"}
          {"}"}
        </pre>
      </Window>
      <Front className="-bottom-4 right-3 flex overflow-hidden p-0.5 text-[10px] font-semibold">
        <span className="rounded-md px-2 py-1 text-muted-foreground">Full class</span>
        <span className="rounded-md bg-primary px-2 py-1 text-primary-foreground">Method only</span>
      </Front>
    </div>
  );
}
