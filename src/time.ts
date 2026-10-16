// Time zone helpers built on Intl, which both Node and the Apps Script V8 runtime support.

export interface LocalParts {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number;
  minute: number;
  weekday: number; // 0 = Sunday
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function localParts(d: Date, tz: string): LocalParts {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', weekday: 'short',
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return {
    year: Number(get('year')),
    month: Number(get('month')),
    day: Number(get('day')),
    hour: Number(get('hour')) % 24,
    minute: Number(get('minute')),
    weekday: WEEKDAYS.indexOf(get('weekday')),
  };
}

/** Minutes east of UTC for `tz` at instant `d` (e.g. -420 for PDT). */
export function tzOffsetMinutes(tz: string, d: Date): number {
  const p = localParts(d, tz);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
  return Math.round((asUtc - Math.floor(d.getTime() / 60000) * 60000) / 60000);
}

/** The instant of local wall-clock time y-m-d h:min in `tz`. */
export function fromLocal(tz: string, y: number, m: number, d: number, h = 0, min = 0): Date {
  const guess = new Date(Date.UTC(y, m - 1, d, h, min));
  const off = tzOffsetMinutes(tz, guess);
  const first = new Date(guess.getTime() - off * 60000);
  // Re-check across a DST boundary.
  const off2 = tzOffsetMinutes(tz, first);
  return off2 === off ? first : new Date(guess.getTime() - off2 * 60000);
}

export function startOfLocalDay(d: Date, tz: string): Date {
  const p = localParts(d, tz);
  return fromLocal(tz, p.year, p.month, p.day);
}

export function addDays(d: Date, days: number, tz: string): Date {
  const p = localParts(d, tz);
  return fromLocal(tz, p.year, p.month, p.day + days, p.hour, p.minute);
}

const pad = (n: number) => String(n).padStart(2, '0');

/** "2026-10-20T15:00:00-07:00": readable in the Sheet and exact for the code. */
export function toIsoLocal(d: Date, tz: string): string {
  const p = localParts(d, tz);
  const off = tzOffsetMinutes(tz, d);
  const sign = off >= 0 ? '+' : '-';
  const a = Math.abs(off);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}:00${sign}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
}

export function toDateLocal(d: Date, tz: string): string {
  const p = localParts(d, tz);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

/**
 * Parses an ISO date or date-time. A date-only or offset-less value is read as local time in `tz`.
 * Returns null for anything else.
 */
export function parseIso(s: string | undefined, tz: string): Date | null {
  if (!s) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/.exec(s.trim());
  if (!m) return null;
  const [, y, mo, d, h, mi, , zone] = m;
  if (zone) {
    const t = Date.parse(s.trim().replace(' ', 'T'));
    return Number.isNaN(t) ? null : new Date(t);
  }
  const out = fromLocal(tz, Number(y), Number(mo), Number(d), Number(h ?? 0), Number(mi ?? 0));
  return Number.isNaN(out.getTime()) ? null : out;
}

export function isDateOnly(s: string | undefined): boolean {
  return !!s && /^\d{4}-\d{2}-\d{2}$/.test(s.trim());
}

export function formatWhen(d: Date, tz: string, allDay = false): string {
  const opts: Intl.DateTimeFormatOptions = allDay
    ? { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric' }
    : { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' };
  return new Intl.DateTimeFormat('en-US', opts).format(d);
}

export function formatTime(d: Date, tz: string): string {
  return new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(d);
}
