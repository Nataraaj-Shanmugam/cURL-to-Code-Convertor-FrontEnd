import { describe, it, expect, vi, afterEach } from "vitest";
import { buildZip, downloadZip } from "@/lib/utils/zip";

/** Reads a stored (uncompressed) zip back into name → text, checking each entry's CRC-32 field exists. */
function readZip(bytes: Uint8Array): Record<string, string> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder();
  const end = bytes.length - 22;
  expect(view.getUint32(end, true)).toBe(0x06054b50);
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const out: Record<string, string> = {};
  for (let i = 0; i < count; i++) {
    expect(view.getUint32(at, true)).toBe(0x02014b50);
    const size = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const localAt = view.getUint32(at + 42, true);
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    const localNameLength = view.getUint16(localAt + 26, true);
    const dataAt = localAt + 30 + localNameLength;
    out[name] = decoder.decode(bytes.subarray(dataAt, dataAt + size));
    at += 46 + nameLength;
  }
  return out;
}

describe("buildZip", () => {
  it("stores every file, UTF-8 included, and reads back unchanged", () => {
    const bytes = buildZip(
      [
        { name: "GetUsersTest.java", content: "public class GetUsersTest {}\n" },
        { name: "notes/readme.txt", content: "café 漢字" },
      ],
      new Date(2026, 11, 19, 10, 30, 0)
    );
    expect(readZip(bytes)).toEqual({
      "GetUsersTest.java": "public class GetUsersTest {}\n",
      "notes/readme.txt": "café 漢字",
    });
  });

  it("computes the standard CRC-32", () => {
    const bytes = buildZip([{ name: "a.txt", content: "123456789" }]);
    expect(new DataView(bytes.buffer).getUint32(14, true)).toBe(0xcbf43926);
  });

  it("keeps two files with one name apart", () => {
    const files = readZip(
      buildZip([
        { name: "pom.xml", content: "1" },
        { name: "pom.xml", content: "2" },
        { name: ".env", content: "3" },
        { name: ".env", content: "4" },
      ])
    );
    expect(Object.keys(files)).toEqual(["pom.xml", "pom (2).xml", ".env", ".env (2)"]);
  });

  it("treats names that differ only in case as the same, for Windows and macOS", () => {
    const files = readZip(
      buildZip([
        { name: "Pom.xml", content: "1" },
        { name: "pom.xml", content: "2" },
      ])
    );
    expect(Object.keys(files)).toEqual(["Pom.xml", "pom (2).xml"]);
  });

  it("writes an empty archive", () => {
    expect(readZip(buildZip([]))).toEqual({});
  });
});

describe("downloadZip", () => {
  afterEach(() => vi.restoreAllMocks());

  it("saves one .zip download", () => {
    const createUrl = vi.fn(() => "blob:zip");
    const revoke = vi.fn();
    Object.assign(URL, { createObjectURL: createUrl, revokeObjectURL: revoke });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    vi.useFakeTimers();
    downloadZip("BatchApiTest", [{ name: "a.txt", content: "x" }]);
    const anchor = click.mock.contexts[0] as HTMLAnchorElement;
    expect(anchor.download).toBe("BatchApiTest.zip");
    expect((createUrl.mock.calls[0] as unknown as [Blob])[0].type).toBe("application/zip");
    vi.runAllTimers();
    expect(revoke).toHaveBeenCalledWith("blob:zip");
    vi.useRealTimers();
  });
});
