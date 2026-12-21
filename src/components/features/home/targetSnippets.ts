/** The same request in each of the five targets, for the home page pictures. Display only. */
export const TARGET_SNIPPETS = [
  {
    name: "REST Assured",
    code: `given()
    .header("Authorization", token)
    .body(Map.of("name", "John"))
.when().post("/users")
.then().statusCode(201);`,
  },
  {
    name: "HttpClient",
    code: `var req = HttpRequest.newBuilder(uri("/users"))
    .header("Authorization", token)
    .POST(ofString("{\\"name\\":\\"John\\"}"))
    .build();
assertEquals(201, send(req).statusCode());`,
  },
  {
    name: "Playwright TS",
    code: `const res = await request.post("/users", {
  headers: { Authorization: token },
  data: { name: "John" },
});
expect(res.status()).toBe(201);`,
  },
  {
    name: "Playwright Java",
    code: `APIResponse res = request.post("/users",
    RequestOptions.create()
        .setHeader("Authorization", token)
        .setData(Map.of("name", "John")));
assertEquals(201, res.status());`,
  },
  {
    name: "pytest",
    code: `res = requests.post(f"{BASE}/users",
    headers={"Authorization": token},
    json={"name": "John"})
assert res.status_code == 201`,
  },
] as const;
