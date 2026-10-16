import { describe, expect, it } from 'vitest';
import { decodeBase64Url, fromAddress, htmlToText, messageToInbound, senderVerified, type GmailPart } from '../src/channels/gmail';

const b64url = (s: string) => Buffer.from(s, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const part = (auth: string[], from = 'Sam <sam@gmail.com>'): GmailPart => ({
  headers: [...auth.map((value) => ({ name: 'Authentication-Results', value })), { name: 'From', value: from }],
});

describe('senderVerified', () => {
  it('rejects DMARC that passed for a different domain', () => {
    expect(senderVerified(part(['mx.google.com; dmarc=pass (p=REJECT) header.from=evil.com']), 'dad@gmail.com')).toBe(false);
  });
  it('rejects look-alike suffix domains', () => {
    expect(senderVerified(part(['mx.google.com; spf=pass smtp.mailfrom=x@member.com.evil.com; dkim=pass header.d=member.com.evil.com']), 'sam@member.com')).toBe(false);
  });
  it('accepts DMARC pass from Google', () => {
    expect(senderVerified(part(['mx.google.com; dkim=pass header.i=@gmail.com header.s=20230601; spf=pass (google.com: domain of sam@gmail.com designates 209.85.220.41 as permitted sender) smtp.mailfrom=sam@gmail.com; dmarc=pass (p=NONE sp=QUARANTINE dis=NONE) header.from=gmail.com']), 'sam@gmail.com')).toBe(true);
  });
  it('accepts aligned DKIM', () => {
    expect(senderVerified(part(['mx.google.com; dkim=pass header.i=@corp.example header.s=s1']), 'sam@corp.example')).toBe(true);
  });
  it('rejects a forged From with no pass', () => {
    expect(senderVerified(part(['mx.google.com; dkim=none; spf=softfail smtp.mailfrom=evil.example; dmarc=fail']), 'sam@gmail.com')).toBe(false);
  });
  it('rejects DKIM that passed for another domain', () => {
    expect(senderVerified(part(['mx.google.com; dkim=pass header.i=@evil.example; spf=pass smtp.mailfrom=x@evil.example']), 'sam@gmail.com')).toBe(false);
  });
  it('ignores results headers not written by Google', () => {
    expect(senderVerified(part(['evil.example; dmarc=pass']), 'sam@gmail.com')).toBe(false);
  });
});

describe('parsing', () => {
  it('decodes UTF-8 base64url', () => expect(decodeBase64Url(b64url('café ☕ 🎉'))).toBe('café ☕ 🎉'));
  it('extracts addresses', () => {
    expect(fromAddress('"Sam S" <Sam@Gmail.com>')).toBe('sam@gmail.com');
    expect(fromAddress('sam@gmail.com')).toBe('sam@gmail.com');
  });
  it('ignores addresses hidden in the display name', () => {
    expect(fromAddress('"Dad <dad@gmail.com>" <me@evil.com>')).toBe('me@evil.com');
    expect(fromAddress('dad@gmail.com <me@evil.com>')).toBe('');
  });
  it('turns html into text', () => expect(htmlToText('<p>Hi&nbsp;there</p><script>x()</script><div>Total: $5</div>')).toBe('Hi there\nTotal: $5'));
  it('builds an inbound message with one image', () => {
    const { inbound, verified } = messageToInbound({
      id: 'm1',
      payload: {
        ...part(['mx.google.com; dmarc=pass header.from=gmail.com']),
        headers: [...part(['mx.google.com; dmarc=pass header.from=gmail.com']).headers!, { name: 'Subject', value: 'Receipt' }],
        mimeType: 'multipart/mixed',
        parts: [
          { mimeType: 'text/plain', body: { data: b64url('Total 42.00') } },
          { mimeType: 'image/png', filename: 'logo.png', headers: [{ name: 'Content-ID', value: '<logo>' }], body: { attachmentId: 'a0', size: 50_000 } },
          { mimeType: 'image/png', filename: 'tiny.png', body: { attachmentId: 'aX', size: 900 } },
          { mimeType: 'image/png', filename: 'r.png', body: { attachmentId: 'a1', size: 80_000 } },
          { mimeType: 'image/png', filename: 'r2.png', body: { attachmentId: 'a2', size: 80_000 } },
        ],
      },
    }, (id) => `data-${id}`);
    expect(verified).toBe(true);
    expect(inbound).toMatchObject({ channel: 'email', senderKey: 'sam@gmail.com', text: 'Subject: Receipt\nTotal 42.00', externalId: 'm1' });
    expect(inbound.attachments).toHaveLength(1);
    // base64url from the Gmail API is converted to standard base64 for the AI providers.
    expect(inbound.attachments[0].load()).toBe('data+a1');
  });
});
