// Read-only answers. Also used by the digests.
import type { Platform, Row } from './platform';
import type { Settings } from './config';
import type { Action } from './types';
import { addDays, formatTime, formatWhen, fromLocal, isDateOnly, localParts, parseIso, startOfLocalDay, toDateLocal } from './time';
import { bullets, money } from './format';

const live = (r: Row) => r.deleted !== 'yes';

export interface EventView {
  title: string;
  start: Date;
  allDay: boolean;
  location: string;
}

export function eventsBetween(p: Platform, s: Settings, from: Date, to: Date): EventView[] {
  return p.store.table('Events').all()
    .filter(live)
    .map((r) => ({ r, start: parseIso(r.start, s.timezone) }))
    .filter((x): x is { r: Row; start: Date } => !!x.start && x.start >= from && x.start < to)
    .sort((a, b) => a.start.getTime() - b.start.getTime())
    .map(({ r, start }) => ({ title: r.title, start, allDay: r.all_day === 'yes' || isDateOnly(r.start), location: r.location }));
}

export function openTodos(p: Platform): Row[] {
  return p.store.table('Todos').all().filter((r) => live(r) && !r.done_at);
}

export function openGroceries(p: Platform): Row[] {
  return p.store.table('Groceries').all().filter((r) => live(r) && !r.checked_at);
}

function eventLine(e: EventView, tz: string, withDay: boolean): string {
  const when = e.allDay ? (withDay ? formatWhen(e.start, tz, true) : 'All day') : withDay ? formatWhen(e.start, tz) : formatTime(e.start, tz);
  return `${when} · ${e.title}${e.location ? ` · ${e.location}` : ''}`;
}

export function todayText(p: Platform, s: Settings): string {
  const tz = s.timezone;
  const start = startOfLocalDay(p.now(), tz);
  const events = eventsBetween(p, s, start, addDays(start, 1, tz));
  const today = toDateLocal(p.now(), tz);
  const due = openTodos(p).filter((t) => t.due && t.due.slice(0, 10) <= today);
  const groceries = openGroceries(p).length;
  const parts = [events.length ? `Today:\n${bullets(events.map((e) => eventLine(e, tz, false)))}` : 'Nothing on the calendar today.'];
  if (due.length) parts.push(`Due:\n${bullets(due.map((t) => `${t.title}${t.assignee ? ` (${t.assignee})` : ''}${t.due.slice(0, 10) < today ? ' · overdue' : ''}`))}`);
  if (groceries) parts.push(`🛒 ${groceries} item${groceries === 1 ? '' : 's'} on the grocery list.`);
  return parts.join('\n\n');
}

export function weekText(p: Platform, s: Settings, days = 7): string {
  const tz = s.timezone;
  const start = startOfLocalDay(p.now(), tz);
  const events = eventsBetween(p, s, start, addDays(start, days, tz));
  return events.length ? `Next ${days} days:\n${bullets(events.map((e) => eventLine(e, tz, true)))}` : `Nothing on the calendar in the next ${days} days.`;
}

export function todosText(p: Platform, s: Settings): string {
  const todos = openTodos(p);
  if (!todos.length) return 'No open tasks. 🎉';
  return `Open tasks:\n${bullets(todos.map((t) => {
    const due = t.due ? parseIso(t.due, s.timezone) : null;
    return `${t.title}${t.assignee ? ` (${t.assignee})` : ''}${due ? ` · due ${formatWhen(due, s.timezone, isDateOnly(t.due))}` : ''}`;
  }))}`;
}

export function groceriesText(p: Platform): string {
  const items = openGroceries(p);
  if (!items.length) return 'The grocery list is empty.';
  return `Grocery list:\n${bullets(items.map((r) => (r.qty ? `${r.qty} ${r.item}` : r.item)))}`;
}

export interface SpendSummary {
  income: number;
  expense: number;
  byCategory: [string, number][];
}

/** Sums transactions in the default currency between two local dates (inclusive from, exclusive to). */
export function spendBetween(p: Platform, s: Settings, fromDate: string, toDate: string): SpendSummary {
  const by = new Map<string, number>();
  let income = 0;
  let expense = 0;
  for (const r of p.store.table('Transactions').all()) {
    if (!live(r) || r.date < fromDate || r.date >= toDate || (r.currency || s.currency) !== s.currency) continue;
    const amt = Number(r.amount) || 0;
    if (r.type === 'income') income += amt;
    else {
      expense += amt;
      by.set(r.category || 'Other', (by.get(r.category || 'Other') ?? 0) + amt);
    }
  }
  return { income, expense, byCategory: [...by.entries()].sort((a, b) => b[1] - a[1]) };
}

export function rangeDates(p: Platform, s: Settings, range: 'today' | 'week' | 'month'): { from: string; to: string; label: string } {
  const tz = s.timezone;
  const now = p.now();
  const today = startOfLocalDay(now, tz);
  if (range === 'today') return { from: toDateLocal(today, tz), to: toDateLocal(addDays(today, 1, tz), tz), label: 'today' };
  if (range === 'week') {
    const back = localParts(now, tz).weekday; // week starts Sunday
    const start = addDays(today, -back, tz);
    return { from: toDateLocal(start, tz), to: toDateLocal(addDays(start, 7, tz), tz), label: 'this week' };
  }
  const lp = localParts(now, tz);
  return {
    from: toDateLocal(fromLocal(tz, lp.year, lp.month, 1), tz),
    to: toDateLocal(fromLocal(tz, lp.year, lp.month + 1, 1), tz),
    label: 'this month',
  };
}

export function spendingText(p: Platform, s: Settings, range: 'today' | 'week' | 'month', category?: string): string {
  const r = rangeDates(p, s, range);
  const sum = spendBetween(p, s, r.from, r.to);
  if (category) {
    const v = sum.byCategory.find(([c]) => c === category)?.[1] ?? 0;
    return `${category} ${r.label}: ${money(v, s.currency)}`;
  }
  const lines = sum.byCategory.map(([c, v]) => `${c}: ${money(v, s.currency)}`);
  return [
    `Spent ${r.label}: ${money(sum.expense, s.currency)}${sum.income ? ` · Income: ${money(sum.income, s.currency)}` : ''}`,
    lines.length ? bullets(lines) : '',
  ].filter(Boolean).join('\n');
}

export function runQuery(a: Extract<Action, { tool: 'query' }>, p: Platform, s: Settings): string {
  switch (a.what) {
    case 'today':
      return todayText(p, s);
    case 'week':
      return weekText(p, s, 7);
    case 'events':
      return weekText(p, s, 14);
    case 'todos':
      return todosText(p, s);
    case 'groceries':
      return groceriesText(p);
    case 'spending':
      return spendingText(p, s, a.range ?? 'month', a.category);
  }
}
