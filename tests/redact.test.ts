import { describe, expect, it } from 'vitest';
import { redact, restoreNames } from '../src/llm/redact';

describe('redact', () => {
  it.each([
    ['card 4111-1111-1111-1111 declined', 'card [CARD] declined'],
    ['call (425) 555-1234 or +44 20 7946 0958', 'call [PHONE] or [PHONE]'],
    ['mail me at a.b+c@example.co.uk', 'mail me at [EMAIL]'],
    ['account 12345678901', 'account [NUMBER]'],
    ['ssn 123-45-6789', 'ssn [ID]'],
    ['party at 4500 NE 8th Avenue tonight', 'party at [ADDRESS] tonight'],
    ['IBAN GB82 WEST 1234 5698 7654 32', 'IBAN [ACCOUNT]'],
    ['see https://evil.example/x?y=1', 'see [LINK]'],
  ])('%s', (input, out) => expect(redact(input, []).text).toBe(out));

  it('keeps ordinary amounts, dates and times', () => {
    expect(redact('paid 1,250.00 on 2026-10-15 at 3pm, 2 bags', []).text).toBe('paid 1,250.00 on 2026-10-15 at 3pm, 2 bags');
  });

  it('replaces names with placeholders and restores them', () => {
    const r = redact('Riley and jordan have soccer; Jordana too', ['Jordan', 'Riley']);
    expect(r.text).toBe('P2 and P1 have soccer; Jordana too');
    expect(restoreNames({ title: 'Soccer for P2', who: ['P1'], P3: 'P3' }, r.names)).toEqual({ title: 'Soccer for Riley', who: ['Jordan'], P3: 'P3' });
  });
});
