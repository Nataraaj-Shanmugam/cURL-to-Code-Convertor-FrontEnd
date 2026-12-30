import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ShieldCheck } from "lucide-react";
import { modifierKey } from "@/lib/utils/platform";
import { cn } from "@/lib/utils";
import { GITHUB_URL } from "@/constants/links";
import { TARGETS, type TargetId } from "@/lib/codegen/targets/info";

/** One entry per section, in page order; the contents list is built from it. */
const SECTIONS = [
  { id: "quick-start", title: "Quick start" },
  { id: "input", title: "What you can paste or import" },
  { id: "editor", title: "The editor" },
  { id: "targets", title: "Test code you can generate" },
  { id: "secrets", title: "Secrets" },
  { id: "batches", title: "Many requests at once" },
  { id: "suites", title: "Designing tests" },
  { id: "shortcuts", title: "Keyboard shortcuts" },
  { id: "privacy", title: "Privacy" },
  { id: "help", title: "Feedback and source code" },
] as const;

type SectionId = (typeof SECTIONS)[number]["id"];

/** Ctrl or ⌘, for the shortcuts table. */
const MOD = modifierKey();

function Section({ id, children }: { id: SectionId; children: ReactNode }) {
  const title = SECTIONS.find((s) => s.id === id)!.title;
  return (
    <section
      aria-labelledby={`${id}-heading`}
      className="space-y-3 scroll-mt-24 border-t border-border pt-8 first:border-t-0 first:pt-0"
      id={id}
    >
      <h2 id={`${id}-heading`} className="text-xl font-semibold font-mono">
        {title}
      </h2>
      {children}
    </section>
  );
}

/** How to run each target's project; names and file lists come from the target registry. */
const RUN_COMMAND: Record<TargetId, string> = {
  "java-restassured": "mvn test",
  "java-httpclient": "mvn test",
  "playwright-ts": "npm install, then npx playwright test",
  "playwright-java": "mvn test",
  "python-pytest": "pip install -r requirements.txt, then pytest",
};

/** What the suite workspace offers, in the order of its screens. */
const SUITE_PARTS = [
  {
    name: "Data cases",
    text: "Give fields values that work and values that should be rejected. The app combines them, one at a time, every pair or all, and each row becomes a test. Rows can also come from a spreadsheet, a CSV or a JSON file.",
  },
  {
    name: "Checks",
    text: "Paste an answer to get checks on its fields and shape. IDs, dates and tokens are checked by their form, because they change on every call. The answer itself is not kept.",
  },
  {
    name: "Flows",
    text: "Run requests in order and pass values on: sign in once, create, read, wait for a status, clean up.",
  },
  {
    name: "Where values come from",
    text: "Make a value a setting, a secret, a date or new on each run, everywhere it is used, or work it out with your own code.",
  },
  {
    name: "Environments and API spec",
    text: "Give each environment its own host and settings. Attach an OpenAPI file for the limits of each field and to see which documented answers have a case.",
  },
  {
    name: "Compare",
    text: "Put a new version of the API next to the suite. Renamed fields and moved addresses take their cases, checks and flows along.",
  },
];

const Kbd = ({ children }: { children: ReactNode }) => (
  <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-xs">
    {children}
  </kbd>
);

/**
 * The section being read: the lowest one in the top band of the screen. Drives the
 * highlight in the contents list; without IntersectionObserver the first section stays highlighted.
 */
function useActiveSection(): SectionId {
  const [active, setActive] = useState<SectionId>(SECTIONS[0].id);
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const visible = new Set<string>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const id = (entry.target as HTMLElement | undefined)?.id;
          if (!id) continue;
          if (entry.isIntersecting) visible.add(id);
          else visible.delete(id);
        }
        // Of the sections in the top band, the lowest is the one just scrolled to.
        const current = [...SECTIONS].reverse().find((s) => visible.has(s.id));
        if (current) setActive(current.id);
      },
      { rootMargin: "-80px 0px -55% 0px" }
    );
    SECTIONS.forEach((s) => {
      const el = document.getElementById(s.id);
      if (el) observer.observe(el);
    });
    return () => observer.disconnect();
  }, []);
  return active;
}

const STEP_CLASS = "rounded-lg border border-border bg-card p-4 flex gap-3";
const StepNumber = ({ n }: { n: number }) => (
  <span
    aria-hidden="true"
    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground"
  >
    {n}
  </span>
);

export default function Docs() {
  const active = useActiveSection();
  return (
    <div className="max-w-6xl mx-auto px-1 py-6 text-sm leading-relaxed">
      <header className="mb-8 max-w-3xl space-y-2 border-b border-border pb-6 lg:ml-[16rem]">
        <h1 className="text-3xl font-bold tracking-tight font-mono">Documentation</h1>
        <p className="text-base text-muted-foreground">
          Curl Craft Assured turns cURL commands into API tests you can run. Paste a command, check
          it in a visual editor, and copy or download the test code with its build files. Everything
          runs in your browser.
        </p>
      </header>

      <div className="lg:grid lg:grid-cols-[13rem_minmax(0,1fr)] lg:gap-12">
        <nav aria-label="On this page" className="mb-8 lg:mb-0">
          <div className="lg:sticky lg:top-24">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2">
              On this page
            </h2>
            <ol className="-mx-1 flex gap-2 overflow-x-auto pb-2 lg:mx-0 lg:block lg:space-y-0.5 lg:overflow-visible lg:border-l lg:border-border lg:pb-0">
              {SECTIONS.map((s) => (
                <li key={s.id} className="shrink-0">
                  <a
                    href={`#${s.id}`}
                    aria-current={active === s.id ? "location" : undefined}
                    className={cn(
                      "block whitespace-nowrap rounded-full border border-border px-3 py-1.5 text-muted-foreground transition-colors hover:text-foreground",
                      "lg:-ml-px lg:whitespace-normal lg:rounded-none lg:border-0 lg:border-l-2 lg:border-transparent lg:py-1 lg:pl-3",
                      active === s.id &&
                        "border-primary bg-primary/10 font-medium text-foreground lg:border-primary lg:bg-transparent"
                    )}
                  >
                    {s.title}
                  </a>
                </li>
              ))}
            </ol>
          </div>
        </nav>

        <div className="min-w-0 max-w-3xl space-y-8">
          <Section id="quick-start">
            <ol className="grid gap-3 sm:grid-cols-2">
              <li className={STEP_CLASS}>
                <StepNumber n={1} />
                <p>
                  Open the{" "}
                  <Link to="/playground" className="text-primary underline underline-offset-4">
                    Playground
                  </Link>{" "}
                  and paste a cURL command, for example one copied from your browser's developer
                  tools.
                </p>
              </li>
              <li className={STEP_CLASS}>
                <StepNumber n={2} />
                <p>
                  Choose <strong>Parse cURL</strong>. The request opens in the editor, split into
                  the URL, headers, query parameters, body and settings.
                </p>
              </li>
              <li className={STEP_CLASS}>
                <StepNumber n={3} />
                <p>
                  Change anything you need. On a wide screen the test code updates beside the
                  editor.
                </p>
              </li>
              <li className={STEP_CLASS}>
                <StepNumber n={4} />
                <p>
                  Choose <strong>Generate Code</strong>, pick a language and framework, and copy or
                  download the files.
                </p>
              </li>
            </ol>
          </Section>

          <Section id="input">
            <ul className="list-disc pl-5 space-y-1">
              <li>
                cURL commands as copied from a terminal or from Chrome, Firefox or Edge, including
                Windows <code>^</code> line breaks and PowerShell quoting.
              </li>
              <li>
                Several commands at once: paste them into one box, such as the browser&apos;s{" "}
                <strong>Copy all as cURL</strong>, or add more boxes with{" "}
                <strong>Add another cURL</strong>. Then choose <strong>Parse All</strong>.
              </li>
              <li>
                Through <strong>Import</strong>: a Postman collection with its tests (and an
                optional environment file for <code>{"{{variables}}"}</code>), an OpenAPI 3 or
                Swagger 2 file (JSON or YAML), a browser's HAR recording, or a suite you saved here.
              </li>
            </ul>
            <p className="text-muted-foreground">
              To try it first, pick one of the examples under the input; it fills in a ready-made
              command.
            </p>
          </Section>

          <Section id="editor">
            <ul className="list-disc pl-5 space-y-1">
              <li>
                Fields use plain names such as Base URL, Follow redirects and Skip certificate
                check. A proxy shows as host, port, type and sign-in.
              </li>
              <li>
                Add, edit or delete headers, query parameters, cookies, form fields and JSON body
                fields. Undo and redo cover every change.
              </li>
              <li>
                Press Enter to save a value and Esc to put the old one back. The code already uses
                what you typed, saved or not.
              </li>
              <li>
                The Endpoint box also takes a whole address: it replaces the base URL and the query
                parameters too.
              </li>
              <li>
                <strong>Live code</strong> in the toolbar shows or hides the test code beside the
                editor on screens 1024 pixels and wider. <strong>More options</strong> opens the
                full Generate dialog.
              </li>
              <li>Your edits are kept for this browser tab only, with secrets removed.</li>
            </ul>
          </Section>

          <Section id="targets">
            <p>
              The Generate dialog opens on a full test class and remembers what you chose last. The
              language is one choice: the live code, Generate Code and Generate All show the same.
              Every target can expect a status code and log the request and response. It writes a
              project with shared setup, tests for your own framework, or everything in one file.
            </p>
            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full text-left">
                <caption className="sr-only">
                  Targets, the files each one gives you, and how to run them
                </caption>
                <thead className="bg-muted/60">
                  <tr>
                    <th scope="col" className="p-2 font-semibold">
                      Target
                    </th>
                    <th scope="col" className="p-2 font-semibold">
                      You get
                    </th>
                    <th scope="col" className="p-2 font-semibold">
                      Run it with
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {TARGETS.map((target) => (
                    <tr key={target.id} className="border-t border-border align-top">
                      <th scope="row" className="p-2 font-medium whitespace-nowrap">
                        {target.label}
                      </th>
                      <td className="p-2">{target.description}</td>
                      <td className="p-2 font-mono text-xs">{RUN_COMMAND[target.id]}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-muted-foreground">
              The Java targets let you choose TestNG or JUnit 5. REST Assured can also write the
              given/when/then style, Lombok POJO classes for a JSON or XML body, and a test method
              alone instead of a full class.
            </p>
          </Section>

          <Section id="secrets">
            <ul className="list-disc pl-5 space-y-1">
              <li>
                Values that look like passwords, tokens, keys or session cookies are hidden on
                screen. Each one says why it is hidden, and you can reveal it with one click.
              </li>
              <li>
                <strong>Read secrets from environment variables</strong> is on by default, in the
                live code and in both Generate dialogs, so tokens stay out of the code; a{" "}
                <code>.env.example</code> file lists the names. The tests read each one from an
                environment variable, or from a <code>.env</code> file in the folder you run them
                from: copy <code>.env.example</code> to <code>.env</code> and fill in the values. A
                REST Assured method on its own reads only the environment. Turn the option off to
                write the values into the code.
              </li>
              <li>
                <strong>Copy redacted</strong> copies the code with secrets masked; use{" "}
                <strong>Copy with secrets</strong> only when you mean to. Downloads keep the real
                values unless you tick <strong>Redact secrets in downloaded files</strong>.
              </li>
              <li>
                A Java project with a full <code>pom.xml</code> downloads as one .zip: the tests
                under <code>src/test/java</code>, with a <code>build.gradle</code> next to the pom,
                so <code>mvn test</code> and <code>gradle test</code> both run it as unzipped. A
                Playwright TypeScript or pytest project is one .zip too. Each has a{" "}
                <code>.gitignore</code> that keeps <code>.env</code> and the reports out of version
                control.
              </li>
              <li>
                When a request gets no answer, the generated test says why and leaves out the
                headers, so tokens stay out of the output and the reports. For Playwright
                TypeScript, add reporters in <code>playwright.config.ts</code>:{" "}
                <code>--reporter</code> on the command line replaces the one that hides them.
              </li>
            </ul>
          </Section>

          <Section id="batches">
            <p>
              Parsing several commands, or importing several requests, opens the batch editor.
              Select a request on the left to edit it, and choose <strong>Generate All</strong> for
              one test class with a method per request, or give each request its own file; Download
              All then saves them as one .zip. Method names are made unique, each request expects a
              sensible status (201 for POST, 204 for DELETE, 200 otherwise) that you can change, and{" "}
              <strong>Stop</strong> cancels a long run.
            </p>
          </Section>

          <Section id="suites">
            <p>
              With one request or many, you can say what to test, and get a project that tests it.
              The <strong>Example suite</strong> under the input shows a finished one.
            </p>
            <dl className="grid gap-3 sm:grid-cols-2">
              {SUITE_PARTS.map(({ name, text }) => (
                <div key={name} className="rounded-lg border border-border bg-card p-4">
                  <dt className="font-semibold">{name}</dt>
                  <dd className="mt-1 text-muted-foreground">{text}</dd>
                </div>
              ))}
            </dl>
            <p>
              <strong>Save file</strong> keeps the whole suite as one file, without its secrets, for
              later or for a colleague.
            </p>
            <p>
              <strong>Keep in this browser</strong>, under the suite&apos;s name, saves every change
              here as well, so the Playground lists the suite on your next visit. It is off until
              you turn it on, and holds the names of your secrets, never their values. Delete a kept
              suite in that list. Without it, the app forgets a suite when you close the tab.
            </p>
            <p className="text-muted-foreground">
              Java has no JSON reader of its own. The HttpClient project adds Jackson for that, as a
              test dependency, only when a case, a check or a flow needs it. The requests are still
              sent with the JDK's own client.
            </p>
          </Section>

          <Section id="shortcuts">
            <p>
              The keys below match your keyboard. Use Ctrl on Windows and Linux, and ⌘ (Command) on
              a Mac.
            </p>
            <dl className="divide-y divide-border rounded-lg border border-border">
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
                <dt>
                  <Kbd>{MOD.label}</Kbd> + <Kbd>Enter</Kbd>
                </dt>
                <dd className="text-muted-foreground">Parse, in the Playground</dd>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
                <dt>
                  <Kbd>{MOD.label}</Kbd> + <Kbd>G</Kbd>
                </dt>
                <dd className="text-muted-foreground">Open Generate, in the editor</dd>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
                <dt>
                  <Kbd>{MOD.label}</Kbd> + <Kbd>Z</Kbd> / <Kbd>{MOD.label}</Kbd> + <Kbd>Y</Kbd>
                </dt>
                <dd className="text-muted-foreground">
                  Undo and redo, in the editor outside a text field
                </dd>
              </div>
            </dl>
          </Section>

          <Section id="privacy">
            <div className="flex gap-3 rounded-lg border border-primary/30 bg-primary/5 p-4">
              <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
              <p>
                Parsing and code generation run in your browser. The app has no server of its own,
                so your commands, tokens and generated code never leave the page. A suite stays in
                the browser after you close the tab only when you choose to keep it, without its
                secrets.
              </p>
            </div>
          </Section>

          <Section id="help">
            <p>
              Found a problem or have an idea? Use{" "}
              <Link to="/feedback" className="text-primary underline underline-offset-4">
                Feedback
              </Link>
              . It shows you what will be sent, with secrets removed, and opens it as a GitHub issue
              for you to submit. The source code is on{" "}
              <a
                href={GITHUB_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary underline underline-offset-4"
              >
                GitHub
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
              .
            </p>
          </Section>
        </div>
      </div>
    </div>
  );
}
