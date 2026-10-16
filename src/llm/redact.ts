// Removes personal details before text leaves Google for an AI provider.
// Names become P1, P2, ... and are mapped back in the AI's answer, so records still read naturally.

export interface Redaction {
  text: string;
  /** Placeholder -> original, e.g. { P1: 'Alex' } */
  names: Record<string, string>;
}

const RULES: [RegExp, string][] = [
  [/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[EMAIL]'],
  [/https?:\/\/\S+/gi, '[LINK]'],
  // IBAN
  [/\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){3,7}(?:\s?[A-Z0-9]{1,4})?\b/g, '[ACCOUNT]'],
  // Card numbers: 13-19 digits, optionally grouped by spaces or dashes
  [/\b(?:\d[ -]?){12,18}\d\b/g, '[CARD]'],
  // Phone numbers: +country or 10+ digits with separators
  [/(?:\+\d{1,3}[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/g, '[PHONE]'],
  [/\+\d[\d\s.-]{7,}\d/g, '[PHONE]'],
  // Long digit runs: account, routing, policy, SSN-like numbers
  [/\b\d{3}-\d{2}-\d{4}\b/g, '[ID]'],
  [/\b\d{8,}\b/g, '[NUMBER]'],
  // Street addresses: "123 Main St", "4500 NE 8th Avenue"
  [/\b\d{1,6}\s+(?:[NSEW]{1,2}\s+)?(?:[A-Za-z0-9.]+\s+){1,4}(?:st|street|ave|avenue|rd|road|blvd|boulevard|dr|drive|ln|lane|way|ct|court|pl|place|pkwy|parkway|hwy|highway|terrace|ter|circle|cir)\b\.?/gi, '[ADDRESS]'],
];

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function redact(input: string, names: string[]): Redaction {
  let text = input;
  for (const [re, label] of RULES) text = text.replace(re, label);

  const map: Record<string, string> = {};
  const unique = [...new Set(names.map((n) => n.trim()).filter((n) => n.length >= 2))].sort((a, b) => b.length - a.length);
  let n = 0;
  unique.forEach((name) => {
    const ph = `P${n + 1}`;
    // \b only knows ASCII letters, so use Unicode-aware boundaries for names like Zoë or ريم.
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(name)}(?![\\p{L}\\p{N}])`, 'giu');
    if (re.test(text)) {
      n++;
      map[ph] = name;
      text = text.replace(re, ph);
    }
  });
  return { text, names: map };
}

/** Puts real names back into strings the AI returned. */
export function restoreNames<T>(value: T, names: Record<string, string>): T {
  if (!Object.keys(names).length) return value;
  const fix = (s: string) => s.replace(/(?<![\p{L}\p{N}])P(\d+)(?![\p{L}\p{N}])/gu, (m, n) => names[`P${n}`] ?? m);
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') return fix(v);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(value) as T;
}
