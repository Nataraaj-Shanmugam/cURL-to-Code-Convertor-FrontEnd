import { useEffect, useState } from "react";

/** True while `query` matches; false where the browser has no matchMedia. */
export function useMediaQuery(query: string): boolean {
  const read = () =>
    typeof window.matchMedia === "function" ? window.matchMedia(query).matches : false;
  const [matches, setMatches] = useState(read);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const list = window.matchMedia(query);
    const update = () => setMatches(list.matches);
    update();
    list.addEventListener?.("change", update);
    return () => list.removeEventListener?.("change", update);
  }, [query]);
  return matches;
}

/** The width from which the editor and the live code sit side by side. */
export const SPLIT_PANE_QUERY = "(min-width: 1024px)";
