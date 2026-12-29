/** Paths into an answer, as people write them. */

/** data.items[0].id, /data/items/0/id and $.data.items[0].id all mean the same field. */
export function readPath(text: string): string {
  const plain = text.trim().replace(/^\$\.?/, "");
  if (plain === "" || plain.startsWith("/")) return plain;
  return `/${plain
    .replace(/\[(\d+)\]/g, ".$1")
    .replace(/^\./, "")
    .split(".")
    .map((p) => p.replace(/~/g, "~0").replace(/\//g, "~1"))
    .join("/")}`;
}

/** The pointer as it is typed: data.items[0].id. */
export const showPath = (pointer: string): string =>
  pointer
    .split("/")
    .slice(1)
    .map((p) => p.replace(/~1/g, "/").replace(/~0/g, "~"))
    .map((p, i) => (/^\d+$/.test(p) ? `[${p}]` : i ? `.${p}` : p))
    .join("");
