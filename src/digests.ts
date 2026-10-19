// Reminders and digests. Plain templates, no AI. Runs from one time trigger every 5 minutes.
import type { Platform } from './platform';
import { loadSettings, SECRET, type Settings } from './config';
import type { Reply } from './app';
import { leaksSummaryLine, loadMembers, purgeExpiredInvites } from './app';
import { addDays, formatTime, isDateOnly, localParts, parseIso, startOfLocalDay, toDateLocal } from './time';
import { openTodos, spendBetween, todayText, weekText } from './queries';
import { bullets, money, truncate } from './format';

/** Everyone who should get family-wide notices: the group chat if set, otherwise each member. */
function audience(p: Platform): string[] {
  const group = p.props.get(SECRET.groupChatId);
  if (group) return [group];
  return loadMembers(p).map((m) => m.telegram_id).filter(Boolean);
}

function toAll(p: Platform, text: string): Reply[] {
  return audience(p).map((chat) => ({ chat, text }));
}

function toMember(p: Platform, name: string, text: string): Reply[] {
  const group = p.props.get(SECRET.groupChatId);
  if (group) return [{ chat: group, text }];
  const m = loadMembers(p).find((x) => x.name === name);
  return m?.telegram_id ? [{ chat: m.telegram_id, text }] : toAll(p, text);
}

export function eventReminders(p: Platform, s: Settings): Reply[] {
  const now = p.now();
  const t = p.store.table('Events');
  const out: Reply[] = [];
  for (const r of t.all()) {
    if (r.deleted === 'yes' || r.reminded_at || r.all_day === 'yes' || isDateOnly(r.start)) continue;
    const start = parseIso(r.start, s.timezone);
    if (!start || start <= now) continue;
    const before = (Number(r.remind_min) || s.event_remind_min) * 60000;
    if (start.getTime() - before > now.getTime()) continue;
    t.update(r.id, { reminded_at: now.toISOString() });
    out.push(...toAll(p, `⏰ ${r.title} at ${formatTime(start, s.timezone)}${r.location ? ` · ${r.location}` : ''}`));
  }
  return out;
}

export function todoNudges(p: Platform, s: Settings): Reply[] {
  const now = p.now();
  const today = toDateLocal(now, s.timezone);
  const t = p.store.table('Todos');
  const out: Reply[] = [];
  for (const r of openTodos(p)) {
    if (!r.due || (r.nudged_at && toDateLocal(new Date(r.nudged_at), s.timezone) === today)) continue;
    const due = parseIso(r.due, s.timezone);
    if (!due) continue;
    const overdue = isDateOnly(r.due) ? r.due < today : due <= now;
    if (!overdue) continue;
    t.update(r.id, { nudged_at: now.toISOString() });
    const text = `🔔 Overdue: ${r.title}${r.assignee ? ` (${r.assignee})` : ''}. Reply "done ${r.title.split(' ').slice(0, 3).join(' ')}" when finished.`;
    out.push(...(r.assignee ? toMember(p, r.assignee, text) : toAll(p, text)));
  }
  return out;
}

export function dailyDigest(p: Platform, s: Settings): Reply[] {
  return toAll(p, `☀️ Good morning!\n\n${todayText(p, s)}`);
}

export function weeklyDigest(p: Platform, s: Settings): Reply[] {
  const tz = s.timezone;
  // The 7 full days before today, compared with the 7 days before that.
  const today = startOfLocalDay(p.now(), tz);
  const day = (n: number) => toDateLocal(addDays(today, n, tz), tz);
  const thisWeek = spendBetween(p, s, day(-7), day(0));
  const lastWeek = spendBetween(p, s, day(-14), day(-7));
  const lines = thisWeek.byCategory.map(([c, v]) => {
    const prev = lastWeek.byCategory.find(([x]) => x === c)?.[1] ?? 0;
    const diff = v - prev;
    return `${c}: ${money(v, s.currency)}${prev ? ` (${diff >= 0 ? '+' : '−'}${money(Math.abs(diff), s.currency)} vs the week before)` : ''}`;
  });
  const parts = [
    `📊 Last 7 days you spent ${money(thisWeek.expense, s.currency)} (the 7 days before: ${money(lastWeek.expense, s.currency)}).`,
    lines.length ? bullets(lines) : '',
    weekText(p, s, 7).replace('Next 7 days', 'Coming up'),
    leaksSummaryLine(p, 7),
  ];
  return toAll(p, parts.filter(Boolean).join('\n\n'));
}

export function monthlyDigest(p: Platform, s: Settings): Reply[] {
  const tz = s.timezone;
  // Runs on the 1st: report the month that just ended.
  const lastMonthDay = addDays(startOfLocalDay(p.now(), tz), -1, tz);
  const lp = localParts(lastMonthDay, tz);
  const from = `${lp.year}-${String(lp.month).padStart(2, '0')}-01`;
  const to = toDateLocal(addDays(lastMonthDay, 1, tz), tz);
  const sum = spendBetween(p, s, from, to);
  const name = new Intl.DateTimeFormat('en-US', { timeZone: tz, month: 'long', year: 'numeric' }).format(lastMonthDay);
  const net = sum.income - sum.expense;
  return toAll(p, [
    `🗓️ ${name}`,
    `Income: ${money(sum.income, s.currency)}\nSpent: ${money(sum.expense, s.currency)}\nNet: ${net < 0 ? '−' : ''}${money(Math.abs(net), s.currency)}`,
    sum.byCategory.length ? bullets(sum.byCategory.map(([c, v]) => `${c}: ${money(v, s.currency)} (${Math.round((v / (sum.expense || 1)) * 100)}%)`)) : '',
  ].filter(Boolean).join('\n\n'));
}

const STALE_MS = 10 * 60_000;

/**
 * Apps Script kills a run after 6 minutes, and no try/catch sees that. A message whose row is still
 * 'received' 10 minutes later was cut off, so tell its sender to resend it.
 */
export function staleMessages(p: Platform): Reply[] {
  const now = p.now().getTime();
  const t = p.store.table('Messages');
  const members = loadMembers(p);
  const out: Reply[] = [];
  for (const r of t.all()) {
    if (r.status !== 'received') continue;
    const age = now - Date.parse(r.at);
    if (!(age > STALE_MS)) continue;
    t.update(r.id, { status: 'lost' });
    if (age > 24 * 3600_000) continue; // too old to be worth a message
    const m = members.find((x) => x.id === r.member_id);
    if (m?.telegram_id) out.push({ chat: m.telegram_id, text: `I may have missed your message "${truncate(r.text, 60)}". Please send it again.` });
  }
  return out;
}

/** Runs any digest that is due now. Each runs at most once per local day, tracked in Script Properties. */
export function scheduledDigests(p: Platform, s: Settings): Reply[] {
  const tz = s.timezone;
  const now = p.now();
  const lp = localParts(now, tz);
  const today = toDateLocal(now, tz);
  if (lp.hour < s.digest_hour) return [];
  const out: Reply[] = [];
  const once = (key: string, fn: () => Reply[]) => {
    if (p.props.get(key) === today) return;
    p.props.set(key, today);
    out.push(...fn());
  };
  once('LAST_DAILY', () => dailyDigest(p, s));
  if (lp.weekday === s.weekly_day) once('LAST_WEEKLY', () => weeklyDigest(p, s));
  if (lp.day === 1) once('LAST_MONTHLY', () => monthlyDigest(p, s));
  return out;
}

export function tick(p: Platform): Reply[] {
  const s = loadSettings(p);
  purgeExpiredInvites(p);
  return [...staleMessages(p), ...eventReminders(p, s), ...todoNudges(p, s), ...scheduledDigests(p, s)];
}

