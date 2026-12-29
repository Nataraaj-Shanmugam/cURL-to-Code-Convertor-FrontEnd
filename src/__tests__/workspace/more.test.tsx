/** The rarer sides of the workspace: rules of a spec, very large tables, files of every kind, broken flows. */
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { emptySuite } from "@/lib/design/defaults";
import { writeSuiteFile } from "@/lib/design/suiteFile";
import { itemFromEntry } from "@/lib/hooks/useWorkspace";
import { parseCurl } from "@/lib/curl/parser";
import type { CaseTable, SpecRules, TestDesign } from "@/types/design";
import {
  choose,
  closed,
  field,
  fill,
  openPanel,
  openTab,
  openWorkspace,
  press,
  tick,
  type World,
} from "./harness";

vi.setConfig({ testTimeout: 60_000 });

const table = (patch: Partial<CaseTable>): CaseTable => ({
  fields: [],
  combine: "each",
  rules: [],
  pinned: [],
  deleted: [],
  ...patch,
});
const text = (v: string) => ({ value: { json: JSON.stringify(v) } });
const CREATE = `curl -X POST https://a.io/orders -H 'Content-Type: application/json' -d '{"sku":"A1","qty":2}'`;
const cases = async (curl: string, design: TestDesign = {}): Promise<World> => {
  const world = await openWorkspace([{ id: "a", curl, design }]);
  await openTab(world, /Data cases/);
  await screen.findByRole("heading", { name: "Data cases" }, { timeout: 15_000 });
  return world;
};

describe("cases with a spec", () => {
  const SPEC: SpecRules = {
    operation: "POST /orders",
    statuses: ["201", "422"],
    fields: [],
    variants: [
      {
        name: "Goods",
        fields: [
          {
            place: "/sku",
            type: "string",
            required: true,
            minLength: 2,
            maxLength: 4,
            pattern: "^[A-Z]",
          },
          { place: "/qty", type: "integer", min: "1", max: "9", exclusiveMax: true },
          { place: "/note", type: "string", enum: ['"a"', '"b"'] },
        ],
      },
      {
        name: "",
        fields: [{ place: "/hours", type: "number", min: "0", exclusiveMin: true, max: "8" }],
      },
    ],
  };

  it("fills the table, shows each rule, and lets a field be sent that the request leaves out", async () => {
    const world = await cases(CREATE, { spec: SPEC });
    press(/^Suggest cases from the spec/);
    expect(world.design("a").cases?.fields.map((f) => f.place)).toEqual(["/sku", "/qty"]);
    expect(screen.getByText("required by the spec")).toBeInTheDocument();
    expect(
      screen.getByText("at least 2 characters, at most 4 characters, pattern ^[A-Z]")
    ).toBeInTheDocument();
    expect(screen.getByText("from 1, below 9")).toBeInTheDocument();
    expect(screen.getByText(/The spec documents 422 for this request/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Suggest cases from the spec/ })).toBeNull();
    tick("Vary note");
    expect(screen.getByText("one of 2")).toBeInTheDocument();
    choose(screen.getByRole("combobox", { name: /This request is/ }), "1");
    expect(world.design("a").spec?.variant).toBe(1);
    tick("Vary hours");
    expect(screen.getByText("above 0, up to 8")).toBeInTheDocument();
  });
});

describe("bodies whose fields can't be told apart, and very large tables", () => {
  it("says so for a file and for plain text", async () => {
    await cases("curl https://a.io -H 'Content-Type: application/json' -d @body.json");
    expect(screen.getByText(/The body is read from a file/)).toBeInTheDocument();
  });
  it("says so for plain text", async () => {
    await cases("curl https://a.io -H 'Content-Type: text/plain' -d hello");
    expect(screen.getByText(/The body is plain text/)).toBeInTheDocument();
  });

  it("draws sixty rows at a time, warns about many, and filters the rejected ones by field", async () => {
    const world = await cases(CREATE, {
      cases: table({
        fields: [
          {
            place: "/sku",
            good: Array.from({ length: 80 }, (_, i) => text(`S${i}`)),
            bad: Array.from({ length: 70 }, (_, i) => text(`x${i}`)),
          },
          { place: "/qty", good: [], bad: [text("many")] },
        ],
      }),
    });
    expect(screen.getByText(/That is a lot of requests for one run/)).toBeInTheDocument();
    const grid = await screen.findByRole("grid");
    expect(within(grid).getAllByRole("row")).toHaveLength(61);
    fireEvent.click(screen.getAllByRole("button", { name: /^Show \d+ more/ })[0]!);
    expect(within(grid).getAllByRole("row")).toHaveLength(82);
    fireEvent.click(screen.getByRole("button", { name: /^Show \d+ more/ }));
    const list = screen.getByRole("list", { name: "Rows that should be rejected" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(71);
    choose(screen.getByRole("combobox", { name: "Field" }), "/qty");
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
    expect(world.state().items).toHaveLength(1);
  });

  it("a rule that rules everything out says which, and values that never appear are named", async () => {
    await cases(CREATE, {
      cases: table({
        fields: [
          { place: "/sku", good: [text("B2")], bad: [] },
          { place: "/qty", good: [{ value: { json: "3" } }], bad: [] },
        ],
        rules: [
          {
            id: "r",
            kind: "never",
            when: { place: "/sku", test: { op: "is", ...text("B2") } },
            then: { place: "/qty", test: { op: "oneOf", values: [{ json: "2" }, { json: "3" }] } },
          },
        ],
      }),
    });
    expect(await screen.findByText(/B2 of sku never appears: rule 1/)).toBeInTheDocument();
  });

  it("more than six fields open their values on demand", async () => {
    await cases(
      `curl https://a.io -H 'Content-Type: application/json' -d '{"a":1,"b":1,"c":1,"d":1,"e":1,"f":1,"g":1,"h":[1],"i":{}}'`
    );
    press("Vary all");
    fireEvent.click(await screen.findByRole("button", { name: /^Show the values of/ }));
    expect(screen.getByRole("region", { name: "Values of g" })).toBeInTheDocument();
  });

  it("XML and secret fields: the value of a secret is never on screen", async () => {
    await cases(
      `curl https://a.io -H 'Content-Type: application/xml' -d '<o><n:a xmlns:n="u">x</n:a><password>hunter22</password></o>'`
    );
    tick(/^Vary .*password/);
    expect(document.body.textContent).not.toContain("hunter22");
    expect(screen.getAllByText("•••").length).toBeGreaterThan(0);
  });
});

describe("files read by the import dialog", () => {
  const read = async (content: string) => {
    fireEvent.click(
      within(screen.getByRole("toolbar", { name: "Suite" })).getByRole("button", { name: "Open" })
    );
    const dialog = await screen.findByRole("dialog", {}, { timeout: 15_000 });
    fireEvent.change(
      await within(dialog).findByLabelText("File content", {}, { timeout: 15_000 }),
      { target: { value: content } }
    );
    return dialog;
  };

  it("a browser's recording: API calls once each, with what was left out and why", async () => {
    const world = await openWorkspace([{ id: "a", curl: CREATE }]);
    const call = (url: string, type = "application/json") => ({
      request: { method: "GET", url, headers: [] },
      response: { status: 200, headers: [], content: { mimeType: type, text: '{"id":1}' } },
    });
    const dialog = await read(
      JSON.stringify({
        log: {
          entries: [
            call("https://a.io/users/1"),
            call("https://a.io/users/2"),
            call("https://a.io/app.css", "text/css"),
            call("wss://a.io/s"),
          ],
        },
      })
    );
    expect(await within(dialog).findByText(/Skipped: 1 websocket/)).toBeInTheDocument();
    expect(within(dialog).getByText(/sign-in|signed in|credentials|cookies/i)).toBeInTheDocument();
    tick(/^Show 1 repeat/, dialog);
    tick(/^API calls only/, dialog);
    expect(within(dialog).getByRole("button", { name: /^Import Selected/ })).toBeInTheDocument();
    tick(/^API calls only/, dialog);
    fireEvent.click(within(dialog).getByRole("button", { name: /^Import Selected/ }));
    await waitFor(() => expect(world.state().items.length).toBeGreaterThan(1));
    expect(world.state().items.some((i) => i.parsed.test_design?.checks?.length)).toBe(true);
  });

  it("a saved suite replaces what is open, with Undo; a damaged one says where", async () => {
    const world = await openWorkspace([{ id: "a", curl: CREATE }]);
    const items = [
      itemFromEntry(
        { id: "x", originalCurl: "curl https://b.io/1", parsed: parseCurl("curl https://b.io/1") },
        0
      ),
      itemFromEntry(
        { id: "y", originalCurl: "curl https://b.io/2", parsed: parseCurl("curl https://b.io/2") },
        1
      ),
    ];
    const file = writeSuiteFile(
      items,
      {
        ...emptySuite("Saved"),
        flows: [
          {
            id: "f",
            name: "f",
            links: [],
            steps: [
              { id: "1", item: "x", kind: "step" },
              { id: "2", item: "y", kind: "step" },
            ],
          },
        ],
      },
      { target: "python-pytest" }
    );
    let dialog = await read(file.slice(0, -40));
    expect(await within(dialog).findByRole("alert")).toBeInTheDocument();
    press("Cancel", dialog);
    await closed();
    dialog = await read(file);
    expect(await within(dialog).findByText(/2 requests/)).toHaveTextContent(/1 flow/);
    press("Open suite", dialog);
    await waitFor(() => expect(world.state().suite.name).toBe("Saved"));
    expect(world.settings()).toMatchObject({ target: "python-pytest" });
    press("Undo in the suite");
    expect(world.state().items.map((i) => i.id)).toEqual(["a"]);
  });
});

describe("a file opened over a suite in use", () => {
  it("its Generate settings win over the ones used before, and a newer version's file stays newer", async () => {
    const second = CREATE.replace("/accounts", "/other");
    const world = await openWorkspace([
      { id: "a", curl: CREATE },
      { id: "b", curl: second },
    ]);
    let generate = await openPanel("Generate");
    choose(
      await within(generate).findByRole("combobox", { name: /Language|Generate/ }),
      "playwright-ts"
    );
    expect(world.settings()).toMatchObject({ target: "playwright-ts" });
    fireEvent.keyDown(generate, { key: "Escape" });
    await closed();
    const items = ["1", "2"].map((n, i) => {
      const curl = `curl https://b.io/${n}`;
      return itemFromEntry({ id: n, originalCurl: curl, parsed: parseCurl(curl) }, i);
    });
    const file = writeSuiteFile(items, emptySuite("Saved"), { target: "python-pytest" });
    const dialog = await openPanel("Open");
    fireEvent.change(
      await within(dialog).findByLabelText("File content", {}, { timeout: 15_000 }),
      { target: { value: file.replace('"curlcraft": 1', '"curlcraft": 9') } }
    );
    await within(dialog).findByText(/2 requests/);
    press("Open suite", dialog);
    await waitFor(() => expect(world.state().suite.newer).toBe(true));
    generate = await openPanel("Generate");
    expect(
      await within(generate).findByRole("combobox", { name: /Language|Generate/ })
    ).toHaveValue("python-pytest");
    fireEvent.keyDown(generate, { key: "Escape" });
    await closed();
    expect(
      await within(await openPanel("Save")).findByText(/newer version of the app/)
    ).toBeInTheDocument();
  });
});

describe("comparing when it isn't clear which request is which", () => {
  it("asks, and keeps a field's cases where they are when the rename is refused", async () => {
    const world = await openWorkspace([
      {
        id: "a",
        curl: CREATE,
        design: { cases: table({ fields: [{ place: "/sku", good: [text("B")], bad: [] }] }) },
      },
    ]);
    const dialog = await openPanel("Compare");
    const next = (body: string) => CREATE.replace('{"sku":"A1","qty":2}', body);
    fireEvent.change(field("New version", dialog), {
      target: { value: `${next('{"sku":"1","qty":1,"a":1}')}\n${next('{"code":"A1","qty":2}')}` },
    });
    press("Compare", dialog);
    choose(await within(dialog).findByRole("combobox"), "1");
    press("Use this one", dialog);
    const rename = await within(dialog).findByRole("checkbox", { name: /sku was renamed to code/ });
    fireEvent.click(rename);
    press(/^Take over/, dialog);
    await closed();
    expect(world.design("a").parked?.fields).toHaveLength(1);
  });

  it("none of them sets it aside; sample values alone start unticked", async () => {
    const world = await openWorkspace([
      { id: "a", curl: CREATE },
      { id: "b", curl: CREATE.replace("orders", "refunds") },
    ]);
    const dialog = await openPanel("Compare");
    const more = CREATE.replace("A1", "Z9");
    fireEvent.change(field("New version", dialog), {
      target: {
        value: `${more}\n${CREATE.replace('"qty":2', '"qty":7')}\n${CREATE.replace("orders", "refunds").replace("A1", "Z")}`,
      },
    });
    press("Compare", dialog);
    choose(await within(dialog).findByRole("combobox"), "-1");
    press("Use this one", dialog);
    const values = within(dialog).getByRole("checkbox", { name: /^Only sample values/ });
    expect(values).not.toBeChecked();
    fireEvent.click(values);
    press(/^Take over/, dialog);
    await closed();
    expect(world.design("a").off).toBe(true);
    expect(JSON.stringify(world.state().items.find((i) => i.id === "b")!.parsed.data)).toContain(
      "Z"
    );
  });
});

describe("a flow that no longer holds", () => {
  it("names the step that is gone, and what to put right", async () => {
    const world = await openWorkspace(
      [
        { id: "a", curl: CREATE },
        { id: "b", curl: "curl https://a.io/x -b 's=1'" },
      ],
      {
        ...emptySuite("s"),
        flows: [
          {
            id: "f",
            name: "one",
            steps: [
              { id: "1", item: "a", kind: "step" },
              { id: "2", item: "b", kind: "step" },
              { id: "3", item: "gone", kind: "step" },
            ],
            links: [
              {
                id: "l",
                name: "v",
                from: "9",
                source: { kind: "header", name: "X" },
                uses: [{ step: "2", place: "cookie s", after: "!" }],
              },
            ],
          },
          { id: "g", name: "two", steps: [{ id: "1", item: "a", kind: "step" }], links: [] },
        ],
      }
    );
    const dialog = await openPanel("Flows");
    expect(within(dialog).getByText("This request is gone")).toBeInTheDocument();
    expect(within(dialog).getAllByText(/no longer here/).length).toBeGreaterThan(0);
    const card = within(dialog).getByRole("article");
    choose(field("Step that gives it", card), "1");
    fill(field("Name of the value", card), " ");
    fill(field("Name of the header", card), "");
    fill(within(dialog).getByRole("textbox", { name: "Name" }), "");
    expect(world.state().suite.flows[0]!.name).toBe("one");
    press("two", dialog);
    expect(within(dialog).getAllByText(/Nothing found to pass on yet/)).toHaveLength(1);
    press("one", dialog);
    press("Paste the response of step 1", dialog);
    fireEvent.change(field("Response of this step", dialog), {
      target: { value: 'HTTP/1.1 201 Created\nSet-Cookie: s=1234567890; Path=/\n\n{"id":5}' },
    });
    press("Look for values", dialog);
    press("Remove step 3", dialog);
    expect(world.state().suite.flows[0]!.steps).toHaveLength(2);
  });
});
