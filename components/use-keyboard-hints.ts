import { useSyncExternalStore } from "react";

const touchQuery = "(hover: none) and (pointer: coarse)";
const appleShortcut = { text: "⌘K", aria: "Meta+K" };
const controlShortcut = { text: "Ctrl K", aria: "Control+K" };

function subscribe(notify: () => void) {
  const media = window.matchMedia(touchQuery);
  media.addEventListener("change", notify);
  return () => media.removeEventListener("change", notify);
}

function getSnapshot() {
  if (window.matchMedia(touchQuery).matches) return null;
  const data = "userAgentData" in navigator ? navigator.userAgentData : undefined;
  const platform = data && typeof data === "object" && "platform" in data && typeof data.platform === "string"
    ? data.platform
    : "";
  return /Mac|iPhone|iPad|iPod/i.test(platform || navigator.platform || navigator.userAgent)
    ? appleShortcut
    : controlShortcut;
}

const getServerSnapshot = () => null;

export function useKeyboardHints() {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
