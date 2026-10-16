import { describe, expect, it } from 'vitest';
import { InvalidAction, validateAction } from '../src/llm/tools';
import { DEFAULT_CATEGORIES } from '../src/config';

const v = (name: string, args: unknown) => validateAction(name, args, { tz: 'America/Los_Angeles', categories: DEFAULT_CATEGORIES });

describe('validateAction', () => {
  it('rejects unknown tools', () => expect(() => v('delete_all', {})).toThrow(InvalidAction));
  it('rejects bad amounts', () => {
    for (const amount of [0, -1, 1e9, 'abc', null]) expect(() => v('add_transaction', { type: 'expense', amount, category: 'Other' })).toThrow(InvalidAction);
  });
  it('maps unknown categories to Other and rounds amounts', () => {
    expect(v('add_transaction', { type: 'expense', amount: '12.345', category: 'Yachts' })).toEqual({ tool: 'add_transaction', type: 'expense', amount: 12.35, category: 'Other' });
  });
  it('rejects invalid dates', () => expect(() => v('add_event', { title: 'x', start: 'tomorrow' })).toThrow(InvalidAction));
  it('marks date-only events all day', () => expect(v('add_event', { title: 'Trip', start: '2026-11-02' })).toMatchObject({ all_day: true }));
  it('strips control characters and caps length', () => {
    const a = v('add_todo', { title: 'a\u0000b'.padEnd(500, 'x') }) as { title: string };
    expect(a.title.startsWith('a b')).toBe(true);
    expect(a.title.length).toBe(200);
  });
  it('caps grocery list size', () => {
    const a = v('add_grocery', { items: Array.from({ length: 50 }, (_, i) => ({ item: `i${i}` })) }) as { items: unknown[] };
    expect(a.items).toHaveLength(30);
  });
  it('accepts plain strings as grocery items', () => expect(v('add_grocery', { items: ['milk'] })).toEqual({ tool: 'add_grocery', items: [{ item: 'milk' }] }));
});
