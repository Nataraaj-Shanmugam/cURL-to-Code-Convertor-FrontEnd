import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { BookOpen } from "lucide-react";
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
  { id: "shortcuts", title: "Keyboard shortcuts" },
  { id: "privacy", title: "Privacy" },
  { id: "help", title: "Feedback and source code" },
] as const;

type SectionId = (typeof SECTIONS)[number]["id"];

function Section({ id, children }: { id: SectionId; children: ReactNode }) {
  const title = SECTIONS.find((s) => s.id === id)!.title;
  return (
    <section aria-labelledby={`${id}-heading`} className="space-y-3 scroll-mt-20" id={id}>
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

const Kbd = ({ children }: { children: ReactNode }) => (
  <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-xs">
    {children}
  </kbd>
);

export default function Docs() {
  return (
    <div className="max-w-3xl mx-auto py-6 space-y-10 text-sm leading-relaxed">
      <header className="flex items-start gap-3">
        <div className="w-10 h-10 shrink-0 rounded-lg bg-primary/10 flex items-center justify-center">
          <BookOpen className="w-5 h-5 text-primary" aria-hidden="true" />
        </div>
        <div className="space-y-1">
          <h1 className="text-2xl font-bold font-mono">Documentation</h1>
          <p className="text-muted-foreground">
            Curl Craft Assured turns cURL commands into API tests you can run. Paste a command,
            check it in a visual editor, and copy or download the test code with its build files.
          </p>
        </div>
      </header>

      <nav aria-label="On this page" className="rounded-lg border border-border bg-card p-4">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2">
          On this page
        </h2>
        <ol className="grid gap-1 sm:grid-cols-2 list-decimal list-inside">
          {SECTIONS.map((s) => (
            <li key={s.id}>
              <a href={`#${s.id}`} className="text-primary underline-offset-4 hover:underline">
                {s.title}
              </a>
            </li>
          ))}
        </ol>
      </nav>

      <Section id="quick-start">
        <ol className="list-decimal pl-5 space-y-1">
          <li>
            Open the{" "}
            <Link to="/playground" className="text-primary underline underline-offset-4">
              Playground
            </Link>{" "}
            and paste a cURL command, for example one copied from your browser's developer tools.
          </li>
          <li>
            Choose <strong>Parse cURL</strong>. The request opens in the editor, split into the URL,
            headers, query parameters, body and settings.
          </li>
          <li>
            Change anything you need. On a wide screen the test code updates beside the editor.
          </li>
          <li>
            Choose <strong>Generate</strong>, pick a language and framework, and copy or download
            the files.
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
            Several commands at once: add more boxes with <strong>Add another cURL</strong> and
            choose <strong>Parse All</strong>.
          </li>
          <li>
            A Postman collection (JSON), or an OpenAPI 3 or Swagger 2 file (JSON or YAML), through{" "}
            <strong>Import</strong>. Pick the requests you want and they open as cURL commands.
          </li>
        </ul>
        <p className="text-muted-foreground">
          The <strong>Examples</strong> menu fills in ready-made commands if you want to try it
          first.
        </p>
      </Section>

      <Section id="editor">
        <ul className="list-disc pl-5 space-y-1">
          <li>
            Fields use plain names such as Base URL, Follow redirects and Skip certificate check. A
            proxy shows as host, port, type and sign-in.
          </li>
          <li>
            Add, edit or delete headers, query parameters, cookies, form fields and JSON body
            fields. Undo and redo cover every change.
          </li>
          <li>
            <strong>Live code</strong> in the toolbar shows or hides the test code beside the editor
            on screens 1024 pixels and wider. <strong>More options</strong> opens the full Generate
            dialog.
          </li>
          <li>Your edits are kept for this browser tab only, with secrets removed.</li>
        </ul>
      </Section>

      <Section id="targets">
        <p>
          The Generate dialog opens on a full test class and remembers what you chose last. Every
          target can expect a status code and log the request and response.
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
          given/when/then style and POJO classes for a JSON body.
        </p>
      </Section>

      <Section id="secrets">
        <ul className="list-disc pl-5 space-y-1">
          <li>
            Values that look like passwords, tokens, keys or session cookies are hidden on screen.
            Each one says why it is hidden, and you can reveal it with one click.
          </li>
          <li>
            <strong>Read secrets from environment variables</strong> is on by default, in the live
            code and in both Generate dialogs, so tokens stay out of the code; a{" "}
            <code>.env.example</code> file lists the names to set. Turn it off to write the values
            into the code.
          </li>
          <li>
            <strong>Copy redacted</strong> copies the code with secrets masked; use{" "}
            <strong>Copy with secrets</strong> only when you mean to. Downloads keep the real values
            unless you tick <strong>Redact secrets in downloaded files</strong>.
          </li>
        </ul>
      </Section>

      <Section id="batches">
        <p>
          Parsing several commands, or importing several requests, opens the batch editor. Select a
          request on the left to edit it, and choose <strong>Generate All</strong> for one test
          class with a method per request. Method names are made unique, each request expects a
          sensible status (201 for POST, 200 otherwise), and <strong>Stop</strong> cancels a long
          run.
        </p>
      </Section>

      <Section id="shortcuts">
        <p>Use Ctrl on Windows and Linux, and ⌘ (Command) on a Mac.</p>
        <ul className="list-disc pl-5 space-y-1">
          <li>
            <Kbd>Ctrl</Kbd> + <Kbd>Enter</Kbd> in the Playground: parse.
          </li>
          <li>
            <Kbd>Ctrl</Kbd> + <Kbd>G</Kbd> in the editor: open Generate.
          </li>
          <li>
            <Kbd>Ctrl</Kbd> + <Kbd>Z</Kbd> and <Kbd>Ctrl</Kbd> + <Kbd>Y</Kbd> in the editor (outside
            a text field): undo and redo.
          </li>
        </ul>
      </Section>

      <Section id="privacy">
        <p>
          Parsing and code generation run in your browser. The app has no server of its own, so your
          commands, tokens and generated code never leave the page.
        </p>
      </Section>

      <Section id="help">
        <p>
          Found a problem or have an idea? Use{" "}
          <Link to="/feedback" className="text-primary underline underline-offset-4">
            Feedback
          </Link>
          . It shows you what will be sent, with secrets removed, and opens it as a GitHub issue for
          you to submit. The source code is on{" "}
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
  );
}
