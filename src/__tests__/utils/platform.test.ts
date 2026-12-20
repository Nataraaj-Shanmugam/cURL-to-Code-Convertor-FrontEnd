import { describe, it, expect } from "vitest";
import { isApplePlatform, modifierKey } from "@/lib/utils/platform";

const nav = (fields: Record<string, unknown>) => fields as unknown as Navigator;

describe("isApplePlatform / modifierKey", () => {
  it("uses ⌘ on macOS, iPhone and iPad", () => {
    for (const platform of ["MacIntel", "iPhone", "iPad"]) {
      expect(isApplePlatform(nav({ platform }))).toBe(true);
    }
    expect(modifierKey(nav({ platform: "MacIntel" }))).toEqual({ label: "⌘", name: "Command" });
  });

  it("uses Ctrl on Windows, Linux, ChromeOS and Android", () => {
    for (const platform of ["Win32", "Linux x86_64", "CrOS x86_64", "Linux armv8l"]) {
      expect(modifierKey(nav({ platform }))).toEqual({ label: "Ctrl", name: "Control" });
    }
  });

  it("prefers the user-agent client hint, then falls back to the user agent", () => {
    expect(isApplePlatform(nav({ userAgentData: { platform: "macOS" }, platform: "" }))).toBe(true);
    expect(isApplePlatform(nav({ userAgentData: { platform: "Windows" }, platform: "MacIntel" }))).toBe(
      false
    );
    expect(
      isApplePlatform(nav({ platform: "", userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)" }))
    ).toBe(true);
  });

  it("treats a missing navigator as not Apple", () => {
    expect(isApplePlatform(nav({}))).toBe(false);
  });
});
