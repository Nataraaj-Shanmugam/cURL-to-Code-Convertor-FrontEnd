import { describe, expect, it } from "vitest";
import { generateResponse } from "@/lib/codegen";
import { fieldIdentifier, envVarLocal } from "@/lib/codegen/java";
import { parseCurl } from "@/lib/curl/parser";
import { DEFAULT_FORM, buildGenerateConfig } from "@/lib/utils/codeGeneration";

describe("Java field names", () => {
  it.each([
    ["userId", "userId"],
    ["UserId", "userId"],
    ["firstName", "firstName"],
    ["first_name", "firstName"],
    ["user_firstName", "userFirstName"],
    ["user-ID", "userId"],
    ["USER_ID", "userId"],
    ["ID", "id"],
    ["URLPath", "urlPath"],
    ["httpURL", "httpURL"],
    ["address.cityName", "addressCityName"],
    ["2faCode", "n2faCode"],
    // getXAxis() is the property "xaxis" to Jackson, so the field has to be too.
    ["xAxis", "xaxis"],
    ["eMail", "email"],
    ["x_axis", "xaxis"],
    ["e_tag", "etag"],
    ["e_tag_name", "etagName"],
    ["SKUs", "skus"],
    ["", "field"],
    ["名前Kana", "名前Kana"],
  ])("%s -> %s", (key, name) => expect(fieldIdentifier(key, new Set())).toBe(name));

  it("leaves the variables of a test as they were", () => {
    expect(envVarLocal("X_API_KEY")).toBe("xApiKey");
  });

  it("stay unique when two keys come to the same name", () => {
    const used = new Set<string>();
    expect([fieldIdentifier("user_id", used), fieldIdentifier("userId", used)]).toEqual([
      "userId",
      "userId2",
    ]);
  });

  it("are the same in the data class and in the test that fills it", () => {
    const parsed = parseCurl(
      `curl https://shop.example.com/users -H 'Content-Type: application/json' -d '{"userId":1,"shipTo":{"cityName":"Pune"}}'`
    );
    const config = buildGenerateConfig(
      { ...DEFAULT_FORM, option: "full", needPojo: true },
      { dataFormat: "json", pojoDisabled: false }
    );
    const out = generateResponse(parsed, config);
    const classes = [out.pojo_code, ...Object.values(out.pojo_classes ?? {})].join("\n");
    expect(classes).toContain("Integer userId;");
    expect(classes).toContain("ShipTo shipTo;");
    expect(classes).toContain("String cityName;");
    expect(out.generated_code).toContain(".userId(1)");
    expect(out.generated_code).toContain('.cityName("Pune")');
  });
});
