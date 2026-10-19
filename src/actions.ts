// Applies validated actions to the Sheet and Calendar, and reverses them for /undo.
import type { Platform, Row } from './platform';
import type { Settings } from './config';
import type { Action, Member, RecordRef } from './types';
import { addDays, formatWhen, isDateOnly, parseIso, toDateLocal, toIsoLocal } from './time';
import { money, wordsMatch } from './format';
import { runQuery } from './queries';

export interface ApplyContext {
  p: Platform;
  s: Settings;
  member: Member;
  members: Member[];
  msgId: string;
  /** Shared list of everything written so far. Pushed to as each record is written, so a crash halfway keeps what's undoable. */
  refs: RecordRef[];
}

const yes = 'yes';
const live = (r: Row) => r.deleted !== yes;

function eventTimes(start: string, end: string | undefined, allDay: boolean, tz: string): { start: Date; end: Date } | null {
  const s = parseIso(start, tz);
  if (!s) return null;
  const e = parseIso(end, tz);
  if (allDay) return { start: s, end: e && e > s ? e : addDays(s, 1, tz) };
  return { start: s, end: e && e > s ? e : new Date(s.getTime() + 60 * 60000) };
}

function findUpcomingEvent(p: Platform, match: string): Row | undefined {
  const now = p.now().getTime() - 6 * 3600_000;
  return p.store.table('Events').all()
    .filter((r) => live(r) && wordsMatch(r.title, match) && (Date.parse(r.start) || 0) >= now)
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))[0];
}

const CAL_FAILED = ' (saved, but couldn\'t update Google Calendar)';
const CAL_FAILED_ALL_DAY = ' (saved, but couldn\'t update Google Calendar, and all-day events get no reminder)';

function resolveAssignee(name: string | undefined, c: ApplyContext): string {
  if (!name) return '';
  const n = name.toLowerCase();
  if (['me', 'myself', 'i'].includes(n)) return c.member.name;
  return c.members.find((m) => m.name.toLowerCase() === n)?.name ?? name;
}

/** Applies one action and returns the reply lines. Every write is recorded in `c.refs` as it happens. */
export function applyAction(a: Action, c: ApplyContext): string[] {
  const { p, s } = c;
  const tz = s.timezone;
  const by = c.member.name;
  switch (a.tool) {
    case 'add_event': {
      const allDay = !!a.all_day || isDateOnly(a.start);
      const t = eventTimes(a.start, a.end, allDay, tz);
      if (!t) return [`Couldn't read the date for "${a.title}".`];
      const remind = a.remind_min ?? s.event_remind_min;
      let calId = '';
      try {
        calId = p.calendar.create({ title: a.title, timeZone: tz, start: t.start, end: t.end, allDay, location: a.location, remindMin: remind });
      } catch (e) {
        p.log(`calendar create failed: ${(e as Error).message}`);
      }
      let row: Row;
      try {
        row = p.store.table('Events').insert({
          title: a.title, start: allDay ? toDateLocal(t.start, tz) : toIsoLocal(t.start, tz),
          end: allDay ? toDateLocal(t.end, tz) : toIsoLocal(t.end, tz), all_day: allDay ? yes : '',
          location: a.location ?? '', remind_min: String(remind), reminded_at: '', calendar_id: calId,
          created_by: by, msg_id: c.msgId, deleted: '',
        });
      } catch (e) {
        // No row means Undo can't find the calendar event, so don't leave it behind.
        if (calId) {
          try {
            p.calendar.remove(calId);
          } catch (e2) {
            p.log(`orphan calendar event ${calId} not removed: ${(e2 as Error).message}`);
          }
        }
        throw e;
      }
      c.refs.push({ table: 'Events', id: row.id, op: 'add' });
      const note = calId ? '' : allDay ? CAL_FAILED_ALL_DAY : CAL_FAILED;
      return [`📅 ${a.title} · ${formatWhen(t.start, tz, allDay)}${a.location ? ` · ${a.location}` : ''}${note}`];
    }
    case 'update_event': {
      const ev = findUpcomingEvent(p, a.match);
      if (!ev) return [`No upcoming event matching "${a.match}".`];
      const before = { title: ev.title, start: ev.start, end: ev.end, location: ev.location, all_day: ev.all_day, remind_min: ev.remind_min, reminded_at: ev.reminded_at };
      const allDay = a.start ? isDateOnly(a.start) : ev.all_day === yes;
      let start = a.start ?? ev.start;
      let end = a.end ?? (a.start ? undefined : ev.end);
      const t = eventTimes(start, end, allDay, tz);
      if (!t) return [`Couldn't read the new date for "${ev.title}".`];
      start = allDay ? toDateLocal(t.start, tz) : toIsoLocal(t.start, tz);
      end = allDay ? toDateLocal(t.end, tz) : toIsoLocal(t.end, tz);
      const patch: Row = { title: a.title ?? ev.title, start, end, location: a.location ?? ev.location, all_day: allDay ? yes : '', reminded_at: '' };
      const calInput = { title: patch.title, timeZone: tz, start: t.start, end: t.end, allDay, location: patch.location, remindMin: Number(ev.remind_min) || s.event_remind_min };
      let calOk = true;
      try {
        // An event whose first calendar write failed has no calendar_id: create it now instead.
        if (ev.calendar_id) p.calendar.update(ev.calendar_id, calInput);
        else patch.calendar_id = p.calendar.create(calInput);
      } catch (e) {
        calOk = false;
        p.log(`calendar update failed: ${(e as Error).message}`);
      }
      p.store.table('Events').update(ev.id, patch);
      c.refs.push({ table: 'Events', id: ev.id, op: 'update', before });
      const note = calOk ? '' : allDay ? CAL_FAILED_ALL_DAY : CAL_FAILED;
      return [`✏️ ${patch.title} · ${formatWhen(t.start, tz, allDay)}${note}`];
    }
    case 'add_transaction': {
      const ccy = a.currency ?? s.currency;
      const row = p.store.table('Transactions').insert({
        date: a.date ?? toDateLocal(p.now(), tz), type: a.type, amount: a.amount.toFixed(2), currency: ccy,
        category: a.category ?? 'Other', merchant: a.merchant ?? '', note: a.note ?? '', member: by, receipt: '',
        msg_id: c.msgId, deleted: '',
      });
      const sign = a.type === 'income' ? '💰 +' : '💸 ';
      c.refs.push({ table: 'Transactions', id: row.id, op: 'add' });
      return [`${sign}${money(a.amount, ccy)} · ${a.category ?? 'Other'}${a.merchant ? ` · ${a.merchant}` : ''}`];
    }
    case 'add_todo': {
      const assignee = resolveAssignee(a.assignee, c);
      const row = p.store.table('Todos').insert({
        title: a.title, assignee, due: a.due ?? '', done_at: '', nudged_at: '', created_by: by, msg_id: c.msgId, deleted: '',
      });
      c.refs.push({ table: 'Todos', id: row.id, op: 'add' });
      const due = a.due ? parseIso(a.due, tz) : null;
      return [`✅ ${a.title}${assignee ? ` · ${assignee}` : ''}${due ? ` · due ${formatWhen(due, tz, isDateOnly(a.due))}` : ''}`];
    }
    case 'complete_todo': {
      const todo = p.store.table('Todos').all().find((r) => live(r) && !r.done_at && wordsMatch(r.title, a.match));
      if (!todo) return [`No open task matching "${a.match}".`];
      p.store.table('Todos').update(todo.id, { done_at: p.now().toISOString() });
      c.refs.push({ table: 'Todos', id: todo.id, op: 'done' });
      return [`☑️ Done: ${todo.title}`];
    }
    case 'add_grocery': {
      const t = p.store.table('Groceries');
      const open = t.all().filter((r) => live(r) && !r.checked_at);
      const added: string[] = [];
      const already: string[] = [];
      for (const it of a.items) {
        if (open.some((r) => r.item.toLowerCase() === it.item.toLowerCase())) {
          already.push(it.item);
          continue;
        }
        const row = t.insert({ item: it.item, qty: it.qty ?? '', added_by: by, added_at: p.now().toISOString(), checked_at: '', msg_id: c.msgId, deleted: '' });
        open.push(row);
        c.refs.push({ table: 'Groceries', id: row.id, op: 'add' });
        added.push(it.qty ? `${it.qty} ${it.item}` : it.item);
      }
      const lines: string[] = [];
      if (added.length) lines.push(`🛒 Added: ${added.join(', ')}`);
      if (already.length) lines.push(`Already on the list: ${already.join(', ')}`);
      return lines;
    }
    case 'check_grocery': {
      const t = p.store.table('Groceries');
      const open = t.all().filter((r) => live(r) && !r.checked_at);
      const done: string[] = [];
      const missing: string[] = [];
      for (const item of a.items) {
        const row = open.find((r) => r.item.toLowerCase() === item.toLowerCase()) ?? open.find((r) => wordsMatch(r.item, item));
        if (!row) {
          missing.push(item);
          continue;
        }
        t.update(row.id, { checked_at: p.now().toISOString() });
        open.splice(open.indexOf(row), 1);
        c.refs.push({ table: 'Groceries', id: row.id, op: 'check' });
        done.push(row.item);
      }
      const lines: string[] = [];
      if (done.length) lines.push(`🧺 Bought: ${done.join(', ')}`);
      if (missing.length) lines.push(`Not on the list: ${missing.join(', ')}`);
      return lines;
    }
    case 'query':
      return [runQuery(a, p, s)];
  }
}

export interface Undone {
  count: number;
  /** Calendar changes that couldn't be reversed, so the reply can say so. */
  calendarFailed: boolean;
}

export function undoRefs(refs: RecordRef[], p: Platform, s: Settings): Undone {
  let n = 0;
  let calendarFailed = false;
  for (const ref of [...refs].reverse()) {
    const t = p.store.table(ref.table);
    const row = t.all().find((r) => r.id === ref.id);
    if (!row) continue;
    if (ref.op === 'add') {
      t.update(ref.id, { deleted: yes });
      if (ref.table === 'Events' && row.calendar_id) {
        try {
          p.calendar.remove(row.calendar_id);
        } catch (e) {
          calendarFailed = true;
          p.log(`calendar remove failed: ${(e as Error).message}`);
        }
      }
    } else if (ref.op === 'check') {
      t.update(ref.id, { checked_at: '' });
    } else if (ref.op === 'done') {
      t.update(ref.id, { done_at: '' });
    } else if (ref.op === 'update' && ref.before) {
      const before = Object.fromEntries(Object.entries(ref.before).map(([k, v]) => [k, String(v ?? '')]));
      t.update(ref.id, before);
      if (ref.table === 'Events' && row.calendar_id) {
        const tz = s.timezone;
        const allDay = isDateOnly(before.start);
        const start = parseIso(before.start, tz);
        const end = parseIso(before.end, tz);
        if (start && end) {
          try {
            p.calendar.update(row.calendar_id, { title: before.title, timeZone: tz, start, end, allDay, location: before.location, remindMin: Number(row.remind_min) || s.event_remind_min });
          } catch (e) {
            calendarFailed = true;
            p.log(`calendar restore failed: ${(e as Error).message}`);
          }
        }
      }
    }
    n++;
  }
  return { count: n, calendarFailed };
}
