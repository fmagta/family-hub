// Free, offline parser. Handles the common message shapes so most messages never reach an AI.
import { casual } from 'chrono-node/en';
import type { Action, Command, ParseResult } from '../types';
import { guessCategory } from './categories';
import { addDays, fromLocal, toDateLocal, toIsoLocal, tzOffsetMinutes } from '../time';

export interface RulesContext {
  now: Date;
  tz: string;
  currency: string;
  senderName: string;
  memberNames: string[];
  learnedMerchants: Record<string, string>;
  categories: string[];
}

export const CONFIDENT = 0.75;

const NONE: ParseResult = { actions: [], confidence: 0 };
const one = (a: Action, confidence: number): ParseResult => ({ actions: [a], confidence });

// ---------- commands ----------

export interface ParsedCommand {
  cmd: Command;
  args: string;
}

const COMMANDS: Command[] = ['start', 'help', 'invite', 'members', 'remove', 'undo', 'leaks', 'here', 'private', 'cat', 'about', 'share', 'email'];

/** Slash commands that are just a forced intent, e.g. "/buy milk" == "buy milk". */
const INTENT_COMMANDS: Record<string, string> = {
  spent: 'spent', paid: 'spent', income: 'income', todo: 'todo', buy: 'buy', got: 'got', done: 'done',
  event: 'event', list: 'grocery list', groceries: 'grocery list', todos: 'todos', today: 'today',
  week: 'this week', month: 'spending this month',
};

export function parseCommand(text: string): ParsedCommand | { rewrite: string } | null {
  const m = /^\/([a-z_]+)(?:@\w+)?(?:\s+([\s\S]*))?$/i.exec(text.trim());
  if (!m) return null;
  const name = m[1].toLowerCase();
  const args = (m[2] ?? '').trim();
  if ((COMMANDS as string[]).includes(name)) return { cmd: name as Command, args };
  if (name in INTENT_COMMANDS) {
    const verb = INTENT_COMMANDS[name];
    return { rewrite: name === 'event' ? args : `${verb} ${args}`.trim() };
  }
  return { cmd: 'help', args: '' };
}

// ---------- helpers ----------

const AMOUNT = /(?:^|[\s(])(?:([$€£])\s?)?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?(?![\d.,]\d|\d)(?!(?:st|nd|rd|th)\b)(?!\s*(?:am\b|pm\b|a\.m|p\.m|:|%|x\b|kg\b|lbs?\b|g\b|oz\b|l\b|packs?\b|dozen\b))(?:\s*(usd|eur|gbp|sar|aed|jod|egp|cad|kwd|qar|try|dollars?|bucks|euros?|pounds?)\b)?/i;

const SYMBOL_CCY: Record<string, string> = { $: 'USD', '€': 'EUR', '£': 'GBP' };
const WORD_CCY: Record<string, string> = { dollar: 'USD', dollars: 'USD', bucks: 'USD', euro: 'EUR', euros: 'EUR', pound: 'GBP', pounds: 'GBP' };

interface Money {
  amount: number;
  currency?: string;
  match: string;
  explicit: boolean; // had a currency marker
}

function findAmount(text: string): Money | null {
  const m = AMOUNT.exec(text);
  if (!m) return null;
  const whole = m[2].replace(/,/g, '');
  const amount = Number(`${whole}.${m[3] ?? '0'}`);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const word = m[4]?.toLowerCase();
  const currency = m[1] ? SYMBOL_CCY[m[1]] : word ? (WORD_CCY[word] ?? word.toUpperCase()) : undefined;
  return { amount, currency, match: m[0].trim(), explicit: !!(m[1] || m[4]) };
}

interface DateHit {
  date: Date;
  text: string;
  hasTime: boolean;
  hasDay: boolean;
}

function findDate(text: string, ctx: RulesContext): DateHit | null {
  const ref = { instant: ctx.now, timezone: tzOffsetMinutes(ctx.tz, ctx.now) };
  const r = casual.parse(text, ref, { forwardDate: true })[0];
  if (!r) return null;
  const s = r.start;
  const hasTime = s.isCertain('hour');
  const hasDay = s.isCertain('day') || s.isCertain('weekday');
  // Rebuild from wall-clock parts so a date past a DST change gets that day's offset, not today's.
  let hour = hasTime ? (s.get('hour') ?? 0) : 0;
  // "tomorrow at 5" means 5pm for family plans, not 5am.
  if (hasTime && !s.isCertain('meridiem') && hour >= 1 && hour <= 7) hour += 12;
  const date = fromLocal(ctx.tz, s.get('year') ?? 0, s.get('month') ?? 1, s.get('day') ?? 1, hour, hasTime ? (s.get('minute') ?? 0) : 0);
  return { date, text: r.text, hasTime, hasDay };
}

function stripPhrase(text: string, phrase: string): string {
  if (!phrase) return text;
  const i = text.toLowerCase().indexOf(phrase.toLowerCase());
  if (i < 0) return text;
  return (text.slice(0, i) + ' ' + text.slice(i + phrase.length)).replace(/\s+/g, ' ').trim();
}

function tidyTitle(s: string): string {
  return s
    .replace(/\s+(on|at|by|for|this|next|from|in)\s*$/i, '')
    .replace(/^(on|at|by|for)\s+/i, '')
    .replace(/[\s,.;:!-]+$/g, '')
    .replace(/^[\s,.;:!-]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function capitalize(s: string): string {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

function splitItems(s: string): { item: string; qty?: string }[] {
  return s
    .split(/\s*(?:,|\band\b|&|\+|\n|;)\s*/i)
    .map((x) => x.replace(/^(some|a|an|the|more)\s+/i, '').replace(/[.!]+$/, '').trim())
    .filter((x) => x.length > 0 && x.length <= 60)
    .map((x) => {
      const q = /^(\d+(?:\.\d+)?\s*(?:x|kg|lb|lbs|g|oz|l|pack|packs|dozen|bags?|boxes?|bottles?|cans?)?)\s+(?:of\s+)?(.+)$/i.exec(x);
      return q ? { item: q[2], qty: q[1] } : { item: x };
    });
}

function matchMember(name: string, ctx: RulesContext): string | undefined {
  const n = name.toLowerCase();
  if (['me', 'myself', 'i'].includes(n)) return ctx.senderName;
  return ctx.memberNames.find((m) => m.toLowerCase() === n);
}

// ---------- the parser ----------

export function parseRules(input: string, ctx: RulesContext): ParseResult {
  const text = input.trim().replace(/\s+/g, ' ');
  if (!text || text.length > 300) return NONE;

  // Queries
  if (/^(what'?s|what is|show)?\s*(on\s+)?(for\s+)?today\??$|^today'?s? (plan|schedule|events)\??$/i.test(text)) return one({ tool: 'query', what: 'today' }, 0.95);
  if (/^(what'?s|what is|show)?\s*(on\s+)?(this|the)\s+week\??$|^week\??$/i.test(text)) return one({ tool: 'query', what: 'week' }, 0.95);
  if (/^(what do we need|grocery list|groceries|shopping list|show (the )?list|list)\??$/i.test(text)) return one({ tool: 'query', what: 'groceries' }, 0.95);
  if (/^(todos|to ?dos|tasks|what'?s (left|pending)|open tasks)\??$/i.test(text)) return one({ tool: 'query', what: 'todos' }, 0.95);
  const spendQ = /^(?:how much (?:did|have) we spen[dt]|spending|spend)(?: (?:this|the) (week|month))?(?: on ([a-z ]+?))?(?: (?:this|the) (week|month))?\??$/i.exec(text);
  if (spendQ) {
    const range = (spendQ[1] ?? spendQ[3] ?? 'month').toLowerCase() as 'week' | 'month';
    const cat = spendQ[2] ? ctx.categories.find((c) => c.toLowerCase() === spendQ[2].trim().toLowerCase()) : undefined;
    return one({ tool: 'query', what: 'spending', range, category: cat }, 0.9);
  }

  // Changes to existing things ("move the dentist to wed 4pm") must not become new events.
  if (/^(?:(?:can|could) (?:we|you) |please )?(?:move|reschedule|change|push|postpone|delay|cancel|bring forward|shift)\b/i.test(text)) return NONE;

  // Todos: "todo ...", "remind me to ...", "remind Jordan to ..."
  const todo = /^(?:todo|to do|task|reminder)[:\s]+(.+)$/i.exec(text) ?? /^remind (\w+) to (.+)$/i.exec(text);
  if (todo) {
    const isRemind = todo.length === 3;
    const assignee = isRemind ? matchMember(todo[1], ctx) : undefined;
    let body = isRemind ? todo[2] : todo[1];
    const due = findDate(body, ctx);
    if (due) body = stripPhrase(body, due.text);
    const title = capitalize(tidyTitle(body));
    if (!title) return NONE;
    const a: Action = { tool: 'add_todo', title };
    if (assignee) a.assignee = assignee;
    if (due) a.due = due.hasTime ? toIsoLocal(due.date, ctx.tz) : toDateLocal(due.date, ctx.tz);
    return one(a, isRemind && !assignee ? 0.6 : 0.9);
  }

  // Done: "done passport"
  const done = /^(?:done|finished|completed|did)[:\s]+(.+)$/i.exec(text);
  if (done && !findAmount(done[1])) return one({ tool: 'complete_todo', match: tidyTitle(done[1]) }, 0.85);

  const money = findAmount(text);
  const when = findDate(text, ctx);

  // Grocery check-off: "got milk and eggs"
  const got = /^(?:got|picked up|have)\s+(.+)$/i.exec(text);
  if (got && !money) {
    const items = splitItems(got[1]).map((i) => i.item);
    if (items.length) return one({ tool: 'check_grocery', items }, 0.85);
  }

  // Grocery add: "need milk", "buy eggs, bread", "we're out of rice"
  const need = /^(?:we\s+)?(?:need|buy|get|add|pick up|grab|(?:we'?re|we are|i'?m|i am)?\s*out of)\s+(?!to\b)(.+?)(?:\s+(?:to|on) (?:the )?(?:list|groceries|grocery list|shopping list))?$/i.exec(text);
  if (need && !money?.explicit && !(when && when.hasTime)) {
    const items = splitItems(need[1]);
    if (items.length) return one({ tool: 'add_grocery', items }, 0.9);
  }

  // Money: "84.20 costco", "paid $40 for gas yesterday", "salary 5200"
  if (money) {
    const income = /\b(salary|paycheck|pay ?check|payroll|got paid|income|bonus|refund|reimburse(?:d|ment)?)\b/i.test(text);
    const verb = /^(spent|paid|pay|bought|cost|charged|expense)\b/i.test(text);
    const startsWithAmount = text.startsWith(money.match) || /^[$€£]/.test(text);
    if (income || verb || startsWithAmount || money.explicit) {
      let rest = stripPhrase(text, money.match);
      let date = toDateLocal(ctx.now, ctx.tz);
      if (when && !when.hasTime) {
        rest = stripPhrase(rest, when.text);
        date = toDateLocal(when.date, ctx.tz);
      } else if (/\byesterday\b/i.test(rest)) {
        date = toDateLocal(addDays(ctx.now, -1, ctx.tz), ctx.tz);
        rest = stripPhrase(rest, 'yesterday');
      }
      rest = rest.replace(/^(spent|paid|pay|bought|cost|charged|expense|got paid|got)\b/i, '').trim();
      rest = tidyTitle(rest.replace(/^(at|on|for|to|from)\s+/i, ''));
      const category = income
        ? (guessCategory(rest, ctx.learnedMerchants, ctx.categories) ?? (ctx.categories.includes('Salary') ? 'Salary' : 'Other'))
        : (guessCategory(rest, ctx.learnedMerchants, ctx.categories) ?? 'Other');
      const a: Action = {
        tool: 'add_transaction',
        type: income ? 'income' : 'expense',
        amount: money.amount,
        currency: money.currency ?? ctx.currency,
        category,
        date,
      };
      if (rest) a.merchant = capitalize(rest);
      return one(a, category === 'Other' ? 0.8 : 0.9);
    }
  }

  // Events: anything with a day and/or time left over, e.g. "dentist tue 3pm for Riley"
  if (when && (when.hasDay || when.hasTime)) {
    const title = capitalize(tidyTitle(stripPhrase(text, when.text)));
    if (title && title.length <= 120) {
      const a: Action = { tool: 'add_event', title, start: when.hasTime ? toIsoLocal(when.date, ctx.tz) : toDateLocal(when.date, ctx.tz) };
      if (!when.hasTime) a.all_day = true;
      return one(a, when.hasTime ? 0.8 : 0.7);
    }
  }

  // A bare short list with no numbers is probably groceries: "milk, eggs, bread"
  if (/,/.test(text) && !/\d/.test(text) && text.length < 120) {
    const items = splitItems(text);
    if (items.length >= 2 && items.every((i) => i.item.split(' ').length <= 3)) return one({ tool: 'add_grocery', items }, 0.6);
  }

  return NONE;
}
