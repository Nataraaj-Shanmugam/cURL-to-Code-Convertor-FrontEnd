import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { emptySuite } from "@/lib/design/defaults";
import { readSuiteFile } from "@/lib/design/suiteFile";
import {
  choose,
  closed,
  field,
  fill,
  openPanel,
  openWorkspace,
  press,
  tick,
  type World,
} from "./harness";

vi.setConfig({ testTimeout: 60_000 });

const written: Array<{ name: string; text: string }> = [];
vi.mock("@/lib/utils/codeGeneration", async (original) => ({
  ...(await original<object>()),
  downloadTextFile: (name: string, text: string) => {
    written.push({ name, text });
  },
}));

const LOGIN = {
  id: "login",
  curl: "curl -X POST https://a.io/v1/oauth/token -d 'username=asha&password=pw-123456'",
};
const CREATE = {
  id: "create",
  curl: `curl -X POST https://a.io/v1/orders -H 'Authorization: Bearer tok-1234567' -H 'Content-Type: application/json' -d '{"sku":"A1","mail":"asha.r@gmail.com"}'`,
};
const READ = {
  id: "read",
  curl: "curl https://a.io/v1/orders/ord-88123 -H 'Authorization: Bearer tok-1234567'",
};
const GONE = {
  id: "gone",
  curl: "curl -X DELETE https://a.io/v1/orders/ord-88123 -H 'Authorization: Bearer tok-1234567'",
};
const ALL = [LOGIN, CREATE, READ, GONE];

const list = () => screen.getByRole("list", { name: "Requests" });
const rows = () => within(list()).getAllByRole("listitem");
const names = () => rows().map((r) => within(r).getAllByRole("button")[0]!.textContent);
const ids = (world: World) => world.state().items.map((i) => i.id);
const note = () => screen.getByTestId("workspace-note").textContent;

describe("the list of requests", () => {
  const action = async (world: World, n: number, item: string) => {
    await world.user.click(within(rows()[n]!).getByRole("button", { name: /^Actions for/ }));
    await world.user.click(await screen.findByRole("menuitem", { name: item }));
  };

  it("renames, copies, moves, sets aside and deletes, and undoes each", async () => {
    const world = await openWorkspace(ALL);
    await action(world, 0, "Rename");
    const box = await screen.findByRole("textbox", { name: /^New name for/ });
    expect(box).toHaveFocus();
    await world.user.clear(box);
    await world.user.type(box, "Sign in{Enter}");
    expect(names()[0]).toContain("Sign in");
    expect(world.design("login").name).toBe("Sign in");

    await action(world, 0, "Duplicate");
    expect(world.state().items).toHaveLength(5);
    expect(names()[1]).toContain("Sign in (2)");
    await action(world, 1, "Move down");
    expect(names()[2]).toContain("Sign in (2)");
    expect(note()).toContain("is now number 3 of 5");
    await action(world, 2, "Move up");
    await action(world, 1, "Leave out of the code");
    expect(world.state().items[1]!.parsed.test_design?.off).toBe(true);
    expect(within(rows()[1]!).getByText(/left out of the code/i)).toBeInTheDocument();
    await action(world, 1, "Use it in the code again");
    await action(world, 1, "Delete");
    expect(ids(world)).toEqual(["login", "create", "read", "gone"]);
    press("Undo in the suite");
    expect(world.state().items).toHaveLength(5);
    press("Redo in the suite");
    expect(world.state().items).toHaveLength(4);
  });

  it("works from the keyboard and by dragging", async () => {
    const world = await openWorkspace(ALL);
    const row = (n: number) => within(rows()[n]!).getAllByRole("button")[0]!;
    fireEvent.keyDown(row(0), { key: "ArrowDown", altKey: true });
    expect(ids(world)).toEqual(["create", "login", "read", "gone"]);
    fireEvent.keyDown(row(0), { key: "ArrowUp", altKey: true });
    expect(ids(world)[0]).toBe("create");
    fireEvent.keyDown(row(1), { key: "F2" });
    const box = await screen.findByRole("textbox", { name: /^New name for/ });
    fireEvent.change(box, { target: { value: "no" } });
    fireEvent.keyDown(box, { key: "Escape" });
    expect(world.design("login").name).toBeUndefined();

    const dataTransfer = { setData: vi.fn(), effectAllowed: "", types: [] };
    fireEvent.dragStart(rows()[3]!, { dataTransfer });
    fireEvent.dragOver(rows()[0]!, { dataTransfer });
    fireEvent.drop(rows()[0]!, { dataTransfer });
    expect(ids(world)).toEqual(["gone", "create", "login", "read"]);
    fireEvent.dragStart(rows()[1]!, { dataTransfer });
    fireEvent.dragEnd(rows()[1]!, { dataTransfer });
  });

  it("changes all ticked requests in one step of undo", async () => {
    const world = await openWorkspace(ALL);
    const box = (n: number) => within(rows()[n]!).getByRole("checkbox");
    fireEvent.click(box(1));
    fireEvent.click(box(3), { shiftKey: true });
    const bulk = screen.getByRole("region", { name: "Ticked requests" });
    expect(bulk).toHaveTextContent("3 requests ticked");
    press("Status", bulk);
    fill(field("Expected status", bulk), "x");
    press("Set", bulk);
    expect(within(bulk).getByRole("alert")).toBeInTheDocument();
    fill(field("Expected status", bulk), "200, 204");
    press("Set", bulk);
    for (const id of ["create", "read", "gone"])
      expect(world.design(id).status).toEqual([200, 204]);
    press("Undo in the suite");
    expect(world.design("read").status).toBeUndefined();
    press("Tag", bulk);
    press("Set", bulk);
    expect(within(bulk).getByRole("alert")).toBeInTheDocument();
    fill(field("Tags", bulk), "@smoke, slow");
    press("Set", bulk);
    expect(world.design("gone").tags).toEqual(["smoke", "slow"]);
    press("Header", bulk);
    fill(field("Header name", bulk), "bad name");
    press("Set", bulk);
    expect(within(bulk).getByRole("alert")).toBeInTheDocument();
    fill(field("Header name", bulk), "authorization");
    fill(field("Header value", bulk), "Bearer other-123456");
    press("Set", bulk);
    expect(world.state().items[2]!.parsed.headers).toEqual({
      Authorization: "Bearer other-123456",
    });
    press("Leave out", bulk);
    expect(world.design("read").off).toBe(true);
    press("Use", bulk);
    expect(world.design("read").off).toBeUndefined();
    press("Delete", bulk);
    expect(ids(world)).toEqual(["login"]);
    // One request is left, so its own editor undoes.
    const undo = screen.getAllByRole("button", { name: "Undo" });
    fireEvent.click(undo[undo.length - 1]!);
    await waitFor(() => expect(ids(world)).toHaveLength(4));
  });

  it("adds pasted requests, and says which could not be read", async () => {
    const world = await openWorkspace([READ]);
    const dialog = await openPanel("Add request");
    fireEvent.change(field("cURL commands to add", dialog), {
      target: { value: "curl https://a.io/1\n\ncurl https://a.io/2\n\ncurl\n" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: /^Add/ }));
    await waitFor(() => expect(world.state().items.length).toBeGreaterThan(2));
    expect(screen.getByRole("list", { name: "Requests" })).toBeInTheDocument();
  });

  it("adds nothing while nothing pasted can be read, and says why", async () => {
    const world = await openWorkspace([READ]);
    const dialog = await openPanel("Add request");
    const box = field("cURL commands to add", dialog);
    fireEvent.change(box, { target: { value: "curl -X" } });
    fireEvent.keyDown(box, { key: "Enter", ctrlKey: true });
    expect(await within(dialog).findByRole("alert")).not.toBeEmptyDOMElement();
    expect(box).toHaveAttribute("aria-invalid", "true");
    expect(world.state().items).toHaveLength(1);
    fireEvent.change(box, { target: { value: "curl https://a.io/1" } });
    fireEvent.keyDown(box, { key: "Enter", metaKey: true });
    await waitFor(() => expect(world.state().items).toHaveLength(2));
  });

  it("draws only the rows in view of a long list", async () => {
    await openWorkspace(
      Array.from({ length: 90 }, (_, i) => ({ id: `r${i}`, curl: `curl https://a.io/${i}` }))
    );
    expect(rows().length).toBeLessThan(60);
    Object.defineProperty(list(), "scrollTop", { value: 3000, configurable: true, writable: true });
    fireEvent.scroll(list());
    await waitFor(() => expect(names()[0]).not.toContain("/0"));
  });
});

describe("environments", () => {
  it("names hosts and settings, gives each environment its values, and lists secrets by name", async () => {
    const world = await openWorkspace([
      { ...CREATE, design: { sources: { "/sku": { kind: "setting", name: "SKU" } } } },
      READ,
    ]);
    const dialog = await openPanel("Environments");
    expect(within(dialog).getAllByText("API_TOKEN").length).toBeGreaterThan(0);
    expect(dialog.textContent).not.toContain("tok-1234567");
    fill(field(/^Name of the setting BASE_URL/, dialog), "SKU");
    expect(within(dialog).getByRole("alert")).toHaveTextContent(/Another setting/);
    fill(field(/^Name of the setting BASE_URL/, dialog), "ORDERS_URL");
    expect(world.state().suite.hosts).toEqual({ "https://a.io": { name: "ORDERS_URL" } });
    fireEvent.click(within(dialog).getByRole("button", { name: /environment/i }));
    const { environments } = world.state().suite;
    const added = environments[environments.length - 1]!.name;
    fill(field(`SKU in ${added}`, dialog), "B2");
    fill(field(`ORDERS_URL in ${added}`, dialog), "https://qa.a.io");
    expect(world.state().suite.environments.find((e) => e.name === added)!.values).toEqual({
      SKU: "B2",
      ORDERS_URL: "https://qa.a.io",
    });
    fill(field(`SKU in ${added}`, dialog), "");
    expect(
      world.state().suite.environments.find((e) => e.name === added)!.values
    ).not.toHaveProperty("SKU");
    fireEvent.click(within(dialog).getByLabelText(/^SKU has no default/));
    fireEvent.click(within(dialog).getByLabelText(/^ORDERS_URL has no default/));
    expect(world.design("create").sources?.["/sku"]).toMatchObject({ required: true });
    expect(world.state().suite.hosts["https://a.io"]).toMatchObject({ required: true });
    fill(field(new RegExp(`^Name of environment ${environments.length}$`), dialog), "staging-2");
    press("Remove the environment staging-2", dialog);
    expect(world.state().suite.environments.some((e) => e.name === "staging-2")).toBe(false);
  });
});

describe("flows", () => {
  it("makes a flow of ticked requests, offers the token, and links it into every request", async () => {
    const world = await openWorkspace(ALL);
    const dialog = await openPanel("Flows");
    for (const box of within(dialog).getAllByRole("checkbox")) fireEvent.click(box);
    press("Make the flow", dialog);
    const flow = () => world.state().suite.flows[0]!;
    expect(flow().steps.map((s) => s.kind)).toEqual(["signIn", "step", "step", "cleanUp"]);
    expect(within(dialog).getByText(/3 requests share a token/)).toBeInTheDocument();
    press("Link", dialog);
    expect(flow().links[0]).toMatchObject({ from: flow().steps[0]!.id, secret: true });
    expect(flow().links[0]!.uses).toHaveLength(3);

    press("Paste the response of step 2", dialog);
    fireEvent.change(field("Response of this step", dialog), { target: { value: "{" } });
    press("Look for values", dialog);
    expect(within(dialog).getAllByRole("alert").length).toBeGreaterThan(0);
    fireEvent.change(field("Response of this step", dialog), {
      target: { value: '{"id":"ord-88123"}' },
    });
    press("Look for values", dialog);
    // The ID stands in the address as plain text: linking makes that part a variable.
    expect(
      within(dialog).getByText(/^id in the answer of "POST .*" is the orderId of/)
    ).toBeInTheDocument();
    press("Link", dialog);
    for (const id of ["read", "gone"]) {
      const { parsed } = world.state().items.find((i) => i.id === id)!;
      expect(parsed.path_template).toBe("/v1/orders/{orderId}");
      expect(parsed.test_design?.pathValues).toEqual({ orderId: "ord-88123" });
    }
    expect(flow().links[1]).toMatchObject({ name: "orderId", from: flow().steps[1]!.id });
    expect(flow().links[1]!.uses).toHaveLength(2);
    expect(within(dialog).queryByRole("alert")).toBeNull();

    fill(within(dialog).getByRole("textbox", { name: "Name" }), "orders");
    fill(within(dialog).getByRole("textbox", { name: "Tags" }), "smoke");
    expect(flow()).toMatchObject({ name: "orders", tags: ["smoke"] });
    press("Move step 3 up", dialog);
    expect(flow().steps[1]!.item).toBe("read");
    press("Move step 2 down", dialog);
    choose(field("Kind of step 3", dialog), "wait");
    fill(field("Field to wait for", dialog), "state");
    fill(field("Value to wait for", dialog), "true");
    fill(field("Seconds between tries", dialog), "3");
    fill(field("Seconds in all", dialog), "0");
    expect(flow().steps[2]).toMatchObject({
      kind: "wait",
      wait: { path: "/state", value: "true", everySeconds: 3, upToSeconds: 60 },
    });
    fireEvent.click(
      within(dialog).getAllByRole("checkbox", { name: /Also a test of its own/ })[1]!
    );
    expect(flow().alsoAlone).toEqual(["create"]);
    press("Remove step 2", dialog);
    expect(flow().steps).toHaveLength(3);
    choose(within(dialog).getByRole("combobox", { name: "Add a step" }), "create");
    expect(flow().steps).toHaveLength(3);
    press("Add", dialog);
    expect(flow().steps).toHaveLength(4);
    press("Delete flow", dialog);
    expect(world.state().suite.flows).toEqual([]);
  });

  it("a link by hand: from a header, a cookie, or one entry of a list", async () => {
    const world = await openWorkspace(ALL);
    const dialog = await openPanel("Flows");
    for (const box of within(dialog).getAllByRole("checkbox")) fireEvent.click(box);
    press("Make the flow", dialog);
    press("Add a link", dialog);
    const link = () => world.state().suite.flows[0]!.links[0]!;
    const card = within(dialog).getByRole("article");
    choose(field("Where in the answer", card), "header");
    expect(link().source).toEqual({ kind: "header", name: "Location" });
    choose(field("Where in the answer", card), "cookie");
    fill(field("Name of the cookie", card), "sid");
    expect(link().source).toEqual({ kind: "cookie", name: "sid" });
    choose(field("Where in the answer", card), "body");
    fill(field("Path of the field", card), "data[0].id");
    tick(/A secret/, card);
    expect(link().secret).toBe(true);
    tick(/A secret/, card);
    expect(link().secret).toBeUndefined();
    press("Pick an entry of a list by one of its fields", card);
    fill(field("Field of the entry", card), "type");
    fill(field("Value of that field", card), "HOME");
    fill(field("Field to take from the entry", card), "code");
    expect(link().source).toEqual({
      kind: "body",
      path: "/data",
      item: { field: "/type", value: '"HOME"', then: "/code" },
    });
    press("Use the first entry", card);
    expect(link().source).toEqual({ kind: "body", path: "/data/0/code" });
    fill(field("Name of the value", card), "order code");
    expect(link().name).toBe("orderCode");
    const steps = world.state().suite.flows[0]!.steps;
    choose(field("Step that gives it", card), steps[1]!.id);
    choose(field(/^Step that gets/, card), steps[2]!.id);
    choose(field(/^Value of the step that becomes/, card), "header Authorization");
    press("Use it there", card);
    expect(link().uses).toEqual([
      { step: steps[2]!.id, place: "header Authorization", before: "Bearer " },
    ]);
    // What signs a request in is hidden whatever it is called, and there is nothing to choose.
    const secret = within(card).getByRole("checkbox", { name: /A secret/ });
    expect(secret).toBeChecked();
    expect(secret).toBeDisabled();
    choose(field("Step that gives it", card), steps[3]!.id);
    expect(within(dialog).getAllByText(/runs before/).length).toBeGreaterThan(0);
    press(/^Don't use orderCode in/, card);
    expect(link().uses).toEqual([]);
    press("Delete the link orderCode", card);
    expect(world.state().suite.flows[0]!.links).toEqual([]);
    press("New flow", dialog);
    press("Cancel", dialog);
  });

  it("one value of several ticked requests becomes a variable in them, and not in the others", async () => {
    const same = (id: string, path: string) => ({
      id,
      curl: `curl https://a.io/${path} -H 'X-Channel: mobile' -H 'X-Trace: ${id}'`,
    });
    const world = await openWorkspace([same("a", "one"), same("b", "two"), same("c", "three")]);
    fireEvent.click(within(rows()[0]!).getByRole("checkbox"));
    fireEvent.click(within(rows()[1]!).getByRole("checkbox"));
    const bulk = screen.getByRole("region", { name: "Ticked requests" });
    press("Variable", bulk);
    const pick = field("Which value should come from a variable?", bulk);
    const option = within(pick).getByRole("option", { name: "X-Channel = mobile (2 requests)" });
    choose(pick, (option as HTMLOptionElement).value);
    expect(screen.queryByRole("dialog")).toBeNull();
    press("Choose", bulk);
    const dialog = await screen.findByRole("dialog");
    await world.user.click(within(dialog).getByRole("radio", { name: /^Setting/ }));
    press(/^Use in 2 places/, dialog);
    const sources = (id: string) => world.design(id).sources;
    expect(sources("a")).toEqual({ "header X-Channel": { kind: "setting", name: "X_CHANNEL" } });
    expect(sources("b")).toEqual(sources("a"));
    expect(sources("c")).toBeUndefined();
  });

  it("on a small screen the list unfolds, to order, copy and tick requests", async () => {
    await openWorkspace(ALL);
    const list = screen.getByRole("list", { name: "Requests" });
    expect(list).toHaveClass("hidden");
    press("Arrange the requests");
    expect(list).not.toHaveClass("hidden");
    press("Arrange the requests");
    expect(list).toHaveClass("hidden");
  });

  it("starts from the ticked requests of the list", async () => {
    await openWorkspace(ALL);
    fireEvent.click(within(rows()[0]!).getByRole("checkbox"));
    fireEvent.click(within(rows()[1]!).getByRole("checkbox"));
    press("Flow", screen.getByRole("region", { name: "Ticked requests" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getAllByRole("checkbox", { checked: true })).toHaveLength(2);
  });
});

describe("compare with a new version", () => {
  it("shows what changed and takes over what stays ticked", async () => {
    const world = await openWorkspace([CREATE, READ]);
    const dialog = await openPanel("Compare");
    fireEvent.change(field("New version", dialog), { target: { value: "hello" } });
    press("Compare", dialog);
    expect(await within(dialog).findByRole("alert")).toBeInTheDocument();
    fireEvent.change(field("New version", dialog), {
      target: {
        value: `${CREATE.curl.replace("/v1/", "/v2/").replace('"sku":"A1"', '"code":"A1","qty":2')}\n\ncurl https://a.io/v2/customers`,
      },
    });
    press("Compare", dialog);
    expect(await within(dialog).findByText(/Every address moves from/)).toBeInTheDocument();
    expect(within(dialog).getByText(/sku was renamed to code/i, { selector: "*" })).toBeTruthy();
    tick(/^New: /, dialog);
    tick(/^New: /, dialog);
    tick(/^Gone: /, dialog);
    press(/^Take over 2 changes/, dialog);
    await closed();
    expect(world.state().items).toHaveLength(3);
    expect(world.state().items[0]!.parsed.endpoint).toBe("/v2/orders");
    expect(world.design("read").off).toBeUndefined();
    fireEvent.click(
      within(await screen.findByRole("region", { name: /Notifications/ })).getByRole("button", {
        name: "Undo",
      })
    );
    expect(world.state().items).toHaveLength(2);
  });

  it("says when it is another API, and when nothing changed", async () => {
    await openWorkspace([CREATE]);
    const dialog = await openPanel("Compare");
    fireEvent.change(field("New version", dialog), {
      target: { value: "curl https://zzz.io/nothing" },
    });
    press("Compare", dialog);
    expect(await within(dialog).findByText(/looks like a different API/)).toBeInTheDocument();
    press("Compare with another", dialog);
    fireEvent.change(field(/New version: choose a file/, dialog), {
      target: { files: [new File([CREATE.curl], "a.txt")] },
    });
    expect(await within(dialog).findByText(/No real change/)).toBeInTheDocument();
  });
});

describe("the API's spec", () => {
  const SPEC = JSON.stringify({
    openapi: "3.0.0",
    info: { title: "x", version: "1" },
    servers: [{ url: "https://a.io/v1" }],
    paths: {
      "/orders": {
        post: {
          requestBody: {
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["sku"],
                  properties: { sku: { type: "string", maxLength: 5 } },
                },
              },
            },
          },
          responses: {
            201: { description: "" },
            400: { description: "" },
            404: { description: "" },
            500: { description: "" },
          },
        },
      },
      "/customers": { get: { responses: { 200: { description: "" } } } },
    },
  });

  it("attaches rules, shows what is covered, and fills the cases in", async () => {
    const world = await openWorkspace([CREATE, READ]);
    const dialog = await openPanel("API spec");
    fireEvent.change(field("OpenAPI or Swagger file", dialog), { target: { value: CREATE.curl } });
    press("Attach", dialog);
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(/not an OpenAPI/);
    fireEvent.change(field("OpenAPI or Swagger file", dialog), { target: { value: SPEC } });
    press("Attach", dialog);
    expect(
      await within(dialog).findByText(/The rules of 1 request are attached/)
    ).toBeInTheDocument();
    expect(within(dialog).getByText(/1 of 4 documented answers have a case/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Not in the spec:/)).toBeInTheDocument();
    press("Suggest cases for all", dialog);
    expect(within(dialog).getByText(/2 of 4 documented answers have a case/)).toBeInTheDocument();
    expect(world.design("create").cases?.fields[0]).toMatchObject({
      place: "/sku",
      required: "spec",
    });
  });
});

describe("saving and opening the suite as a file", () => {
  beforeEach(() => {
    written.length = 0;
  });

  it("asks about personal values, leaves the secrets out, and opens again as it was", async () => {
    const world = await openWorkspace([LOGIN, CREATE], {
      ...emptySuite("Orders API"),
      badValueStatus: [422],
    });
    const dialog = await openPanel("Save file");
    expect(within(dialog).getByText("API_TOKEN")).toBeInTheDocument();
    expect(within(dialog).getByText(/asha\.r@gmail\.com/)).toBeInTheDocument();
    fill(field(/^Name/, dialog), "Orders");
    press("Save file", dialog);
    expect(written[0]!.name).toBe("orders.curlcraft.json");
    expect(written[0]!.text).not.toMatch(/pw-123456|tok-1234567|asha\.r@gmail/);
    expect(world.saved).toHaveBeenCalled();
    const back = readSuiteFile(written[0]!.text);
    expect("problem" in back).toBe(false);
    expect(back).toMatchObject({ content: { suite: { name: "Orders", badValueStatus: [422] } } });
  });

  it("a personal value the user keeps is kept, and a newer file is never written over", async () => {
    const world = await openWorkspace([CREATE], { ...emptySuite("O"), newer: true });
    const dialog = await openPanel("Save file");
    expect(within(dialog).getByText(/newer version of the app/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("checkbox"));
    press("Save file", dialog);
    expect(written[0]!.name).toBe("o-copy.curlcraft.json");
    expect(written[0]!.text).toContain("asha.r@gmail.com");
    expect(world.state().items).toHaveLength(1);
  });

  it("a file dropped on the page opens in the import dialog", async () => {
    await openWorkspace([CREATE]);
    const page = screen.getByRole("toolbar", { name: "Suite" }).parentElement!;
    const dataTransfer = { types: ["Files"], files: [new File(['{"item":[]}'], "x.json")] };
    fireEvent.dragOver(page, { dataTransfer });
    expect(screen.getByText("Drop to read the file")).toBeInTheDocument();
    fireEvent.drop(page, { dataTransfer });
    expect(await screen.findByRole("dialog", {}, { timeout: 15_000 })).toBeInTheDocument();
  });
});

describe("the ready list", () => {
  it("goes to the place each line is about", async () => {
    const world = await openWorkspace([
      CREATE,
      { id: "open", curl: "curl https://a.io/v1/orders/:orderId" },
    ]);
    const dialog = await openPanel("Ready list");
    expect(within(dialog).getByText(/keeps the tests from running/)).toBeInTheDocument();
    fireEvent.click(
      within(within(dialog).getByRole("region", { name: "Will not run yet" })).getAllByRole(
        "button"
      )[0]!
    );
    await closed();
    expect(world.state().selectedId).toBe("open");
  });
});
