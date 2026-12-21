import { describe, expect, it } from "vitest";
import { fieldLabel, humanizeKey, usesPlainLabels } from "@/lib/utils/fieldLabels";
import { buildProxy, parseProxy, proxyUser } from "@/lib/utils/proxyUrl";
import { isSecretField, redactFieldValue, secretReason, MASK } from "@/lib/utils/redaction";

const TOKEN = ["eyJhbGciOiJIUzI1NiJ9", "eyJzdWIiOiIxIn0", "sig"].join(".");

describe("field labels", () => {
  it("names the parser's keys in plain words", () => {
    expect(fieldLabel("base_url")).toBe("Base URL");
    expect(fieldLabel("follow_redirects")).toBe("Follow redirects");
    expect(fieldLabel("location")).toBe("Follow redirects");
    expect(fieldLabel("noproxy")).toBe("No proxy for");
    expect(fieldLabel("connect_timeout")).toBe("Connect timeout (s)");
  });

  it("humanizes keys it does not know, keeping acronyms", () => {
    expect(humanizeKey("max_send_rate")).toBe("Max send rate");
    expect(humanizeKey("ssl_reqd")).toBe("SSL reqd");
    expect(humanizeKey("proxy_ca_url")).toBe("Proxy CA URL");
    expect(fieldLabel("doh_url")).toBe("Doh URL");
  });

  it("relabels only the editor's own sections, never the user's names", () => {
    expect(usesPlainLabels("request")).toBe(true);
    expect(usesPlainLabels("context")).toBe(true);
    expect(usesPlainLabels("proxy_config")).toBe(true);
    expect(usesPlainLabels("headers")).toBe(false);
    expect(usesPlainLabels("query_params")).toBe(false);
    expect(usesPlainLabels("cookies")).toBe(false);
  });
});

describe("proxy address", () => {
  it("splits and rebuilds a full address", () => {
    const parts = parseProxy("http://user:pw@proxy.local:3128");
    expect(parts).toEqual({
      scheme: "http",
      credentials: "user:pw",
      host: "proxy.local",
      port: "3128",
      rest: "",
    });
    expect(buildProxy(parts)).toBe("http://user:pw@proxy.local:3128");
    expect(buildProxy({ ...parts, host: " other.local ", port: "8080" })).toBe(
      "http://user:pw@other.local:8080"
    );
  });

  it("keeps an address without scheme or port as written", () => {
    expect(parseProxy("proxy.local")).toEqual({
      scheme: "",
      credentials: "",
      host: "proxy.local",
      port: "",
      rest: "",
    });
    expect(buildProxy(parseProxy("proxy.local:8080"))).toBe("proxy.local:8080");
    expect(buildProxy(parseProxy("socks5h://[::1]:1080/"))).toBe("socks5h://[::1]:1080/");
    expect(parseProxy("socks5h://[::1]:1080/").host).toBe("[::1]");
  });

  it("shows the user name only", () => {
    expect(proxyUser("user:pw")).toBe("user");
    expect(proxyUser("user")).toBe("user");
    expect(proxyUser("")).toBe("");
  });
});

describe("why a value is masked", () => {
  it("names the reason for each kind of secret", () => {
    expect(secretReason("headers.Authorization", "Bearer x")).toBe(
      "this header carries credentials"
    );
    expect(secretReason("headers.Cookie", "a=b")).toBe("cookies often carry a session");
    expect(secretReason("headers.X-Api-Key", "abc")).toBe("the name looks like a secret");
    expect(secretReason("headers.X-Trace", TOKEN)).toBe("the value looks like a token or key");
    expect(secretReason("cookies.PHPSESSID", "x")).toBe("the name looks like a session cookie");
    expect(secretReason("cookies.prefs", "a8f3k2m9q1")).toBe("the value looks like a random ID");
    expect(secretReason("query_params.access_token", "x")).toBe("the name looks like a secret");
    expect(secretReason("url", "https://u:p@h/")).toBe("the address holds a password or key");
    expect(secretReason("url", `https://h/?x=${TOKEN}`)).toBe("the address holds a token");
    expect(secretReason("auth_config", { user: "a" })).toBe("sign-in details are always hidden");
    expect(secretReason("data.user.password", "x")).toBe("the name looks like a secret");
    expect(secretReason("data.note", { nested: TOKEN })).toBe(
      "the value looks like a token or key"
    );
    expect(secretReason("data.note", "plain")).toBe("it looks like a password, token or key");
  });

  it("does not mask settings such as theme=dark", () => {
    expect(isSecretField("cookies.theme", "dark")).toBe(false);
    expect(isSecretField("cookies.lang", "en-US")).toBe(false);
  });

  it("masks the password in a nested proxy address", () => {
    const path = "proxy_config.basic.proxy";
    expect(isSecretField(path, "http://user:pw@proxy.local:3128")).toBe(true);
    expect(
      redactFieldValue(path, "http://user:pw@proxy.local:3128", { placeholder: MASK })
    ).not.toContain("pw@");
    expect(isSecretField(path, "http://proxy.local:3128")).toBe(false);
  });
});
