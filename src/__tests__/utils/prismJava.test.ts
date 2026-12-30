import { describe, expect, it } from "vitest";
import { Prism } from "prism-react-renderer";
import "@/lib/prismJava";
import { codeTheme } from "@/lib/codeTheme";

type Tok = string | { type: string; content: unknown };
const tokens = (code: string): Array<[string, string]> =>
  (Prism.tokenize(code, (Prism.languages as Record<string, never>).java!) as Tok[]).flatMap((t) =>
    typeof t === "string" ? [] : [[t.type, String(t.content)] as [string, string]]
  );

const CODE = `package com.example.api;

import static io.restassured.RestAssured.given;
import java.util.List;

public class ApiTest {
  // Reads a token
  private static final String API_TOKEN = env("API_TOKEN");
  @Test(groups = {"smoke"})
  public void createsUser() throws Exception {
    List<Integer> ids = null;
    given().body("{\\"a\\": 1}").when().post("/users").then().statusCode(201);
    char quote = '"';
  }
}`;

describe("Java syntax colours", () => {
  const found = tokens(CODE);

  it.each([
    ["keyword", "public"],
    ["keyword", "void"],
    ["namespace", "java.util"],
    ["annotation", "@Test"],
    ["class-name", "ApiTest"],
    ["class-name", "List"],
    ["function", "createsUser"],
    ["function", "statusCode"],
    ["string", '"/users"'],
    ["string", '"{\\"a\\": 1}"'],
    ["string", `'"'`],
    ["number", "201"],
    ["comment", "// Reads a token"],
    ["constant", "API_TOKEN"],
  ])("marks the %s %s", (type, text) => {
    expect(found).toContainEqual([type, text]);
  });

  it("uses only kinds the theme has a colour for", () => {
    const themed = new Set(codeTheme.styles.flatMap((s) => s.types as string[]));
    expect([...new Set(found.map(([type]) => type))].filter((t) => !themed.has(t))).toEqual([]);
  });

  it("leaves the text as it is", () => {
    const text = (t: Tok): string => (typeof t === "string" ? t : String(t.content));
    const all = Prism.tokenize(CODE, (Prism.languages as Record<string, never>).java!) as Tok[];
    expect(all.map(text).join("")).toBe(CODE);
  });
});
