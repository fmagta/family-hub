import { beforeEach, describe, expect, it } from 'vitest';
import { handleInbound } from '../src/app';
import { monthlyDigest, tick } from '../src/digests';
import { loadSettings, SECRET } from '../src/config';
import { FakePlatform, hooks, tg } from './fakes';

let p: FakePlatform;
const say = (t: string) => handleInbound(p, tg(t), hooks);

beforeEach(() => {
  p = new FakePlatform('2026-10-15T06:00:00-07:00');
  p.addMember('Alex', '111', 'admin');
  p.addMember('Sam', '222');
});

describe('tick', () => {
  it('reminds once before an event, to every member', () => {
    say('dentist today at 9am');
    p.clock = new Date('2026-10-15T07:30:00-07:00');
    expect(tick(p).filter((r) => r.text.startsWith('⏰'))).toHaveLength(0);
    p.clock = new Date('2026-10-15T08:05:00-07:00');
    const r = tick(p).filter((x) => x.text.startsWith('⏰'));
    expect(r.map((x) => x.chat)).toEqual(['111', '222']);
    expect(r[0].text).toBe('⏰ Dentist at 9:00 AM');
    expect(tick(p).filter((x) => x.text.startsWith('⏰'))).toHaveLength(0);
  });

  it('sends to the group chat when one is set', () => {
    p.props.set(SECRET.groupChatId, '-100');
    p.clock = new Date('2026-10-15T07:01:00-07:00');
    expect(tick(p).map((r) => r.chat)).toEqual(['-100']);
  });

  it('sends the daily digest once, at the digest hour', () => {
    say('need milk');
    expect(tick(p)).toHaveLength(0); // 6am, before digest_hour 7
    p.clock = new Date('2026-10-15T07:01:00-07:00');
    const r = tick(p);
    expect(r).toHaveLength(2);
    expect(r[0].text).toContain('1 item on the grocery list');
    expect(tick(p)).toHaveLength(0);
  });

  it('nudges overdue todos once a day', () => {
    say('remind Sam to renew passport by yesterday');
    p.store.table('Todos').update(p.rows('Todos')[0].id, { due: '2026-10-14' });
    p.props.set('LAST_DAILY', '2026-10-15');
    const r = tick(p);
    expect(r).toEqual([{ chat: '222', text: expect.stringContaining('Overdue: Renew passport') }]);
    expect(tick(p)).toHaveLength(0);
  });

  it('sends the weekly summary on the configured day', () => {
    p.clock = new Date('2026-10-17T12:00:00-07:00'); // Saturday
    say('40 gas');
    say('25 lunch');
    p.clock = new Date('2026-10-18T08:00:00-07:00'); // Sunday
    say('25 lunch'); // today's spending waits for next week's report
    const r = tick(p);
    expect(r.some((x) => x.text.includes('Last 7 days you spent $65.00'))).toBe(true);
    expect(r.some((x) => x.text.includes('No messages went to an AI provider'))).toBe(true);
  });
});

describe('lost messages', () => {
  it('tells the sender to resend a message the 6-minute limit cut off, once', () => {
    // Clock starts at 06:00 PDT = 13:00Z. The row is 5 minutes old, so it may still be in progress.
    p.store.table('Messages').insert({ at: '2026-10-15T12:55:00.000Z', channel: 'telegram', sender: 'Sam', member_id: p.rows('Members')[1].id, text: 'dentist thu 4pm', handled_by: '', records: '', status: 'received' });
    expect(tick(p)).toEqual([]);
    p.clock = new Date('2026-10-15T13:10:00.000Z');
    expect(tick(p)).toEqual([{ chat: '222', text: 'I may have missed your message "dentist thu 4pm". Please send it again.' }]);
    expect(p.rows('Messages')[0].status).toBe('lost');
    expect(tick(p)).toEqual([]);
  });
});

describe('monthly digest', () => {
  it('reports the previous month', () => {
    p.clock = new Date('2026-09-20T12:00:00-07:00');
    say('salary 5000');
    say('1200 rent');
    p.clock = new Date('2026-10-01T08:00:00-07:00');
    const [r] = monthlyDigest(p, loadSettings(p));
    expect(r.text).toContain('September 2026');
    expect(r.text).toContain('Net: $3,800.00');
    expect(r.text).toContain('Housing: $1,200.00 (100%)');
  });
});
