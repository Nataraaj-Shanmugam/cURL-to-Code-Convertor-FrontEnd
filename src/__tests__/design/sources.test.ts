import { describe, expect, it } from "vitest";
import { parseCurl } from "@/lib/curl/parser";
import { listPlaces, placeLabel, placePath, bodyKind, bodyJsonAt } from "@/lib/design/places";
import {
  describeSource,
  fixPathPart,
  looksLikeId,
  namePathPart,
  pathParts,
  placeOfPath,
  sameValues,
  setPathValue,
  suggestPathName,
  suggestUnique,
  syncPath,
  uniqueExample,
  valueSource,
  withSource,
} from "@/lib/design/sources";
import { chosenSecretValues, hideChosen, setValue } from "@/lib/design/setValue";
import { requestCredentials } from "@/lib/design/credentials";
import { readPath, showPath } from "@/lib/design/paths";
import type { ParsedCurl } from "@/types/curl";
import type { UniqueKind } from "@/types/design";

const JSON_REQUEST = parseCurl(
  `curl -X PUT 'https://api.io/users/123/orders?limit=5&tag=a&tag=b' -H 'Authorization: Bearer tok-123456' -H 'X-Request-Id: r-1' -b 'sid=abc123; theme=dark' -H 'Content-Type: application/json' -d '{"id":12345678901234567890,"price":10.10,"email":"asha@example.com","a/b":{"c":[true,null]}}'`
);
const at = (parsed: ParsedCurl, place: string) => listPlaces(parsed).find((p) => p.place === place);

describe("places", () => {
  it("names every value of a JSON request, with its type and every digit", () => {
    expect(at(JSON_REQUEST, "/id")).toMatchObject({ type: "number", json: "12345678901234567890" });
    expect(at(JSON_REQUEST, "/price")).toMatchObject({ json: "10.10" });
    expect(at(JSON_REQUEST, "/a~1b/c/0")).toMatchObject({ type: "bool" });
    expect(at(JSON_REQUEST, "query tag#2")).toMatchObject({ json: '"b"' });
    expect(at(JSON_REQUEST, "cookie sid")).toMatchObject({ secret: true });
    expect(at(JSON_REQUEST, "header Authorization")).toMatchObject({ secret: true });
  });

  it("knows form, multipart, XML and file bodies apart", () => {
    const kind = (curl: string) => bodyKind(parseCurl(curl));
    expect(kind("curl https://a.io -d 'a=1&b=2'")).toBe("form");
    expect(kind("curl https://a.io -F a=1 -F f=@x.pdf")).toBe("multipart");
    expect(kind("curl https://a.io -H 'Content-Type: application/xml' -d '<a><b>1</b></a>'")).toBe(
      "xml"
    );
    expect(kind("curl https://a.io --data-binary @body.json")).toBe("file");
    expect(kind("curl https://a.io -d 'hello' -H 'Content-Type: text/plain'")).toBe("text");
    expect(kind("curl https://a.io")).toBe("none");
  });

  it("calls places what a person would", () => {
    expect(placePath("/contact/email")).toBe("contact.email");
    expect(placePath("/items/0/sku")).toBe("items[0].sku");
    expect(placePath("header X-Channel")).toBe("X-Channel (header)");
    expect(placeLabel("/contact/email")).toBe("email");
    expect(bodyJsonAt(JSON_REQUEST, "/price")).toBe("10.10");
    expect(bodyJsonAt(JSON_REQUEST, "/nope")).toBeNull();
  });

  it("turns an editor row into its place, and leaves rows that are no value alone", () => {
    expect(placeOfPath(JSON_REQUEST, "headers.X-Request-Id")).toBe("header X-Request-Id");
    expect(placeOfPath(JSON_REQUEST, "query_params.limit")).toBe("query limit");
    expect(placeOfPath(JSON_REQUEST, "method")).toBeNull();
  });
});

describe("the address", () => {
  it("offers a name for an ID from the part before it", () => {
    const parts = pathParts(JSON_REQUEST);
    expect(parts.map((p) => p.text)).toEqual(["users", "123", "orders"]);
    expect(suggestPathName(parts, parts[1]!)).toBe("userId");
    expect(looksLikeId("123")).toBe(true);
    expect(looksLikeId("v2")).toBe(false);
    expect(looksLikeId("orders")).toBe(false);
  });

  it("keeps the ID as the variable's value, and gives it back", () => {
    const named = namePathPart(JSON_REQUEST, 2, "userId");
    expect(named.path_template).toBe("/users/{userId}/orders");
    expect(named.test_design?.pathValues).toEqual({ userId: "123" });
    const other = syncPath(named, setPathValue(named, "userId", "77"));
    expect(other.endpoint).toContain("/users/77/orders");
    const plain = fixPathPart(named, 2);
    expect(plain.path_template).toBe("/users/123/orders");
    expect(plain.test_design?.pathValues).toEqual({});
  });

  it("gives the variables their new values when the address is typed by hand, and drops lost ones", () => {
    const named = namePathPart(JSON_REQUEST, 2, "userId");
    expect(
      syncPath(named, { ...named, endpoint: "/users/9/orders" }).test_design?.pathValues
    ).toEqual({ userId: "9" });
    const other = syncPath(named, { ...named, endpoint: "/health" });
    expect(other.path_template).toBe("/health");
    expect(other.test_design?.pathValues ?? {}).toEqual({});
  });
});

describe("sources", () => {
  it("says in the row where a value comes from", () => {
    const parsed = withSource(JSON_REQUEST, "header X-Request-Id", {
      kind: "unique",
      make: "uuid",
    });
    expect(valueSource(parsed, "headers.X-Request-Id")).toMatchObject({
      text: "New each run: uuid",
      secret: false,
    });
    expect(valueSource(parsed, "query_params.limit")).toBeNull();
    expect(withSource(parsed, "header X-Request-Id", null).test_design?.sources).toBeUndefined();
    expect(describeSource({ kind: "setting", name: "REGION" })).toBe("Setting REGION");
    expect(describeSource({ kind: "custom" })).toBe("Your own code");
    expect(describeSource({ kind: "fixed" })).toBe("Fixed");
  });

  it("suggests a new value each run for what has to be unique", () => {
    expect(suggestUnique(at(JSON_REQUEST, "/email")!)).toEqual({ kind: "unique", make: "email" });
    expect(suggestUnique(at(JSON_REQUEST, "header X-Request-Id")!)).toEqual({
      kind: "unique",
      make: "uuid",
    });
    expect(suggestUnique(at(JSON_REQUEST, "/price")!)).toBeNull();
  });

  it.each<[UniqueKind, RegExp]>([
    ["email", /^[^@]+@example\.com$/],
    ["text", /^test-/],
    ["digits", /^\d{10}$/],
    ["uuid", /^[0-9a-f-]{36}$/],
    ["now", /^2026-12-29T/],
    ["date", /^2026-12-29$/],
    ["epoch", /^\d{13}$/],
    ["seconds", /^\d{10}$/],
    ["days", /^2027-01-01$/],
  ])("shows an example of %s", (make, shape) => {
    const now = new Date(2026, 11, 29, 12);
    expect(
      uniqueExample({ kind: "unique", make, ...(make === "days" && { days: 3 }) }, now)
    ).toMatch(shape);
  });

  it("finds the same value in other requests, and not short plain words", () => {
    const items = [
      { id: "a", name: "A", originalCurl: "", parsed: JSON_REQUEST },
      {
        id: "b",
        name: "B",
        originalCurl: "",
        parsed: parseCurl("curl 'https://api.io/x?email=asha@example.com&on=true'"),
      },
    ];
    expect(sameValues(items, { item: "a", place: "/email" }, '"asha@example.com"')).toEqual([
      expect.objectContaining({ item: "b", place: "query email" }),
    ]);
    expect(sameValues(items, { item: "a", place: "/a~1b/c/0" }, "true")).toEqual([]);
  });
});

describe("writing and hiding a value", () => {
  it("writes one value wherever it is and leaves the rest as it was", () => {
    expect(at(setValue(JSON_REQUEST, "/price", "11.00"), "/price")?.json).toBe("11.00");
    expect(at(setValue(JSON_REQUEST, "/price", "11.00"), "/id")?.json).toBe("12345678901234567890");
    expect(
      at(setValue(JSON_REQUEST, "header X-Request-Id", '"n"'), "header X-Request-Id")?.json
    ).toBe('"n"');
    expect(at(setValue(JSON_REQUEST, "query tag#2", '"z"'), "query tag#2")?.json).toBe('"z"');
    expect(at(setValue(JSON_REQUEST, "cookie theme", '"light"'), "cookie theme")?.json).toBe(
      '"light"'
    );
    const form = parseCurl("curl https://a.io -d 'a=1&b=x%20y'");
    expect(at(setValue(form, "form b", '"p&q"'), "form b")?.json).toBe('"p&q"');
    const xml = parseCurl(
      "curl https://a.io -H 'Content-Type: application/xml' -d '<a><b>1</b></a>'"
    );
    expect(at(setValue(xml, "xml /a/b", '"x<y"'), "xml /a/b")?.json).toBe('"x<y"');
    const parts = parseCurl("curl https://a.io -F a=1");
    expect(at(setValue(parts, "part a", '"2"'), "part a")?.json).toBe('"2"');
    expect(setValue(JSON_REQUEST, "/nope", "1")).toBe(JSON_REQUEST);
  });

  it("hides what the user made a secret, in every kind of body", () => {
    for (const [curl, place, value] of [
      [
        `curl https://a.io -H 'Content-Type: application/json' -d '{"iban":"DE1234567"}'`,
        "/iban",
        "DE1234567",
      ],
      ["curl https://a.io -d 'iban=DE1234567'", "form iban", "DE1234567"],
      ["curl https://a.io -F iban=DE1234567", "part iban", "DE1234567"],
      [
        "curl https://a.io -H 'Content-Type: text/xml' -d '<a><iban>DE1234567</iban></a>'",
        "xml /a/iban",
        "DE1234567",
      ],
      ["curl 'https://a.io?iban=DE1234567'", "query iban", "DE1234567"],
    ] as const) {
      const parsed = withSource(parseCurl(curl), place, { kind: "secret", name: "IBAN" });
      expect(chosenSecretValues(parsed)).toEqual([value]);
      const hidden = hideChosen(parsed, parsed);
      expect(at(hidden, place)?.json).not.toContain(value);
    }
  });
});

describe("credentials", () => {
  it("finds every credential of a request, with a wrong value for each", () => {
    const { places } = requestCredentials(JSON_REQUEST);
    expect(places.map((p) => p.place)).toEqual(
      expect.arrayContaining(["header Authorization", "cookie sid"])
    );
    expect(places.map((p) => p.place)).not.toContain("cookie theme");
    expect(JSON.stringify(places)).not.toContain("tok-123456");
  });
});

describe("typed paths", () => {
  it("reads the ways people write them, and writes them back", () => {
    expect(readPath("data.items[0].id")).toBe("/data/items/0/id");
    expect(readPath("$.data.id")).toBe("/data/id");
    expect(readPath("/data/id")).toBe("/data/id");
    expect(showPath("/data/items/0/id")).toBe("data.items[0].id");
    expect(showPath("")).toBe("");
  });
});
