import { describe, expect, it } from "vitest";
import golden from "../fixtures/parser-golden.json";
import { commandText, splitCurlCommands } from "@/lib/curl/commands";
import { CurlParseError, parseCurl } from "@/lib/curl/parser";

const messageOf = (curl: string): string => {
  try {
    parseCurl(curl);
  } catch (error) {
    expect(error).toBeInstanceOf(CurlParseError);
    return (error as CurlParseError).message;
  }
  throw new Error("parsed, but should have failed");
};

describe("splitCurlCommands", () => {
  const A = `curl 'https://shop.example.com/api/orders' \\\n  -H 'accept: application/json' \\\n  --data-raw '{"id":1}'`;
  const B = `curl -X DELETE "https://shop.example.com/api/orders/7"`;

  it("splits commands on their own lines, with or without a blank line between them", () => {
    expect(splitCurlCommands(`${A}\n${B}`)).toEqual([A, B]);
    expect(splitCurlCommands(`\n${A}\n\n\n${B}\r\n`)).toEqual([A, B]);
  });

  it("splits Chrome's Copy all as cURL (bash), which ends each command with ;", () => {
    expect(splitCurlCommands(`${A} ;\n${B} ;\n${A}`)).toEqual([A, B, A]);
  });

  it("splits Chrome's Copy all as cURL (cmd), which joins them with &", () => {
    const a = `curl ^"https://shop.example.com/a?x=1^&y=2^" ^\r\n  -H ^"accept: */*^" ^\r\n  --data-raw ^"^{^\\^"id^\\^":1^}^"`;
    const b = `curl ^"https://shop.example.com/b^"`;
    expect(splitCurlCommands(`${a} &\r\n${b}`)).toEqual([a, b]);
    expect(parseCurl(splitCurlCommands(`${a} &\r\n${b}`)[0]!).data).toBe('{"id":1}');
  });

  it("splits Chrome's Copy all as PowerShell and keeps each request's session with it", () => {
    const a = `$session = New-Object Microsoft.PowerShell.Commands.WebRequestSession\n$session.UserAgent = "Fake; Agent"\nInvoke-WebRequest -UseBasicParsing -Uri "https://shop.example.com/a" \`\n-WebSession $session \`\n-Headers @{\n"accept"="*/*"\n  "x"="1;2"\n}`;
    const b = `Invoke-WebRequest -Uri "https://shop.example.com/b" -Method POST -Body "{\`"a\`":1}"`;
    const pieces = splitCurlCommands(`${a};\n${b}`);
    expect(pieces).toEqual([a, b]);
    expect(parseCurl(pieces[0]!).headers).toMatchObject({ x: "1;2" });
    expect(parseCurl(pieces[1]!).method).toBe("POST");
  });

  it("splits commands joined on one line and drops prompts' and comments' lines between them", () => {
    expect(
      splitCurlCommands(
        `curl https://a.example.com && curl https://b.example.com; curl https://c.example.com`
      )
    ).toEqual([
      "curl https://a.example.com",
      "curl https://b.example.com",
      "curl https://c.example.com",
    ]);
    expect(
      splitCurlCommands(
        `# list\n$ curl https://a.example.com\n\n# create one\n$ curl https://b.example.com -d 'a=1'\n# done`
      )
    ).toEqual(["$ curl https://a.example.com", "$ curl https://b.example.com -d 'a=1'"]);
  });

  it("keeps a missing quote in one command away from the next ones", () => {
    const broken = `curl "https://a.example.com \\\n  -H "Accept: x"`;
    expect(splitCurlCommands(`${broken}\n${B}\n${A}`)).toEqual([broken, B, A]);
    expect(splitCurlCommands(`curl 'https://a.example.com\ncurl 'https://b.example.com'`)).toEqual([
      "curl 'https://a.example.com",
      "curl 'https://b.example.com'",
    ]);
    expect(
      splitCurlCommands(`curl 'https://a.example.com\ncurl -X PUT 'https://b.example.com\n${B}`)
    ).toEqual(["curl 'https://a.example.com", "curl -X PUT 'https://b.example.com", B]);
  });

  it("leaves one command alone, whatever it holds", () => {
    for (const one of [
      `curl https://example.com -d 'run this:\ncurl https://other.example.com'`,
      `curl https://example.com -H 'user-agent: curl/8.0' -d curl`,
      `curl "https://curl.se/docs" -H "x: curl https://y.example.com"`,
      `curl https://a.example.com https://b.example.com`,
      `curl https://example.com -d $'it\\'s\\ncurl https://x.example.com'`,
      `curl https://example.com \\\n  -A curl`,
      "just some text",
      `Here's the call:\ncurl 'https://a.example.com'`,
    ])
      expect(splitCurlCommands(one)).toEqual([one]);
    expect(splitCurlCommands("  \n ")).toEqual([]);
  });

  it("keeps every recorded command whole", () => {
    for (const c of golden as { id: string; curl: string }[])
      if (c.curl.trim()) expect(splitCurlCommands(c.curl), c.id).toEqual([c.curl.trim()]);
  });

  it.each([
    ["me@host:~$ "],
    ["[me@host dir]$ "],
    ["root@box:/etc# "],
    ["# "],
    ["(venv) me@host:~/a-b$ "],
    ["\u276f "],
    ["\u279c  ~ "],
    ["\u279c  shop git:(main) \u2717 "],
    ["C:\\Users\\me>"],
    ["PS C:\\Users\\me> "],
    ["1. "],
    ["- "],
    ["Request: "],
    ['TOKEN="a b" '],
    ["export A=1; "],
    ["sudo -u app "],
    ["timeout 5 "],
  ])("splits commands after %j", (lead) => {
    const a = `${lead}curl https://a.example.com -H 'x: 1'`;
    const b = `${lead}curl https://b.example.com`;
    const pieces = splitCurlCommands(`${a}\n${b}`);
    expect(pieces).toEqual([a, b]);
    expect(pieces.map((p) => parseCurl(p).base_url)).toEqual([
      "https://a.example.com",
      "https://b.example.com",
    ]);
  });

  it("leaves out commented-out commands and the notes between two", () => {
    expect(
      splitCurlCommands(
        `curl https://a.example.com -H 'x: 1'\n#curl https://old.example.com\ncurl https://b.example.com`
      )
    ).toEqual(["curl https://a.example.com -H 'x: 1'", "curl https://b.example.com"]);
    expect(
      splitCurlCommands(
        "```bash\ncurl https://a.example.com\n```\n\nHere's the second:\n```\ncurl https://b.example.com\n```"
      )
    ).toEqual(["curl https://a.example.com", "curl https://b.example.com"]);
  });

  it("keeps a body that quotes a curl command whole", () => {
    const one = `curl https://a.example.com -d 'Run:\ncurl -H '\\''X: 1'\\'' https://b.example.com'`;
    expect(splitCurlCommands(one)).toEqual([one]);
    expect(splitCurlCommands(`${one}\ncurl https://c.example.com`)).toEqual([
      one,
      "curl https://c.example.com",
    ]);
    expect(parseCurl(one).data).toBe("Run:\ncurl -H 'X: 1' https://b.example.com");
  });

  const TWO = "curl https://b.example.com/y\ncurl https://c.example.com/z";
  const urls = (text: string) =>
    splitCurlCommands(text).map((p) => parseCurl(p).base_url + parseCurl(p).endpoint);

  it.each([
    ["TOKEN=$(curl -s https://a.example.com/x -d 'u=1' | jq -r .token)"],
    ['TOKEN="$(curl -s https://a.example.com/x)"'],
    ["docker run --rm curlimages/curl https://a.example.com/x"],
    ["Please run curl https://a.example.com/x"],
    ["if curl -sf https://a.example.com/x; then"],
    ["(curl https://a.example.com/x)"],
    ["curl https://a.example.com/x # curl one"],
    [`echo '{"a":1}' | curl -X POST https://a.example.com/x -d @-`],
    ['export TOKEN="abc" && curl https://a.example.com/x'],
    ['cd "/my dir" && curl https://a.example.com/x'],
    ['set "TOKEN=abc" && curl https://a.example.com/x'],
    ['[ -n "$X" ] && curl https://a.example.com/x'],
    ['docker run -v "$PWD:/w" curlimages/curl https://a.example.com/x'],
    ['if [ "$X" = 1 ]; then curl https://a.example.com/x; fi'],
    ["while ! curl https://a.example.com/x; do"],
    ["`curl https://a.example.com/x`"],
    ["- Create a user: `curl -X POST https://a.example.com/x -d a=1`"],
    ["- run: curl -sf https://a.example.com/x"],
    ["* Create a user: curl https://a.example.com/x"],
    ["TOKEN=abc \\\n  curl https://a.example.com/x"],
    ['docker run --rm \\\n  -v "$PWD:/w" \\\n  curlimages/curl \\\n  https://a.example.com/x'],
    ["R=$(\\\n  curl https://a.example.com/x)"],
    ["$r = curl.exe `\n  -s https://a.example.com/x"],
    ["RUN apt-get install -y curl \\\n  && curl -fsL https://a.example.com/x"],
    ["docker run --rm curlimages/curl:8.1 https://a.example.com/x"],
    ["kubectl run t --image=curlimages/curl -- https://a.example.com/x"],
    ["```curl https://a.example.com/x```"],
    ["`yarn start`\ncurl https://a.example.com/x"],
    ["#1 curl https://a.example.com/x"],
    ["wget -qO- https://q.example.com | curl -d @- https://a.example.com/x"],
    ["\u200bcurl https://a.example.com/x"],
    ["PS C:\\> irm https://a.example.com/x"],
  ])("loses no request to %j above or between two others", (line) => {
    const [a, b, c] = [
      "https://a.example.com/x",
      "https://b.example.com/y",
      "https://c.example.com/z",
    ];
    expect(urls(line)).toEqual([a]);
    expect(urls(`${line}\n${TWO}`)).toEqual([a, b, c]);
    expect(urls(TWO.replace("\n", `\n${line}\n`))).toEqual([b, a, c]);
  });

  it.each([
    ["Run `curl https://a.example.com/x`, then `curl -X DELETE https://b.example.com/y`."],
    ["| `curl https://a.example.com/x` | `curl https://b.example.com/y` |"],
    ["diff <(curl -s https://a.example.com/x) <(curl -s https://b.example.com/y)"],
    ["A=$(curl https://a.example.com/x); B=$(curl https://b.example.com/y)"],
    ["(curl https://a.example.com/x && curl https://b.example.com/y)"],
    ["curl https://a.example.com/x && \\\n  curl https://b.example.com/y"],
  ])("finds both commands of %j", (line) => {
    const both = ["https://a.example.com/x", "https://b.example.com/y"];
    expect(urls(line)).toEqual(both);
    expect(urls(`curl https://c.example.com/z\n${line}`)).toEqual([
      "https://c.example.com/z",
      ...both,
    ]);
  });

  it("reads the arguments of a command above the others, and shows one it cannot read", () => {
    expect(urls(`https://a.example.com/x -H 'a: b'\n${TWO}`)).toHaveLength(3);
    expect(splitCurlCommands(`HOST=https://a.example.com curl $HOST/x\n${TWO}`)).toHaveLength(3);
  });

  it.each([
    ["Here are my curl commands:"],
    ["cURL commands:"],
    ["See https://docs.example.com for more"],
    ['export API="https://a.example.com"'],
    ["---"],
    ["- then this:"],
    ["don't"],
    ["fi"],
    ["Requires curl 7.68 or later."],
    ["Use this curl on example.com:"],
    ["It uses the -X option of curl:"],
    ["* It returns 201"],
    ["Note: curl follows redirects only with -L."],
    ["HTTP POST with curl:"],
  ])("takes the line %j for a note", (line) => {
    expect(splitCurlCommands(`${line}\n${TWO}`)).toEqual(TWO.split("\n"));
    expect(splitCurlCommands(TWO.replace("\n", `\n${line}\n`))).toEqual(TWO.split("\n"));
  });

  it("shows a command inside a string of another program as one it cannot read", () => {
    for (const line of [
      `sh -c "curl https://a.example.com/x"`,
      "ssh box 'curl https://a.example.com/x'",
    ]) {
      const pieces = splitCurlCommands(`${line}\n${TWO}`);
      expect(pieces[0]).toBe(line);
      expect(pieces).toHaveLength(3);
      expect(messageOf(line)).toContain("not curl");
    }
  });

  it("keeps a value that holds a curl line whole when every quote closes", () => {
    for (const one of [
      `curl https://a.example.com -d '{"cmd":"\ncurl -u '"$U"' https://b.example.com"}'`,
      "curl https://a.example.com -d 'x\ncurl '",
      "curl https://a.example.com\n-A curl",
    ])
      expect(splitCurlCommands(one)).toEqual([one]);
  });

  it("ends a Windows value at its quote when it ends in a backslash", () => {
    const one = (host: string) =>
      `curl ^"https://${host}.example.com^" ^\n  -H ^"X-Dir: C:^\\^\\dir^\\^\\^"`;
    expect(splitCurlCommands(`${one("a")}\n${one("b")}`)).toEqual([one("a"), one("b")]);
  });

  it("keeps curl and PowerShell commands of one text apart", () => {
    const pieces = splitCurlCommands(
      `curl https://a.example.com\ncurl https://b.example.com\nInvoke-WebRequest -Uri "https://c.example.com"`
    );
    expect(pieces.map((p) => parseCurl(p).base_url)).toEqual([
      "https://a.example.com",
      "https://b.example.com",
      "https://c.example.com",
    ]);
  });

  it("shows another program's command as one of its own instead of dropping it", () => {
    expect(splitCurlCommands(`wget https://a.example.com\ncurl https://b.example.com`)).toEqual([
      "wget https://a.example.com",
      "curl https://b.example.com",
    ]);
    expect(
      splitCurlCommands(
        `wget https://a.example.com\ncurl https://b.example.com\ncurl https://c.example.com`
      )
    ).toEqual([
      "wget https://a.example.com",
      "curl https://b.example.com",
      "curl https://c.example.com",
    ]);
  });

  it("stays quick on a large body", () => {
    const big = `curl https://example.com -d '${"curl x\n".repeat(200_000)}'`;
    const start = performance.now();
    expect(splitCurlCommands(big)).toHaveLength(1);
    expect(
      splitCurlCommands(
        `curl https://a.example.com${" ".repeat(100_000)}\n${" ".repeat(100_000)}curl https://b.example.com`
      )
    ).toHaveLength(2);
    parseCurl(
      `${Array.from({ length: 200 }, (_, i) => `V${i}=${i}`).join("; ")}; echo go; curl https://a.example.com`
    );
    splitCurlCommands(
      `curl https://a.example.com -d '${"; ".repeat(30_000)}'\ncurl https://b.example.com`
    );
    expect(performance.now() - start).toBeLessThan(1500);
  });
});

describe("what a command may start with", () => {
  it.each([
    "$ curl https://example.com",
    "sudo curl https://example.com",
    "TOKEN=x curl https://example.com",
    "/usr/bin/curl https://example.com",
    `"C:\\Windows\\System32\\curl.exe" https://example.com`,
    "CURL https://example.com",
    "me@host:~$ curl https://example.com",
    "PS C:\\Users\\me> curl.exe https://example.com",
    `TOKEN="abc" curl https://example.com`,
    "env A=b curl https://example.com",
    "docker run --rm curlimages/curl https://example.com",
    "kubectl exec pod-1 -- curl https://example.com",
    "1. curl https://example.com",
    "# Usage: curl https://example.com",
    "REM curl https://example.com",
    "\u200bcurl https://example.com",
    "PS C:\\Users\\me> Invoke-RestMethod https://example.com",
    'export API="https://x.example.com"\ncurl https://example.com',
    "```\ncurl https://example.com\n```",
    "curl\u00a0https://example.com",
    "https://example.com -H 'a: b'",
    "-X GET https://example.com",
    "example.com/path",
    "# Get it\ncurl https://example.com",
    "Get it:\ncurl https://example.com",
    `Here's the call:\ncurl 'https://example.com'`,
  ])("reads %s", (command) => {
    expect(parseCurl(command).base_url).toMatch(/^https?:\/\/example\.com$/);
  });

  it.each([
    ["wget https://example.com", "wget"],
    ["wget.exe https://example.com", "wget.exe"],
    ["http POST https://example.com a=1", "http"],
    ["wget https://a.example.com\ncurl https://example.com", "wget"],
    ["fetch('https://example.com')", "fetch"],
  ])("turns away %s and says why", (command, word) => {
    expect(messageOf(command)).toBe(
      `This starts with "${word}", not curl. Paste a command that starts with curl.`
    );
    expect(commandText(command)).toBeNull();
  });
});

it("never names what stands before a secret", () => {
  const message = messageOf("API_TOKEN=fake-token-1 foo https://example.com");
  expect(message).toBe("This is not a cURL command. Paste a command that starts with curl.");
});

describe("a missing quote", () => {
  const tail = "is opened but never closed. Add the missing quote and parse again.";
  it.each([
    [`curl "https://example.com -H "Accept: x"`, `A double quote (") after curl ${tail}`],
    [`curl 'https://example.com`, `A single quote (') after curl ${tail}`],
    [
      `curl -X POST "https://example.com" \\\n  -H "Accept: x \\\n  -d '{"a":1}'`,
      `A double quote (") on line 2 after -H ${tail}`,
    ],
    [
      `curl -X POST "https://example.com" \\\n  -H "Accept: x" \\\n  -d '{"a":1}`,
      `A single quote (') on line 3 after -d ${tail}`,
    ],
    [
      `curl ^"https://example.com^" ^\r\n  -H ^"Accept: x`,
      `A double quote (") on line 2 after -H ${tail}`,
    ],
    [`Invoke-WebRequest -Uri "https://example.com`, `A double quote (") after -Uri ${tail}`],
  ])("in %j is pointed out", (command, message) => {
    expect(messageOf(command)).toBe(message);
  });

  it("never repeats the value, which can be a secret", () => {
    expect(
      messageOf(`curl https://example.com -H "Authorization: Bearer fake-token-1`)
    ).not.toContain("fake-token-1");
  });
});
