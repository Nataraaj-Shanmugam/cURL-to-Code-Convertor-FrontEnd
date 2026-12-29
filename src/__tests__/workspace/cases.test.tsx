import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { emptySuite } from "@/lib/design/defaults";
import { choose, field, fill, openTab, openWorkspace, press, tick, type World } from "./harness";

vi.setConfig({ testTimeout: 60_000 });

const CREATE = `curl -X POST https://api.bank.io/accounts/acc_12ab34 -H 'Authorization: Bearer tok-1234567' -H 'Content-Type: application/json' -d '{"country":"IN","currency":"INR","amount":10.50,"contact":{"email":"a@b.co"}}'`;

const openCases = async (curl = CREATE, design = {}): Promise<World> => {
  const world = await openWorkspace([{ id: "a", curl, design }]);
  await openTab(world, /Data cases/);
  await screen.findByRole("heading", { name: "Data cases" }, { timeout: 15_000 });
  return world;
};
const cases = (world: World) => world.design("a").cases!;
const values = (label: string) => screen.getByRole("region", { name: `Values of ${label}` });
const grid = () => screen.findByRole("grid", { name: "Rows that should work" });
const rejected = () => screen.findByRole("list", { name: "Rows that should be rejected" });
const names = (list: HTMLElement) =>
  within(list)
    .getAllByRole("listitem")
    .map((li) => li.textContent);

describe("Data cases", () => {
  it("makes rows of the values given to a field, and combines the fields as asked", async () => {
    const world = await openCases();
    tick("Vary country");
    tick("Vary currency");
    fill(field("Value that should work for country"), "US");
    press("Add", values("country"));
    fill(field("Value that should work for country"), "GB");
    press("Add", values("country"));
    fill(field("Value that should work for currency"), "USD");
    press("Add", values("currency"));

    const table = await grid();
    expect(table).toHaveAttribute("aria-rowcount", "4");
    fireEvent.click(screen.getByRole("radio", { name: /^All 6$|^All 5$/ }));
    expect(cases(world).combine).toBe("all");
    fireEvent.click(screen.getByRole("radio", { name: /^Every pair/ }));
    expect(cases(world).combine).toBe("pairs");
    expect(screen.getByText(/Creates about \d+ on every run/)).toBeInTheDocument();

    press(/^Remove GB from what should work/);
    expect(cases(world).fields[0]!.good).toHaveLength(1);
  });

  it("sorts what is worth trying into what should work and what should be rejected", async () => {
    const world = await openCases();
    tick("Vary amount");
    press("zero should work for amount");
    press("below zero should be rejected for amount");
    press("hide as text: don't offer it for amount again");
    expect(cases(world).fields[0]).toMatchObject({
      good: [{ value: { json: "0" } }],
      bad: [{ value: { json: "-1" }, label: "below zero" }],
      dismissed: ['{"json":"\\"10.50\\""}'],
    });
    expect(screen.queryByRole("button", { name: /as text should work/ })).toBeNull();
    expect(names(await rejected())).toHaveLength(1);
  });

  it("required fields give a row without each, whole groups at once", async () => {
    const world = await openCases();
    press("Required: all of Body");
    const list = await rejected();
    await waitFor(() => expect(within(list).getAllByRole("listitem").length).toBeGreaterThan(4));
    press("Required: all");
    press("Required: none");
    expect(cases(world).fields.some((f) => f.required)).toBe(false);
    press("Vary all");
    expect(cases(world).fields.length).toBeGreaterThan(5);
    fill(field("Find a field"), "currency");
    press("Vary none");
    expect(cases(world).fields.some((f) => f.place === "/currency")).toBe(false);
    fill(field("Find a field"), "zzz");
    expect(screen.getByText("No field has this name.")).toBeInTheDocument();
  });

  it("keeps the type of a value apart from its text, and says when one doesn't fit", async () => {
    const world = await openCases();
    tick("Vary amount");
    const box = values("amount");
    fill(field("Value that should be rejected for amount"), "ten");
    fireEvent.click(within(box).getAllByRole("button", { name: "Add" })[1]!);
    expect(within(box).getByRole("alert")).toHaveTextContent(/number/i);
    choose(field("Type: Value that should be rejected for amount"), "text");
    fireEvent.click(within(box).getAllByRole("button", { name: "Add" })[1]!);
    expect(cases(world).fields[0]!.bad.map((b) => b.value)).toEqual([{ json: '"ten"' }]);

    fireEvent.paste(field("Value that should work for amount"), {
      clipboardData: { getData: () => "1\r\n2\r\n3\r\n" },
    });
    expect(cases(world).fields[0]!.good.map((b) => b.value)).toEqual([
      { json: "1" },
      { json: "2" },
      { json: "3" },
    ]);
  });

  it("the grid is worked from the keyboard, and takes a block from a spreadsheet", async () => {
    const world = await openCases(CREATE, {
      cases: {
        fields: [
          {
            place: "/country",
            good: [{ value: { json: '"US"' } }, { value: { json: '"GB"' } }],
            bad: [],
          },
          { place: "/amount", good: [{ value: { json: "1" } }], bad: [] },
        ],
        combine: "each",
        rules: [],
        pinned: [],
        deleted: [],
      },
    });
    const table = await grid();
    const cell = (r: number, c: number) =>
      table.querySelector<HTMLElement>(`[data-cell="${r}-${c}"]`)!;
    cell(0, 0).focus();
    await world.user.keyboard("{ArrowDown}{ArrowRight}");
    await waitFor(() => expect(cell(1, 1)).toHaveFocus());
    await world.user.keyboard("{Enter}");
    const box = within(cell(1, 1)).getByRole("textbox", { name: "country" });
    await world.user.clear(box);
    await world.user.type(box, "FR{Enter}");
    expect(JSON.stringify(cases(world).pinned.map((r) => r.set))).toContain("FR");

    await waitFor(() =>
      expect(
        document.activeElement?.matches("[data-cell]") && document.activeElement.textContent
      ).toBe("FR")
    );
    await world.user.keyboard("{F2}");
    await world.user.type(within(table).getByRole("textbox"), "XX{Escape}");
    expect(JSON.stringify(cases(world).pinned.map((r) => r.set))).not.toContain("XX");

    await waitFor(() =>
      expect(
        document.activeElement?.matches("[data-cell]") && document.activeElement.textContent
      ).toBe("FR")
    );
    await world.user.keyboard("{Delete}");
    expect(JSON.stringify(cases(world).pinned.map((r) => r.set))).not.toContain("FR");

    await world.user.keyboard("{Control>}{Home}{/Control}");
    await waitFor(() => expect(cell(0, 0)).toHaveFocus());
    fireEvent.paste(table, {
      clipboardData: { getData: () => "AU\t5\nNZ\t6\nSG\t7\nMY\t8\nID\t9" },
    });
    await waitFor(() =>
      expect(JSON.stringify(cases(world).pinned.map((r) => r.set))).toContain("ID")
    );
    expect(JSON.stringify(cases(world).pinned.map((r) => r.set))).toContain("AU");

    // The focus goes along with the row that was pasted over.
    await waitFor(() => expect(document.activeElement?.matches("[data-cell]")).toBe(true));
    await world.user.keyboard("{End}{Enter}");
    const status = within(table).getByRole("textbox", { name: "Expected status" });
    await world.user.type(status, "201{Enter}");
    expect(cases(world).pinned.some((r) => r.expected?.join() === "201")).toBe(true);
  });

  it("digits in a text field are edited without quotes, and quotes say text in a number field", async () => {
    const world = await openCases(
      `curl https://a.io -H 'Content-Type: application/json' -d '{"phone":"98450","amount":1}'`,
      {
        cases: {
          fields: [
            { place: "/phone", good: [{ value: { json: '"98451"' } }], bad: [] },
            { place: "/amount", good: [{ value: { json: '"12"' } }], bad: [] },
          ],
          combine: "each",
          rules: [],
          pinned: [],
          deleted: [],
        },
      }
    );
    const table = await grid();
    const cell = (r: number, c: number) =>
      table.querySelector<HTMLElement>(`[data-cell="${r}-${c}"]`)!;
    expect(cell(0, 1)).toHaveTextContent(/^98450$/);
    expect(cell(1, 1)).toHaveTextContent(/^98451$/);
    expect(cell(1, 2)).toHaveTextContent(/^"12"$/);
    const edit = async (r: number, c: number, text: string) => {
      await world.user.dblClick(cell(r, c));
      const box = within(table).getByRole("textbox");
      await world.user.clear(box);
      await world.user.type(box, `${text}{Enter}`);
    };
    await edit(1, 1, "98452");
    const sets = () => JSON.stringify(cases(world).pinned.map((r) => r.set));
    expect(sets()).toContain(JSON.stringify({ place: "/phone", value: { json: '"98452"' } }));
    const at = [0, 1, 2].find((r) => cell(r, 2)?.textContent === '"12"')!;
    await edit(at, 2, '"13"');
    expect(sets()).toContain(JSON.stringify({ place: "/amount", value: { json: '"13"' } }));
  });

  it("rows can be renamed, kept, copied, deleted and brought back", async () => {
    const world = await openCases(CREATE, {
      cases: {
        fields: [
          {
            place: "/country",
            good: [{ value: { json: '"US"' } }],
            bad: [{ value: { json: '""' }, label: "empty" }, { value: { json: '"ZZ"' } }],
          },
        ],
        combine: "each",
        rules: [],
        pinned: [],
        deleted: [],
      },
    });
    const table = await grid();
    const menu = async (inside: HTMLElement, n: number, item: string) => {
      await world.user.click(
        within(inside).getAllByRole("button", { name: /^Actions for the row/ })[n]!
      );
      await world.user.click(await screen.findByRole("menuitem", { name: item }));
    };
    await menu(table, 1, "Duplicate");
    expect(cases(world).pinned).toHaveLength(1);
    await menu(table, 1, "Keep as it is");
    expect(cases(world).pinned).toHaveLength(2);
    await menu(table, 0, "Rename");
    const name = await within(table).findByRole("textbox", { name: "Row name" });
    await world.user.clear(name);
    await world.user.type(name, "the usual{Enter}");
    expect(cases(world).pinned.map((r) => r.name)).toContain("the usual");

    const list = await rejected();
    await menu(list, 0, "Delete");
    expect(cases(world).deleted).toHaveLength(1);
    press("Bring back 1 deleted row");
    expect(cases(world).deleted).toHaveLength(0);
    await menu(list, 0, "Rename");
    const bad = await within(list).findByRole("textbox", { name: /^New name for the row/ });
    fill(bad, "no country");
    expect(cases(world).pinned.map((r) => r.name)).toContain("no country");
    fill(within(list).getByRole("textbox", { name: "Expected status of no country" }), "409");
    fill(
      within(list).getByRole("textbox", { name: "Text the answer to no country must hold" }),
      "country"
    );
    expect(cases(world).pinned.find((r) => r.name === "no country")).toMatchObject({
      expected: [409],
      contains: "country",
    });
    fill(within(list).getByRole("textbox", { name: "Expected status of no country" }), "9999");
    expect(cases(world).pinned.find((r) => r.name === "no country")!.expected).toEqual([409]);
  });

  it("a row by hand changes several places", async () => {
    const world = await openCases();
    press("Row by hand");
    choose(await screen.findByLabelText("Kind of row"), "bad");
    choose(field("Field to change"), "/amount");
    fill(field("Value of amount in the new row"), "-5");
    press("Set");
    choose(field("Field to change"), "/country");
    choose(field("Type: Value of country in the new row"), "absent");
    press("Set");
    press("Add row");
    expect(cases(world).pinned).toEqual([
      expect.objectContaining({
        group: "bad",
        set: [
          { place: "/amount", value: { json: "-5" } },
          { place: "/country", value: { absent: true } },
        ],
      }),
    ]);
  });

  it("rules keep values together, can be broken on purpose, and say what never appears", async () => {
    const world = await openCases(CREATE, {
      cases: {
        fields: [
          { place: "/country", good: [{ value: { json: '"US"' } }], bad: [] },
          { place: "/currency", good: [{ value: { json: '"USD"' } }], bad: [] },
        ],
        combine: "all",
        rules: [],
        pinned: [],
        deleted: [],
      },
    });
    await grid();
    fireEvent.click(await screen.findByRole("button", { name: "Add a rule" }));
    choose(field("When: value"), "1");
    choose(field("Then: comparison"), "isNot");
    choose(field("Then: comparison"), "oneOf");
    tick("USD");
    tick("INR");
    fireEvent.click(screen.getAllByRole("button", { name: "Add rule" })[0]!);
    expect(cases(world).rules).toEqual([
      expect.objectContaining({
        kind: "then",
        when: { place: "/country", test: { op: "is", value: { json: '"US"' } } },
        then: { place: "/currency", test: { op: "oneOf", values: [{ json: '"USD"' }] } },
      }),
    ]);
    expect(await grid()).toHaveAttribute("aria-rowcount", "4");
    tick(/Also send a row that breaks it/);
    expect(names(await rejected())).toHaveLength(1);
    press("Delete rule 1");
    expect(cases(world).rules).toEqual([]);

    press("Add a rule");
    choose(field("Kind of rule"), "never");
    choose(field("This: field"), "/currency");
    expect(screen.getByRole("button", { name: "Add rule" })).toBeDisabled();
    press("Cancel");
  });

  it("access rows, another user's variable, and an ID that nothing has", async () => {
    const world = await openCases(
      CREATE.replace("accounts/acc_12ab34", "accounts/:accountId").replace("curl", "curl"),
      { pathValues: { accountId: "acc_12ab34" } }
    );
    tick("No credentials");
    tick("Wrong credentials");
    tick("Another user");
    fill(field("Expected status: wrong credentials"), "403");
    fill(field("Variable with the other user's token"), "SECOND_TOKEN");
    fill(field("Variable with the other user's token"), "no good");
    tick(/^A accountId that doesn.t exist$/);
    fill(field("Expected status: unknown accountId"), "404, 410");
    expect(cases(world)).toMatchObject({
      access: {
        none: { expected: [401] },
        wrong: { expected: [403] },
        other: { env: "SECOND_TOKEN" },
      },
      unknownIds: [{ place: "path accountId", value: "acc_no-such-id", expected: [404, 410] }],
    });
    tick("Another user");
    tick("No credentials");
    tick("Wrong credentials");
    expect(cases(world).access).toBeUndefined();
  });

  it("asks once what the API answers to a bad value", async () => {
    const world = await openCases();
    tick("Vary country");
    choose(field("What does this API answer to a bad value?"), "422");
    expect(world.state().suite.badValueStatus).toEqual([422]);
    choose(field("What does this API answer to a bad value?"), "other");
    fill(field("Statuses for a bad value"), "x");
    expect(screen.getByRole("alert")).toBeInTheDocument();
    fill(field("Statuses for a bad value"), "409");
    expect(world.state().suite.badValueStatus).toEqual([409]);
  });

  it("reads rows from a file", async () => {
    const world = await openCases();
    press("From a file");
    const box = await screen.findByRole("textbox", { name: "Rows" });
    fireEvent.change(box, { target: { value: "one" } });
    expect(screen.getByRole("alert")).toBeInTheDocument();
    fireEvent.change(box, { target: { value: "name,land,status\nUS,US,200\nblank,,400" } });
    choose(field("land"), "field /country");
    press("Use these rows");
    expect(cases(world).pinned.map((r) => [r.name, r.group])).toEqual([
      ["US", "good"],
      ["blank", "bad"],
    ]);
    press("From a file");
    const file = new File(["name,country\nFrance,FR"], "rows.csv");
    fireEvent.change(await screen.findByLabelText("Choose a data file"), {
      target: { files: [file] },
    });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Use these rows" })).toBeEnabled()
    );
    press("Use these rows");
    expect(cases(world).pinned).toHaveLength(3);
    press("From a file");
    fireEvent.change(await screen.findByRole("textbox", { name: "Rows" }), {
      target: { value: "name,country,status\nno country,,400" },
    });
    tick(/^Send an empty text for an empty cell/);
    press("Use these rows");
    expect(cases(world).pinned.find((r) => r.name === "no country")!.set).toEqual([
      { place: "/country", value: { json: '""' } },
    ]);
  });

  it("a removed field's cases wait for it, and can be forgotten", async () => {
    const world = await openWorkspace(
      [
        {
          id: "a",
          curl: CREATE,
          design: {
            parked: {
              fields: [{ place: "/gone", good: [], bad: [] }],
              checks: [],
              rules: [],
              pinned: [],
            },
          },
        },
      ],
      emptySuite("x")
    );
    await openTab(world, /Data cases/);
    expect(await screen.findByText(/No longer in the request/)).toBeInTheDocument();
    press("Forget them");
    expect(world.design("a").parked).toBeUndefined();
  });
});
