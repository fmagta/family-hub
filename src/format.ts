// Text formatting for chat replies. Replies are sent as plain text, so nothing here is interpreted as markup.

export function money(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`;
  }
}

export function truncate(s: string, n: number): string {
  return s.length <= n ? s : s.slice(0, n - 1) + '…';
}

export function bullets(lines: string[]): string {
  return lines.map((l) => `• ${l}`).join('\n');
}

const STOP = new Set(['the', 'a', 'an', 'my', 'our', 'it', 'to', 'of', 'for', 'and', 'with', 'on', 'at', 'in', 'is', 'that', 'this']);
const tokens = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const same = (a: string, b: string) => a === b || a === `${b}s` || b === `${a}s` || a === `${b}es` || b === `${a}es`;

/** Whole-word, case-insensitive "all words appear" match (plurals allowed), used to find a todo/event/grocery. */
export function wordsMatch(haystack: string, needle: string): boolean {
  const h = tokens(haystack);
  const words = tokens(needle).filter((w) => !STOP.has(w));
  return words.length > 0 && words.every((w) => h.some((t) => same(t, w)));
}
