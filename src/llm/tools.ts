// The only things the AI is allowed to do. Each call is validated here before any write.
// There is deliberately no tool that deletes in bulk, sends messages, fetches URLs or reads settings.
import type { Action, ToolName } from '../types';
import { isDateOnly, parseIso } from '../time';

type Schema = Record<string, unknown>;

const str = (description: string): Schema => ({ type: 'string', description });

export const TOOL_SCHEMAS: { name: ToolName; description: string; parameters: Schema }[] = [
  {
    name: 'add_event',
    description: 'Add a calendar event.',
    parameters: {
      type: 'object',
      properties: {
        title: str('Short title, e.g. "Dentist checkup"'),
        start: str('ISO 8601. Date only (YYYY-MM-DD) for all-day, otherwise date-time with offset.'),
        end: str('ISO 8601 end, optional'),
        all_day: { type: 'boolean' },
        location: str('Optional location'),
        remind_min: { type: 'integer', description: 'Minutes before to remind, optional' },
      },
      required: ['title', 'start'],
    },
  },
  {
    name: 'update_event',
    description: 'Change an existing upcoming event found by words in its title.',
    parameters: {
      type: 'object',
      properties: {
        match: str('Words from the existing event title'),
        title: str('New title, optional'),
        start: str('New ISO 8601 start, optional'),
        end: str('New ISO 8601 end, optional'),
        location: str('New location, optional'),
      },
      required: ['match'],
    },
  },
  {
    name: 'add_transaction',
    description: 'Record money in or out.',
    parameters: {
      type: 'object',
      properties: {
        type: { type: 'string', enum: ['income', 'expense'] },
        amount: { type: 'number', description: 'Positive amount' },
        currency: str('ISO currency code, optional'),
        category: str('One of the allowed categories'),
        merchant: str('Store or payer, optional'),
        date: str('YYYY-MM-DD, optional (defaults to today)'),
        note: str('Optional short note'),
      },
      required: ['type', 'amount', 'category'],
    },
  },
  {
    name: 'add_todo',
    description: 'Add a task.',
    parameters: {
      type: 'object',
      properties: {
        title: str('The task'),
        assignee: str('Family member name or placeholder, optional'),
        due: str('YYYY-MM-DD or ISO date-time, optional'),
      },
      required: ['title'],
    },
  },
  {
    name: 'complete_todo',
    description: 'Mark an open task as done, found by words in its title.',
    parameters: { type: 'object', properties: { match: str('Words from the task title') }, required: ['match'] },
  },
  {
    name: 'add_grocery',
    description: 'Add items to the shared grocery list.',
    parameters: {
      type: 'object',
      properties: {
        items: {
          type: 'array',
          items: { type: 'object', properties: { item: str('Item name'), qty: str('Quantity, optional') }, required: ['item'] },
        },
      },
      required: ['items'],
    },
  },
  {
    name: 'check_grocery',
    description: 'Mark grocery items as bought.',
    parameters: { type: 'object', properties: { items: { type: 'array', items: { type: 'string' } } }, required: ['items'] },
  },
  {
    name: 'query',
    description: 'Answer a question about the family data. Read-only.',
    parameters: {
      type: 'object',
      properties: {
        what: { type: 'string', enum: ['today', 'week', 'events', 'todos', 'groceries', 'spending'] },
        range: { type: 'string', enum: ['today', 'week', 'month'] },
        category: str('Spending category, optional'),
      },
      required: ['what'],
    },
  },
];

export class InvalidAction extends Error {}

const MAX = 200;

function text(v: unknown, field: string, required = true, max = MAX): string | undefined {
  if (v === undefined || v === null || v === '') {
    if (required) throw new InvalidAction(`${field} is required`);
    return undefined;
  }
  if (typeof v !== 'string') throw new InvalidAction(`${field} must be text`);
  const s = v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  if (!s && required) throw new InvalidAction(`${field} is required`);
  return s.slice(0, max) || undefined;
}

function when(v: unknown, field: string, tz: string, required = true): string | undefined {
  const s = text(v, field, required, 40);
  if (s === undefined) return undefined;
  if (!parseIso(s, tz)) throw new InvalidAction(`${field} is not a valid date`);
  return s;
}

function dateOnly(v: unknown, field: string, tz: string): string | undefined {
  const s = when(v, field, tz, false);
  if (s && !isDateOnly(s)) return s.slice(0, 10);
  return s;
}

/** Turns untrusted tool arguments (from the AI) into a typed Action, or throws InvalidAction. */
export function validateAction(name: string, raw: unknown, opts: { tz: string; categories: string[] }): Action {
  const a = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  switch (name) {
    case 'add_event': {
      const out: Action = { tool: 'add_event', title: text(a.title, 'title')!, start: when(a.start, 'start', opts.tz)! };
      const end = when(a.end, 'end', opts.tz, false);
      if (end) out.end = end;
      if (a.all_day === true || isDateOnly(out.start)) out.all_day = true;
      const loc = text(a.location, 'location', false);
      if (loc) out.location = loc;
      if (typeof a.remind_min === 'number' && a.remind_min >= 0 && a.remind_min <= 10080) out.remind_min = Math.round(a.remind_min);
      return out;
    }
    case 'update_event': {
      const out: Action = { tool: 'update_event', match: text(a.match, 'match')! };
      const t = text(a.title, 'title', false);
      if (t) out.title = t;
      const s = when(a.start, 'start', opts.tz, false);
      if (s) out.start = s;
      const e = when(a.end, 'end', opts.tz, false);
      if (e) out.end = e;
      const l = text(a.location, 'location', false);
      if (l) out.location = l;
      return out;
    }
    case 'add_transaction': {
      const type = a.type === 'income' ? 'income' : a.type === 'expense' ? 'expense' : null;
      if (!type) throw new InvalidAction('type must be income or expense');
      const amount = typeof a.amount === 'string' ? Number(a.amount.replace(/[^0-9.]/g, '')) : a.amount;
      if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0 || amount >= 10_000_000) throw new InvalidAction('amount is not valid');
      const cat = text(a.category, 'category', false);
      const category = opts.categories.find((c) => c.toLowerCase() === cat?.toLowerCase()) ?? 'Other';
      const out: Action = { tool: 'add_transaction', type, amount: Math.round(amount * 100) / 100, category };
      const ccy = text(a.currency, 'currency', false, 3);
      if (ccy && /^[A-Za-z]{3}$/.test(ccy)) out.currency = ccy.toUpperCase();
      const m = text(a.merchant, 'merchant', false, 80);
      if (m) out.merchant = m;
      const d = dateOnly(a.date, 'date', opts.tz);
      if (d) out.date = d;
      const n = text(a.note, 'note', false);
      if (n) out.note = n;
      return out;
    }
    case 'add_todo': {
      const out: Action = { tool: 'add_todo', title: text(a.title, 'title')! };
      const who = text(a.assignee, 'assignee', false, 40);
      if (who) out.assignee = who;
      const due = when(a.due, 'due', opts.tz, false);
      if (due) out.due = due;
      return out;
    }
    case 'complete_todo':
      return { tool: 'complete_todo', match: text(a.match, 'match')! };
    case 'add_grocery': {
      if (!Array.isArray(a.items) || !a.items.length) throw new InvalidAction('items are required');
      const items = a.items.slice(0, 30).map((x) => {
        const o = (typeof x === 'string' ? { item: x } : x) as Record<string, unknown>;
        const item = text(o.item, 'item', true, 60)!;
        const qty = text(o.qty, 'qty', false, 20);
        return qty ? { item, qty } : { item };
      });
      return { tool: 'add_grocery', items };
    }
    case 'check_grocery': {
      if (!Array.isArray(a.items) || !a.items.length) throw new InvalidAction('items are required');
      return { tool: 'check_grocery', items: a.items.slice(0, 30).map((x) => text(x, 'item', true, 60)!) };
    }
    case 'query': {
      const whats = ['today', 'week', 'events', 'todos', 'groceries', 'spending'] as const;
      const what = whats.find((w) => w === a.what);
      if (!what) throw new InvalidAction('unknown query');
      const out: Action = { tool: 'query', what };
      const ranges = ['today', 'week', 'month'] as const;
      const range = ranges.find((r) => r === a.range);
      if (range) out.range = range;
      const cat = text(a.category, 'category', false);
      const known = opts.categories.find((c) => c.toLowerCase() === cat?.toLowerCase());
      if (known) out.category = known;
      return out;
    }
    default:
      throw new InvalidAction(`unknown tool ${name}`);
  }
}
