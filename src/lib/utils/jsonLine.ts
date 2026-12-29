/** The line where a text stops being JSON. */
export function badLine(text: string): number {
  let i = 0;
  const token =
    /\s*(?:"(?:[^"\\\n\r\t]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)/y;
  const take = (sign: string): boolean => {
    while (/\s/.test(text[i] ?? "")) i++;
    if (text[i] !== sign) return false;
    i++;
    return true;
  };
  const plain = (): boolean => {
    token.lastIndex = i;
    if (!token.test(text)) return false;
    i = token.lastIndex;
    return true;
  };
  const list = (end: string, entry: () => boolean): boolean => {
    if (take(end)) return true;
    do if (!entry()) return false;
    while (take(","));
    return take(end);
  };
  const value = (): boolean =>
    take("{")
      ? list("}", () => plain() && take(":") && value())
      : take("[")
        ? list("]", value)
        : plain();
  value();
  while (/\s/.test(text[i] ?? "")) i++;
  return text.slice(0, i).split("\n").length;
}
