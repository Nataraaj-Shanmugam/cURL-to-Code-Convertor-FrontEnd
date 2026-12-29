import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { TestDesign } from "@/types/design";
import { choose, field, fill, openTab, openWorkspace, press, tick, type World } from "./harness";

vi.setConfig({ testTimeout: 60_000 });

const CREATE = `curl -X POST https://api.bank.io/accounts -H 'Content-Type: application/json' -d '{"country":"IN","amount":10.50}'`;
const ANSWER = `HTTP/2 202
content-type: application/json
x-trace: 8f1

{"id": 1001, "country": "IN", "status": "OPEN", "email": "asha@example.com", "token": "tok-secret-99", "items": [{"id": 1}], "closed": null, "at": "2026-12-29T10:00:00Z"}`;

const openChecks = async (design: TestDesign = {}, curl = CREATE): Promise<World> => {
  const world = await openWorkspace([{ id: "a", curl, design }]);
  await openTab(world, /^Checks/);
  await screen.findByText(/Response checks/, {}, { timeout: 15_000 });
  return world;
};
const checks = (world: World) => (world.design("a").checks ?? []).map(({ id: _id, ...c }) => c);
const paste = (text: string) => {
  fireEvent.change(field("Response"), { target: { value: text } });
  press("Read it");
};

describe("Checks", () => {
  it("a pasted answer gives checks: what was sent comes back, types, and never the secret", async () => {
    const world = await openChecks();
    expect(screen.getByText(/passes even when the answer is empty/)).toBeInTheDocument();
    paste(ANSWER);
    expect(world.design("a").status).toEqual([202]);
    expect(checks(world)).toContainEqual({ kind: "sent", path: "/country", place: "/country" });
    expect(JSON.stringify(world.state().items)).not.toContain("tok-secret-99");
    expect(document.body.textContent).not.toContain("tok-secret-99");

    const before = checks(world).length;
    const first = screen.getAllByRole("checkbox", { checked: true })[0]!;
    fireEvent.click(first);
    expect(checks(world)).toHaveLength(before - 1);
    fireEvent.click(first);
    expect(checks(world)).toHaveLength(before);
  });

  it("a second answer changes the checks that would fail on it, and says how many", async () => {
    const world = await openChecks();
    paste(ANSWER);
    const before = checks(world).length;
    press("Paste another response");
    paste(ANSWER.replace('"email": "asha@example.com", ', ""));
    expect(screen.getByText(/changed so that both answers pass/)).toBeInTheDocument();
    expect(JSON.stringify(checks(world))).not.toContain('{"kind":"there","path":"/email"}');
    press("Paste another response");
    paste(ANSWER.replace('"email": "asha@example.com", ', ""));
    expect(screen.getByText("Every check holds for this answer too.")).toBeInTheDocument();
    expect(checks(world).length).toBeLessThanOrEqual(before);
    press("Start over");
    expect(world.design("a")).not.toHaveProperty("checks");
    expect(world.design("a")).not.toHaveProperty("answer");
  });

  it("says where a broken answer breaks, and reads one from a file", async () => {
    const world = await openChecks();
    paste('{"a": 1,, }');
    expect(screen.getByRole("alert")).toBeInTheDocument();
    fireEvent.change(field("Choose a file with the response"), {
      target: { files: [new File(['{"id": 5}'], "a.json")] },
    });
    await waitFor(() => expect(checks(world).length).toBeGreaterThan(0));
  });

  it("a paste into the empty box is read at once", async () => {
    const world = await openChecks();
    fireEvent.paste(field("Response"), { clipboardData: { getData: () => '{"id": 5}' } });
    expect(checks(world).length).toBeGreaterThan(0);
  });

  it("checks written by hand, each kind with what it needs", async () => {
    const world = await openChecks();
    press("Add a check");
    const kind = field("What to check");
    const add = () => press("Add");
    add();
    expect(screen.getByRole("alert")).toHaveTextContent("Say which field.");
    choose(field("Field of the answer"), "data.items[0].id");
    choose(field("Value"), "12");
    add();
    choose(kind, "there");
    add();
    choose(kind, "absent");
    choose(field("Field of the answer"), "error");
    add();
    choose(kind, "type");
    choose(field("Type"), "list");
    add();
    choose(kind, "oneOf");
    choose(field("Values, with commas between them"), "A");
    add();
    expect(screen.getByRole("alert")).toHaveTextContent(/two or more/);
    choose(field("Values, with commas between them"), "A, 2");
    add();
    choose(kind, "above");
    choose(field("Value"), "x");
    add();
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a number.");
    choose(field("Value"), "3");
    add();
    choose(kind, "below");
    choose(field("Value"), "9.5");
    add();
    choose(kind, "format");
    choose(field("Format"), "date");
    add();
    choose(kind, "length");
    choose(field("Value"), "x");
    add();
    expect(screen.getByRole("alert")).toBeInTheDocument();
    choose(field("Value"), "2");
    add();
    choose(kind, "every");
    choose(field("Field inside each item"), "id");
    choose(field("Type"), "number");
    add();
    choose(kind, "sent");
    add();
    expect(screen.getByRole("alert")).toBeInTheDocument();
    choose(field("Value of the request"), "/country");
    add();
    choose(kind, "contains");
    add();
    expect(screen.getByRole("alert")).toBeInTheDocument();
    choose(field("Value"), "done");
    add();
    choose(kind, "header");
    add();
    expect(screen.getByRole("alert")).toBeInTheDocument();
    choose(field("Header name"), "X-A");
    choose(field("Value"), "1");
    add();
    choose(kind, "time");
    add();
    expect(screen.getByRole("alert")).toBeInTheDocument();
    choose(field("Value"), "2000");
    add();
    choose(kind, "noErrors");
    add();
    choose(kind, "xmlThere");
    choose(field("XML path"), "order/id");
    add();
    expect(screen.getByRole("alert")).toHaveTextContent(/starts with \//);
    choose(field("XML path"), "/order/id");
    add();
    choose(kind, "xmlEquals");
    choose(field("Value"), "7");
    add();
    choose(kind, "empty");
    add();
    expect(checks(world)).toEqual([
      { kind: "equals", path: "/data/items/0/id", value: "12" },
      { kind: "there", path: "/data/items/0/id" },
      { kind: "absent", path: "/error" },
      { kind: "type", path: "/error", type: "list" },
      { kind: "oneOf", path: "/error", values: ['"A"', "2"] },
      { kind: "above", path: "/error", value: "3" },
      { kind: "below", path: "/error", value: "9.5" },
      { kind: "format", path: "/error", format: "date" },
      { kind: "length", path: "/error", value: 2 },
      { kind: "every", path: "/error", item: "/id", type: "number" },
      { kind: "sent", path: "/error", place: "/country" },
      { kind: "contains", text: "done" },
      { kind: "header", name: "X-A", value: "1" },
      { kind: "time", ms: 2000 },
      { kind: "noErrors" },
      { kind: "xmlThere", path: "/order/id" },
      { kind: "xmlEquals", path: "/order/id", value: "7" },
      { kind: "empty" },
    ]);
    // Written twice is there once.
    add();
    expect(checks(world)).toHaveLength(18);
  });

  it("an XML answer gives checks on its elements", async () => {
    const world = await openChecks();
    paste('<order id="7"><status>OPEN</status><items><item>1</item></items></order>');
    expect(checks(world).some((c) => c.kind.startsWith("xml"))).toBe(true);
  });

  it("offers the shape in the spec when there is one", async () => {
    const world = await openChecks({
      spec: {
        operation: "POST /accounts",
        fields: [],
        statuses: ["201"],
        responses: { "201": { type: "object" } },
      } as unknown as TestDesign["spec"],
    });
    press("Add a check");
    choose(field("What to check"), "schema");
    press("Add");
    expect(checks(world)).toEqual([{ kind: "schema", status: "201" }]);
  });

  it("notes from an import stay until they are removed", async () => {
    const world = await openChecks({
      notes: [
        { title: "one", text: "a()" },
        { title: "two", text: "b()" },
      ],
    });
    expect(screen.getByText(/2 notes from the import/)).toBeInTheDocument();
    press("Remove the note one");
    expect(world.design("a").notes).toHaveLength(1);
    press("Remove the note two");
    expect(world.design("a").notes).toBeUndefined();
  });
});

describe("Where a value comes from", () => {
  const TWO = [
    {
      id: "a",
      curl: "curl 'https://a.io/x?region=in-south' -H 'Authorization: Bearer tok-1234567' -H 'X-Request-Id: 6f1c2a34-0b5e-4d1f-9f5e-2f1f0a7c9d11'",
    },
    {
      id: "b",
      curl: "curl 'https://a.io/y?region=in-south' -H 'Authorization: Bearer tok-1234567'",
    },
  ];
  const open = async (world: World, place: string) => {
    press(new RegExp(`^${place}`));
    const dialog = await screen.findByRole("dialog", {}, { timeout: 15_000 });
    expect(world).toBeTruthy();
    return dialog;
  };
  const source = (world: World, id: string, place: string) => world.design(id).sources?.[place];

  it("a value used in two requests becomes one setting in both", async () => {
    const world = await openWorkspace(TWO);
    const dialog = await open(world, "Source of region");
    await world.user.click(within(dialog).getByRole("radio", { name: /^Setting/ }));
    fill(field("Setting name", dialog), "bad name");
    press("Use in 2 places", dialog);
    expect(within(dialog).getByRole("alert")).toBeInTheDocument();
    fill(field("Setting name", dialog), "REGION");
    tick(/No default/, dialog);
    press("Use in 2 places", dialog);
    for (const id of ["a", "b"])
      expect(source(world, id, "query region")).toEqual({
        kind: "setting",
        name: "REGION",
        required: true,
      });
    world.state().undo();
    await waitFor(() => expect(source(world, "b", "query region")).toBeUndefined());
    expect(source(world, "a", "query region")).toBeUndefined();
  });

  it("only here, when the other place is unticked", async () => {
    const world = await openWorkspace(TWO);
    const dialog = await open(world, "Source of region");
    await world.user.click(within(dialog).getByRole("radio", { name: /^Secret/ }));
    fireEvent.click(within(dialog).getByRole("checkbox"));
    fill(field("Environment variable", dialog), "REGION_CODE");
    press("Use", dialog);
    expect(source(world, "a", "query region")).toEqual({ kind: "secret", name: "REGION_CODE" });
    expect(source(world, "b", "query region")).toBeUndefined();
  });

  it("new on each run, with the kind that fits suggested", async () => {
    const world = await openWorkspace(TWO);
    const dialog = await open(world, "Source of X-Request-Id");
    expect(within(dialog).getByText("Suggested")).toBeInTheDocument();
    await world.user.click(within(dialog).getByRole("radio", { name: /^New each run/ }));
    const make = field("What to make", dialog);
    expect(make).toHaveValue("uuid");
    choose(make, "text");
    choose(field("Starts with", dialog), "qa-");
    choose(field(/Longest allowed/, dialog), "20");
    press("Use", dialog);
    expect(source(world, "a", "header X-Request-Id")).toEqual({
      kind: "unique",
      make: "text",
      prefix: "qa-",
      length: 20,
    });
  });

  it("a date some days away, digits, own code, and plain text again", async () => {
    const world = await openWorkspace(TWO);
    let dialog = await open(world, "Source of X-Request-Id");
    await world.user.click(within(dialog).getByRole("radio", { name: /^New each run/ }));
    choose(field("What to make", dialog), "days");
    choose(field("Days from today", dialog), "-3");
    press("Use", dialog);
    expect(source(world, "a", "header X-Request-Id")).toMatchObject({ make: "days", days: -3 });

    dialog = await open(world, "Source of X-Request-Id");
    choose(field("What to make", dialog), "digits");
    choose(field("How many digits", dialog), "6");
    press("Use", dialog);
    expect(source(world, "a", "header X-Request-Id")).toMatchObject({ make: "digits", length: 6 });

    dialog = await open(world, "Source of X-Request-Id");
    await world.user.click(within(dialog).getByRole("radio", { name: /^Your own code/ }));
    press("Use", dialog);
    expect(source(world, "a", "header X-Request-Id")).toEqual({ kind: "custom" });

    dialog = await open(world, "Source of X-Request-Id");
    await world.user.click(within(dialog).getByRole("radio", { name: /^Fixed/ }));
    press("Use", dialog);
    expect(source(world, "a", "header X-Request-Id")).toBeUndefined();
  });

  it("a secret written as plain text needs the word, with a warning", async () => {
    const world = await openWorkspace(TWO);
    const dialog = await open(world, "Source of Authorization");
    expect(within(dialog).queryByText(/tok-1234567/)).toBeNull();
    await world.user.click(within(dialog).getByRole("radio", { name: /^Fixed/ }));
    expect(within(dialog).getByText(/Everyone who reads the test will see it/)).toBeInTheDocument();
    press("Use", dialog);
    expect(source(world, "a", "header Authorization")).toEqual({ kind: "fixed" });
  });

  it("goes on to the field's data cases", async () => {
    const world = await openWorkspace(TWO);
    const dialog = await open(world, "Source of region");
    press("Vary it in Data cases", dialog);
    expect(await screen.findByRole("heading", { name: "Data cases" })).toBeInTheDocument();
    expect(world.design("a").cases?.fields[0]?.place).toBe("query region");
  });
});
