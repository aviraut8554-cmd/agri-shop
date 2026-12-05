// Search helpers for the counter: match English and Devanagari spellings of
// the same word ("dap" finds "डीएपी", "soybean" finds "सोयाबीन") and phone
// numbers by any part of the digits.

const DEV: Record<string, string> = {
  अ: "a", आ: "a", इ: "i", ई: "i", उ: "u", ऊ: "u", ए: "e", ऐ: "ai", ओ: "o", औ: "au", ऋ: "ri", ऍ: "e", ऑ: "o",
  "ा": "a", "ि": "i", "ी": "i", "ु": "u", "ू": "u", "े": "e", "ै": "ai", "ो": "o", "ौ": "au", "ृ": "ri", "ॅ": "e", "ॉ": "o",
  "ं": "n", "ँ": "n", "ः": "h", "्": "", "़": "",
  क: "k", ख: "kh", ग: "g", घ: "gh", ङ: "n", च: "ch", छ: "chh", ज: "j", झ: "jh", ञ: "n",
  ट: "t", ठ: "th", ड: "d", ढ: "dh", ण: "n", त: "t", थ: "th", द: "d", ध: "dh", न: "n",
  प: "p", फ: "ph", ब: "b", भ: "bh", म: "m", य: "y", र: "r", ल: "l", ळ: "l", व: "v",
  श: "sh", ष: "sh", स: "s", ह: "h", क्ष: "ksh", ज्ञ: "gy",
  "०": "0", "१": "1", "२": "2", "३": "3", "४": "4", "५": "5", "६": "6", "७": "7", "८": "8", "९": "9",
};

/** Devanagari to rough Latin letters. Other characters are kept. */
export function toLatin(s: string): string {
  let out = "";
  for (const ch of s) out += DEV[ch] ?? ch;
  return out;
}

/** Consonant skeleton used for sound-alike matching. */
export function skeleton(s: string): string {
  let x = toLatin(s.toLowerCase());
  x = x
    .replace(/ph/g, "f")
    .replace(/sh|ch/g, "s")
    .replace(/kh|q/g, "k")
    .replace(/gh/g, "g")
    .replace(/th/g, "t")
    .replace(/dh/g, "d")
    .replace(/bh/g, "b")
    .replace(/w/g, "v")
    .replace(/z/g, "j")
    .replace(/x/g, "ks")
    .replace(/c/g, "k")
    .replace(/h/g, "")
    .replace(/[aeiouy]/g, "")
    .replace(/[^a-z0-9]/g, "");
  return x.replace(/(.)\1+/g, "$1");
}

const digits = (s: string) => s.replace(/\D/g, "");

/**
 * Score how well `query` matches any of `fields`: 2 = every word found as
 * typed, 1 = sounds alike (or phone digits match), 0 = no match.
 */
export function matchScore(query: string, fields: string[], phone = ""): number {
  const q = query.trim().toLowerCase();
  if (!q) return 2;
  const words = q.split(/\s+/);
  const lower = fields.map((f) => (f || "").toLowerCase());
  if (words.every((w) => lower.some((f) => f.includes(w)))) return 2;
  const qd = digits(q);
  if (phone && qd.length >= 3 && qd.length === q.replace(/[\s+-]/g, "").length && digits(phone).includes(qd)) return 1;
  const skels = fields.map(skeleton);
  const ok = words.every((w) => {
    const sw = skeleton(w);
    return sw.length >= 2 && skels.some((f) => f.includes(sw));
  });
  return ok ? 1 : 0;
}
