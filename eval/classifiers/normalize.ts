// Light text normalisation and edit distance shared by the deterministic baselines.

/** Lowercase, trim, collapse spaces, strip surrounding punctuation. No article or plural handling. */
export function lightNormalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/[.,!?;:"()\[\]…]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Classic Levenshtein distance (insert/delete/substitute, cost 1). */
export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  let prev = new Array<number>(b.length + 1);
  let cur = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const sub = prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1);
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, sub);
    }
    [prev, cur] = [cur, prev];
  }
  return prev[b.length];
}

/** Levenshtein distance divided by the longer string's length (0 = identical, 1 = nothing shared). */
export function normalizedLevenshtein(a: string, b: string): number {
  const m = Math.max(a.length, b.length);
  return m === 0 ? 0 : levenshtein(a, b) / m;
}
