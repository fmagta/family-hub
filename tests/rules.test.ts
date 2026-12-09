import { describe, expect, it } from 'vitest';
import { parseCommand, parseRules, type RulesContext } from '../src/parse/rules';
import { DEFAULT_CATEGORIES } from '../src/config';

// Thursday 2026-10-15 10:00 in Los Angeles (PDT, -07:00).
const ctx: RulesContext = {
  now: new Date('2026-10-15T10:00:00-07:00'),
  tz: 'America/Los_Angeles',
  currency: 'USD',
  senderName: 'Alex',
  memberNames: ['Alex', 'Sam'],
  learnedMerchants: { 'pet smart': 'Kids' },
  categories: DEFAULT_CATEGORIES,
};

const p = (t: string) => parseRules(t, ctx);
const a = (t: string) => p(t).actions[0];

describe('money', () => {
  it.each([
    ['84.20 costco', { tool: 'add_transaction', type: 'expense', amount: 84.2, merchant: 'Costco', category: 'Groceries', date: '2026-10-15', currency: 'USD' }],
    ['paid $40 for gas', { type: 'expense', amount: 40, category: 'Transport' }],
    ['spent 12.50 at starbucks', { amount: 12.5, merchant: 'Starbucks', category: 'Dining' }],
    ['$1,250 rent', { amount: 1250, category: 'Housing' }],
    ['salary 5200', { type: 'income', amount: 5200, category: 'Salary' }],
    ['got paid 3,100.55', { type: 'income', amount: 3100.55 }],
    ['spent 30 at pet smart', { category: 'Kids' }],
    ['spent 20 eur on lunch', { currency: 'EUR', category: 'Dining' }],
    ['paid 60 dentist yesterday', { date: '2026-10-14', category: 'Health' }],
    ['45 random thing', { amount: 45, category: 'Other', merchant: 'Random thing' }],
  ])('%s', (text, expected) => {
    expect(a(text)).toMatchObject(expected);
    expect(p(text).confidence).toBeGreaterThanOrEqual(0.75);
  });
});

describe('groceries', () => {
  it.each([
    ['need milk', [{ item: 'milk' }]],
    ['buy eggs, bread and butter', [{ item: 'eggs' }, { item: 'bread' }, { item: 'butter' }]],
    ["we're out of rice", [{ item: 'rice' }]],
    ['add 2 bananas to the list', [{ item: 'bananas', qty: '2' }]],
    ['need 1 dozen eggs', [{ item: 'eggs', qty: '1 dozen' }]],
  ])('%s', (text, items) => {
    expect(a(text)).toEqual({ tool: 'add_grocery', items });
  });

  it('checks items off', () => {
    expect(a('got milk and eggs')).toEqual({ tool: 'check_grocery', items: ['milk', 'eggs'] });
  });

  it('treats a bare list as low-confidence groceries', () => {
    const r = p('milk, eggs, bread');
    expect(r.actions[0]).toMatchObject({ tool: 'add_grocery' });
    expect(r.confidence).toBeLessThan(0.75);
  });

  it('does not treat "need to" as groceries', () => {
    expect(a('need to call the plumber')).toBeUndefined();
  });
});

describe('todos', () => {
  it('todo with due date', () => {
    expect(a('todo renew passport by friday')).toEqual({ tool: 'add_todo', title: 'Renew passport', due: '2026-10-16' });
  });
  it('remind me', () => {
    expect(a('remind me to call mom tomorrow at 6pm')).toEqual({ tool: 'add_todo', title: 'Call mom', assignee: 'Alex', due: '2026-10-16T18:00:00-07:00' });
  });
  it('remind a member', () => {
    expect(a('remind Sam to pay the water bill')).toMatchObject({ tool: 'add_todo', assignee: 'Sam', title: 'Pay the water bill' });
  });
  it('remind an unknown name is low confidence', () => {
    expect(p('remind Bob to bring chairs').confidence).toBeLessThan(0.75);
  });
  it('done', () => {
    expect(a('done passport')).toEqual({ tool: 'complete_todo', match: 'passport' });
  });
});

describe('events', () => {
  it('weekday and time', () => {
    expect(a('dentist tue 3pm')).toEqual({ tool: 'add_event', title: 'Dentist', start: '2026-10-20T15:00:00-07:00' });
  });
  it('assumes pm for small hours', () => {
    expect(a('soccer practice tomorrow at 5')).toEqual({ tool: 'add_event', title: 'Soccer practice', start: '2026-10-16T17:00:00-07:00' });
  });
  it('keeps who it is for in the title', () => {
    expect(a('dentist for Riley on Tuesday at 3:30pm')).toMatchObject({ title: 'Dentist for Riley', start: '2026-10-20T15:30:00-07:00' });
  });
  it('date only is all day', () => {
    expect(a('school picture day Nov 2')).toEqual({ tool: 'add_event', title: 'School picture day', start: '2026-11-02', all_day: true });
  });
  it('crosses DST correctly', () => {
    expect(a('flight Nov 5 at 9am')).toMatchObject({ start: '2026-11-05T09:00:00-08:00' });
  });
  it('"get kids at 3pm" is an event, not groceries', () => {
    expect(a('get kids at 3pm')).toMatchObject({ tool: 'add_event' });
  });
});

describe('queries', () => {
  it.each([
    ["what's today?", { what: 'today' }],
    ['this week', { what: 'week' }],
    ['what do we need', { what: 'groceries' }],
    ['todos', { what: 'todos' }],
    ['how much did we spend this month', { what: 'spending', range: 'month' }],
    ['how much did we spend on dining this week', { what: 'spending', range: 'week', category: 'Dining' }],
  ])('%s', (text, expected) => {
    expect(a(text)).toMatchObject({ tool: 'query', ...expected });
  });
});

describe('falls through to AI', () => {
  it.each(['can you move the dentist to thursday', 'move the dentist to wednesday 4pm', 'reschedule soccer to sat 10am', 'cancel swim tomorrow', 'hello', 'Jordan has a fever, cancel swim'])('%s', (t) => {
    expect(p(t).confidence).toBeLessThan(0.75);
  });
});

describe('commands', () => {
  it('parses admin commands', () => {
    expect(parseCommand('/start ABC123')).toEqual({ cmd: 'start', args: 'ABC123' });
    expect(parseCommand('/leaks@family_bot 30')).toEqual({ cmd: 'leaks', args: '30' });
  });
  it('rewrites intent commands', () => {
    expect(parseCommand('/buy milk')).toEqual({ rewrite: 'buy milk' });
    expect(parseCommand('/spent 20 lunch')).toEqual({ rewrite: 'spent 20 lunch' });
    expect(parseCommand('/event dentist tue 3pm')).toEqual({ rewrite: 'dentist tue 3pm' });
  });
  it('unknown command shows help', () => {
    expect(parseCommand('/whatever')).toEqual({ cmd: 'help', args: '' });
  });
  it('plain text is not a command', () => {
    expect(parseCommand('need milk')).toBeNull();
  });
});
