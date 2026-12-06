// Lightweight gate: keeps the note off the prerendered page and away from casual visitors.
// The answer is stored only as a SHA-256 hash of the normalised text.
const ANSWER_SHA256 = "c685a2c9bab235ccdd2ab0ea92281a521c8aaf37895493d080070ea00fc7f5d7";
const STORAGE_KEY = "dad-note-unlocked";

const listeners = new Set<() => void>();
let memoryUnlocked = false;

export function normaliseAnswer(value: string): string {
  return value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

export async function checkAnswer(value: string): Promise<boolean> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(normaliseAnswer(value)));
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return hex === ANSWER_SHA256;
}

export function subscribeUnlock(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function isUnlocked(): boolean {
  if (memoryUnlocked) return true;
  try {
    return sessionStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function unlock() {
  memoryUnlocked = true;
  try {
    sessionStorage.setItem(STORAGE_KEY, "1");
  } catch {
    // Storage can be blocked (private mode); the in-memory flag still unlocks this visit.
  }
  listeners.forEach((listener) => listener());
}
