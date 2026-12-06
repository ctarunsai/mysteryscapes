/**
 * Family-safe text: a small, conservative profanity + personal-info filter used by the server for chat and names
 * (clients mirror it only for instant feedback). No dependencies, so any module can import it.
 * Matching is on normalised whole words (leetspeak, repeats and spaced-out letters folded), so "class" or
 * "Scunthorpe" stay clean. Game codes are short (4 digits), so only 9+ digit runs count as phone numbers.
 */
const BAD_WORDS = [
  // English
  "fuck", "fucker", "fucking", "fuckin", "fck", "fuk", "fking", "motherfucker", "wtf", "stfu",
  "shit", "shitty", "bullshit", "bitch", "bitches", "bastard", "asshole", "ass", "arse", "arsehole", "dick", "dickhead",
  "cock", "cunt", "pussy", "slut", "whore", "fag", "faggot", "nigger", "nigga", "retard", "retarded", "wank", "wanker",
  "twat", "bollocks", "porn", "sex", "sexy", "nude", "nudes", "rape", "kys", "kill yourself", "dumbass", "jackass",
  // Hindi / Hinglish
  "chutiya", "chutiye", "madarchod", "bhenchod", "behenchod", "bsdk", "bhosdike", "gaandu", "gandu", "randi",
  "lund", "lavda", "lauda", "loda", "harami", "kamina",
  // Telugu (romanised)
  "lanja", "lanjakoduku", "dengu", "dengey", "pooku", "puku", "modda", "sulli",
];
const BAD = new Set(BAD_WORDS.filter((w) => !w.includes(" ")));
const BAD_PHRASES = BAD_WORDS.filter((w) => w.includes(" "));
/** Prefixes that are never innocent at the start of a word. */
const BAD_PREFIX = ["fuck", "fuk", "shit", "bitch", "cunt", "nigg", "fagg", "motherf", "chutiy", "madarch", "bhench", "behench", "bhosd", "lanjak"];

const LEET: Record<string, string> = { "0": "o", "1": "i", "!": "i", "3": "e", "4": "a", "@": "a", "5": "s", "$": "s", "7": "t", "+": "t", "8": "b" };

/** lower-case, leet folded, letters repeated 3+ times collapsed ("shiiiit" -> "shit"). */
export function normalizeWord(w: string): string {
  return w
    .toLowerCase()
    .split("")
    .map((c) => LEET[c] ?? c)
    .join("")
    .replace(/[^a-z]/g, "")
    .replace(/(.)\1{2,}/g, "$1$1");
}

function isBadWord(raw: string): boolean {
  const w = normalizeWord(raw);
  if (!w) return false;
  if (BAD.has(w) || BAD.has(w.replace(/(.)\1/g, "$1"))) return true;
  return BAD_PREFIX.some((p) => w.startsWith(p));
}

const URL_RE = /\b(?:https?:\/\/|www\.)\S+|\b[a-z0-9-]+\.(?:com|net|org|in|io|gg|me|co|xyz|app|link|ly)\b(?:\/\S*)?/gi;
const EMAIL_RE = /[\w.+-]+@[\w-]+\.[\w.-]+/g;
const PHONE_RE = /(?:\+?\d[\s\-().]*){9,}/g;
const HANDLE_RE = /(^|\s)@[A-Za-z0-9_.]{3,}/g;

export interface FilterResult {
  text: string;
  /** true when anything was masked */
  flagged: boolean;
  reasons: ("profanity" | "contact")[];
}

/** Mask profanity with ★ and remove links, emails, phone numbers and social handles. */
export function filterText(input: string): FilterResult {
  let text = String(input ?? "");
  const reasons = new Set<"profanity" | "contact">();
  const contact = (re: RegExp, keepLead = false) => {
    text = text.replace(re, (m, lead) => {
      reasons.add("contact");
      return `${keepLead && typeof lead === "string" ? lead : ""}[removed]`;
    });
  };
  contact(EMAIL_RE);
  contact(URL_RE);
  contact(PHONE_RE);
  contact(HANDLE_RE, true);
  // phrases (on a normalised copy)
  for (const ph of BAD_PHRASES) {
    const re = new RegExp(ph.split(" ").join("[\\s._-]*"), "gi");
    text = text.replace(re, (m) => {
      reasons.add("profanity");
      return "★".repeat(m.length);
    });
  }
  // whole words
  text = text.replace(/[A-Za-z0-9@$!+]+/g, (w) => {
    if (/^\d+$/.test(w)) return w; // codes stay as typed
    if (isBadWord(w)) {
      reasons.add("profanity");
      return "★".repeat(w.length);
    }
    return w;
  });
  // spaced-out letters: "f u c k", "s.h.i.t"
  text = text.replace(/\b(?:[A-Za-z][\s._*-]){2,}[A-Za-z]\b/g, (m) => {
    const joined = m.replace(/[\s._*-]/g, "");
    if (isBadWord(joined)) {
      reasons.add("profanity");
      return "★".repeat(m.length);
    }
    return m;
  });
  return { text, flagged: reasons.size > 0, reasons: [...reasons] };
}

export function isCleanName(name: string): boolean {
  return !filterText(name).flagged;
}
