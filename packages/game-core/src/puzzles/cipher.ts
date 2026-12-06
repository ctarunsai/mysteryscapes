import type { Fact, InputSpec } from "../types";
import { pick } from "../rng";
import type { PuzzleTemplate } from "./template";
import { manyCandidates } from "./template";

const A = 65;

export function vigenereEncrypt(plain: string, key: string): string {
  return plain
    .split("")
    .map((c, i) => String.fromCharCode(((c.charCodeAt(0) - A + (key.charCodeAt(i % key.length) - A)) % 26) + A))
    .join("");
}

export function vigenereDecrypt(cipher: string, key: string): string {
  const k = key.toUpperCase().replace(/[^A-Z]/g, "");
  if (!k) return cipher.toUpperCase();
  return cipher
    .toUpperCase()
    .replace(/[^A-Z]/g, "")
    .split("")
    .map((c, i) => String.fromCharCode(((c.charCodeAt(0) - A - (k.charCodeAt(i % k.length) - A) + 26 * 2) % 26) + A))
    .join("");
}

export const cipherPuzzle: PuzzleTemplate = {
  kind: "cipher",
  build(rng, room) {
    const skin = room.skin.cipher;
    const word = pick(skin.words, rng);
    let key = pick(skin.keys, rng);
    // Avoid degenerate keys that leave the word readable (all-'A' shifts).
    if (/^A+$/.test(key)) key = "KEY";
    const ciphertext = vigenereEncrypt(word, key);
    return {
      title: skin.title,
      prompt: skin.prompt,
      input: { type: "word", length: word.length },
      answer: word,
      facts: [
        { k: "ciphertext", text: ciphertext },
        { k: "cipher_key", key },
      ],
      method: "Shift each letter of the message BACK by its key letter (A=0, B=1, …), repeating the key word. The decoder on the device can do the maths once you share both parts.",
    };
  },
  candidates(input: InputSpec, facts: Fact[], cap: number) {
    const ct = facts.find((f) => f.k === "ciphertext");
    const key = facts.find((f) => f.k === "cipher_key");
    if (ct?.k === "ciphertext" && key?.k === "cipher_key") return [vigenereDecrypt(ct.text, key.key)];
    void input;
    return manyCandidates(cap); // 26^keyLen or 26^wordLen possibilities
  },
  describe(fact) {
    if (fact.k === "ciphertext") return `An intercepted message reads: ${fact.text}`;
    if (fact.k === "cipher_key") return `The decoder key word is ${fact.key}.`;
    return "";
  },
};
