// Seals the /dad birthday note so only someone who knows the gate answer can read it.
//
// Re-seal after editing the note:
//   1. Edit app/dad/note.local.json ({ heading, paragraphs[], signature }). It is gitignored.
//      No local copy? `node scripts/seal-dad-note.mjs --unseal` writes it from the sealed file.
//   2. Run `node scripts/seal-dad-note.mjs` and type the answer at the prompt
//      (or set DAD_GATE_ANSWER in your shell). Never put the answer in a file in the repo.
//   3. Commit only app/dad/note.sealed.json.
//
// The answer must open the current sealed note, so a typo can't lock the page; pass --rekey
// to seal under a different answer on purpose. Each run uses a fresh random salt and IV.
// Format: PBKDF2-HMAC-SHA256(normalised answer) -> 256-bit key -> AES-256-GCM, tag appended.
import { createCipheriv, createDecipheriv, pbkdf2Sync, randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";

const ITERATIONS = 600_000;
const plainPath = new URL("../app/dad/note.local.json", import.meta.url);
const sealedPath = new URL("../app/dad/note.sealed.json", import.meta.url);
const args = new Set(process.argv.slice(2));

// Must match normaliseAnswer in app/dad/gate.ts.
const normalise = (value) => value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const deriveKey = (answer, salt, iterations) => pbkdf2Sync(normalise(answer), salt, iterations, 32, "sha256");

function askHidden(question) {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (text) => { if (text.startsWith(question)) process.stdout.write(question); };
    rl.question(question, (answer) => { rl.close(); process.stdout.write("\n"); resolve(answer); });
  });
}

function open(sealed, answer) {
  const data = Buffer.from(sealed.ciphertext, "base64");
  const key = deriveKey(answer, Buffer.from(sealed.salt, "base64"), sealed.iterations);
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(sealed.iv, "base64"));
  decipher.setAuthTag(data.subarray(-16));
  return Buffer.concat([decipher.update(data.subarray(0, -16)), decipher.final()]).toString("utf8");
}

function validNote(note) {
  return typeof note?.heading === "string" && typeof note.signature === "string"
    && Array.isArray(note.paragraphs) && note.paragraphs.every((paragraph) => typeof paragraph === "string");
}

const answer = process.env.DAD_GATE_ANSWER ?? await askHidden("Gate answer: ");
if (!normalise(answer)) throw new Error("The answer is empty after normalising.");

const current = existsSync(sealedPath) ? JSON.parse(readFileSync(sealedPath, "utf8")) : null;
let currentText = null;
if (current) {
  try {
    currentText = open(current, answer);
  } catch {
    if (!args.has("--rekey")) {
      console.error("That answer doesn't open the current sealed note. Check it, or pass --rekey to change the answer.");
      process.exit(1);
    }
  }
}

if (args.has("--unseal")) {
  if (!currentText) throw new Error("Nothing to unseal.");
  writeFileSync(plainPath, `${JSON.stringify(JSON.parse(currentText), null, 2)}\n`);
  console.log("Wrote app/dad/note.local.json (gitignored).");
  process.exit(0);
}

const note = JSON.parse(readFileSync(plainPath, "utf8"));
if (!validNote(note)) throw new Error("note.local.json needs { heading, paragraphs: string[], signature }.");

const salt = randomBytes(16);
const iv = randomBytes(12);
const cipher = createCipheriv("aes-256-gcm", deriveKey(answer, salt, ITERATIONS), iv);
const ciphertext = Buffer.concat([cipher.update(JSON.stringify(note), "utf8"), cipher.final(), cipher.getAuthTag()]);
const sealed = {
  kdf: "PBKDF2-HMAC-SHA256",
  iterations: ITERATIONS,
  salt: salt.toString("base64"),
  cipher: "AES-256-GCM",
  iv: iv.toString("base64"),
  ciphertext: ciphertext.toString("base64"),
};
if (open(sealed, answer) !== JSON.stringify(note)) throw new Error("Round trip failed; nothing written.");
writeFileSync(sealedPath, `${JSON.stringify(sealed, null, 2)}\n`);
console.log(`Sealed app/dad/note.sealed.json (${ITERATIONS} PBKDF2 iterations).`);
