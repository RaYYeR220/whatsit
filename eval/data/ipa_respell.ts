// Fixed rule table that respells MAPPD's IPA (used for non-word productions, which have no
// spelling in the dataset) into plain English-like letters, the way a speech-to-text system
// might write a non-word. Deterministic; the same input always gives the same spelling.
//
//   kænət -> kanet     flaɪs -> flys     bir -> beer     tʃerz -> chairz     hopənz -> hoapenz

const MULTI: [string, string][] = [
  ["tʃ", "ch"],
  ["dʒ", "j"],
  ["aʊ", "ow"],
  ["ɔɪ", "oy"],
  ["ər", "er"],
  ["ɔr", "or"],
  ["ɑr", "ar"],
  ["ɛr", "air"],
  ["er", "air"],
  ["ʊr", "oor"],
];

const SINGLE: Record<string, string> = {
  æ: "a",
  ɑ: "o",
  ɔ: "aw",
  ʌ: "u",
  ɛ: "e",
  ɪ: "i",
  i: "ee",
  u: "oo",
  ʊ: "oo",
  e: "ay",
  ʃ: "sh",
  ʒ: "zh",
  θ: "th",
  ɵ: "th",
  ð: "th",
  ŋ: "ng",
  ɡ: "g",
  ɾ: "t",
  j: "y",
  c: "k",
};

const VOWEL_IPA = new Set([..."aæɑɔʌɛɪiuʊeoə"]);

export function respellIpa(ipaIn: string): string {
  // Drop diacritics, stress/length marks, brackets and glottal stops; keep the first alternative.
  let ipa = ipaIn.normalize("NFD").replace(/[̀-ͯ]/g, "");
  ipa = ipa.split("/")[0].replace(/[\[\]ˈˌːʔ]/g, "").trim();
  let out = "";
  for (let i = 0; i < ipa.length; ) {
    const atEnd = (k: number) => i + k >= ipa.length || ipa[i + k] === " ";
    const multi = MULTI.find(([k]) => ipa.startsWith(k, i));
    if (multi) {
      out += multi[1];
      i += multi[0].length;
      continue;
    }
    if (ipa.startsWith("aɪ", i)) {
      // "y" between consonants reads naturally (flys, tryng, typerer); "i" at a word start or before a vowel.
      const prevIsConsonant = out.length > 0 && /[bcdfghjklmnpqrstvwxz]$/.test(out);
      const nextIsVowel = i + 2 < ipa.length && VOWEL_IPA.has(ipa[i + 2]);
      out += prevIsConsonant && !nextIsVowel ? "y" : "i";
      i += 2;
      continue;
    }
    const c = ipa[i];
    if (c === "ə") out += atEnd(1) ? "a" : "e";
    else if (c === "o") out += atEnd(1) ? "o" : "oa";
    else if (c === "ɑ" && atEnd(1)) out += "ah";
    else if (SINGLE[c] !== undefined) out += SINGLE[c];
    else out += c;
    i += 1;
  }
  return out.replace(/\s+/g, " ").trim().toLowerCase();
}
