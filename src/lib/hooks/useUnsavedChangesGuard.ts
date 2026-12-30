import { useCallback, useEffect } from "react";
import { useBlocker } from "react-router-dom";

/**
 * Guards unsaved edits. While `isDirty`:
 *  - closing/reloading the tab triggers the browser's native "leave site?" prompt, and
 *  - in-app navigation to another path (links, Back, browser back/forward) is blocked until
 *    the caller chooses `leave` or `stay`.
 * While clean, neither guard is active. Requires a data router (`RouterProvider`).
 * `settle` can save the edits at that moment; when it says they are safe, nobody is asked.
 */
export function useUnsavedChangesGuard(isDirty: boolean, settle?: (here?: boolean) => boolean) {
  useEffect(() => {
    if (!isDirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      if (settle?.()) return;
      e.preventDefault();
      e.returnValue = ""; // legacy browsers only show the prompt when this is set
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [isDirty, settle]);

  // Same-path navigations (e.g. a search/hash or location-state change) are not "leaving".
  const shouldBlock = useCallback(
    ({
      currentLocation,
      nextLocation,
      historyAction,
    }: {
      currentLocation: { pathname: string };
      nextLocation: { pathname: string };
      historyAction: string;
    }) => {
      if (currentLocation.pathname === nextLocation.pathname) return false;
      // Also when nothing is unsaved: an undone change may still have to reach the copy. After Back or Forward the
      // history is at the next page already.
      const safe = settle?.(historyAction !== "POP");
      return isDirty && !safe;
    },
    [isDirty, settle],
  );
  const blocker = useBlocker(shouldBlock);

  const isBlocked = blocker.state === "blocked";
  const stay = useCallback(() => {
    if (blocker.state === "blocked") blocker.reset();
  }, [blocker]);
  const leave = useCallback(() => {
    if (blocker.state === "blocked") blocker.proceed();
  }, [blocker]);

  return { isBlocked, stay, leave };
}
