// The birthday note ships only as AES-256-GCM ciphertext (note.sealed.json). The key is derived
// from the normalised answer with PBKDF2-HMAC-SHA256, so neither the answer nor a hash of it is
// stored anywhere: a wrong answer simply fails the GCM tag check.
// To change the note: edit app/dad/note.local.json (gitignored) and run
// `node scripts/seal-dad-note.mjs` (see the script header).
import sealed from "./note.sealed.json";

export type DadNote = { heading: string; paragraphs: string[]; signature: string };

const STORAGE_KEY = "dad-note-key";

const listeners = new Set<() => void>();
let note: DadNote | null = null;
let memoryKey: string | null = null;
let pendingKey: string | null = null;
let restoring = false;

export function normaliseAnswer(value: string): string {
  return value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

const fromBase64 = (value: string) => Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));

async function deriveKey(answer: string): Promise<Uint8Array<ArrayBuffer>> {
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(normaliseAnswer(answer)), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: fromBase64(sealed.salt), iterations: sealed.iterations },
    material,
    256,
  );
  return new Uint8Array(bits);
}

async function openNote(rawKey: Uint8Array<ArrayBuffer>): Promise<DadNote> {
  const key = await crypto.subtle.importKey("raw", rawKey, "AES-GCM", false, ["decrypt"]);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(sealed.iv) }, key, fromBase64(sealed.ciphertext));
  return JSON.parse(new TextDecoder().decode(plain)) as DadNote;
}

function publish(opened: DadNote) {
  note = opened;
  listeners.forEach((listener) => listener());
}

/** Returns the note when the answer decrypts it, or null when the GCM tag check fails. */
export async function checkAnswer(value: string): Promise<DadNote | null> {
  const rawKey = await deriveKey(value);
  try {
    const opened = await openNote(rawKey);
    pendingKey = toBase64(rawKey);
    return opened;
  } catch {
    return null;
  }
}

/** Shows an opened note and keeps its derived key (never the answer) for this session. */
export function unlock(opened: DadNote) {
  memoryKey = pendingKey;
  try {
    if (memoryKey) sessionStorage.setItem(STORAGE_KEY, memoryKey);
  } catch {
    // Storage can be blocked (private mode); the in-memory key still unlocks this visit.
  }
  publish(opened);
}

function storedKey(): string | null {
  if (memoryKey) return memoryKey;
  try {
    return sessionStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

/** Re-opens the note from this session's stored key, without asking again. */
async function restore() {
  if (note || restoring) return;
  const key = storedKey();
  if (key === null) return;
  restoring = true;
  try {
    note = await openNote(fromBase64(key));
  } catch {
    memoryKey = null;
    try { sessionStorage.removeItem(STORAGE_KEY); } catch { /* blocked storage: nothing to clear */ }
  } finally {
    restoring = false;
    listeners.forEach((listener) => listener());
  }
}

export function subscribeUnlock(listener: () => void) {
  listeners.add(listener);
  void restore();
  return () => { listeners.delete(listener); };
}

export type GateState = DadNote | "locked" | "restoring";

/** The opened note, "restoring" while a session key is being checked, or "locked". */
export function gateState(): GateState {
  if (note) return note;
  return restoring ? "restoring" : "locked";
}
