/**
 * Whether the person is on an Apple keyboard, where shortcuts use ⌘ (Command) instead of Ctrl.
 * Reads `navigator.userAgentData.platform` where the browser has it (Chromium), then the older
 * `navigator.platform`, then the user agent. Anything unknown counts as not Apple, so Windows,
 * Linux, ChromeOS and Android all get Ctrl.
 */
export function isApplePlatform(nav: Navigator | undefined = globalThis.navigator): boolean {
  if (!nav) return false;
  const hinted = (nav as Navigator & { userAgentData?: { platform?: string } }).userAgentData
    ?.platform;
  const platform = hinted || nav.platform || nav.userAgent || "";
  return /mac|iphone|ipad|ipod/i.test(platform);
}

/** The modifier key's label and spoken name for this keyboard. */
export function modifierKey(nav?: Navigator): { label: string; name: string } {
  return isApplePlatform(nav)
    ? { label: "⌘", name: "Command" }
    : { label: "Ctrl", name: "Control" };
}
