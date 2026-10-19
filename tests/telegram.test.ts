import { describe, expect, it } from 'vitest';
import { parseUpdate } from '../src/channels/telegram';

const client = { fileBase64: () => ({ mimeType: 'image/jpeg', base64: 'eA==' }) };

describe('parseUpdate', () => {
  it('parses a text message', () => {
    const u = parseUpdate({ update_id: 5, message: { message_id: 1, from: { id: 42, first_name: 'Sam' }, chat: { id: 42, type: 'private' }, text: 'need milk' } }, client);
    expect(u).toMatchObject({ kind: 'message', inbound: { senderKey: '42', senderName: 'Sam', text: 'need milk', isGroup: false, externalId: '5' } });
  });
  it('takes the largest photo and the caption', () => {
    const u = parseUpdate({ update_id: 6, message: { from: { id: 1 }, chat: { id: -9, type: 'group' }, caption: 'costco', photo: [{ file_id: 's' }, { file_id: 'L' }] } }, client);
    if (u.kind !== 'message') throw new Error();
    expect(u.inbound.isGroup).toBe(true);
    expect(u.inbound.attachments[0].load()).toBe('eA==');
  });
  it('parses an undo button press', () => {
    expect(parseUpdate({ update_id: 7, callback_query: { id: 'c', from: { id: 1 }, data: 'u:m5', message: { message_id: 3, chat: { id: 1 } } } }, client))
      .toEqual({ kind: 'undo', callbackId: 'c', senderKey: '1', msgId: 'm5', chat: '1', messageId: 3 });
  });
  it.each([
    ['voice', { voice: { file_id: 'v' } }],
    ['video_note', { video_note: { file_id: 'v' } }],
    ['sticker', { sticker: { file_id: 's' } }],
    ['animation', { animation: { file_id: 'a' }, document: { file_id: 'a', mime_type: 'video/mp4' } }],
    ['venue', { venue: { title: 'x' }, location: { latitude: 1, longitude: 2 } }],
    ['location', { location: { latitude: 1, longitude: 2 } }],
    ['contact', { contact: { phone_number: '1' } }],
    ['poll', { poll: { id: 'p' } }],
    ['dice', { dice: { value: 3 } }],
    ['document', { document: { file_id: 'd', mime_type: 'application/pdf' } }],
  ])('flags %s as unsupported', (kind, extra) => {
    const u = parseUpdate({ update_id: 20, message: { from: { id: 1 }, chat: { id: 1, type: 'private' }, ...extra } }, client);
    expect(u).toMatchObject({ kind: 'message', inbound: { unsupported: kind, text: '' } });
  });

  it('a captioned file is handled as its caption', () => {
    const u = parseUpdate({ update_id: 21, message: { from: { id: 1 }, chat: { id: 1 }, caption: 'field trip thu bring $10', document: { file_id: 'd', mime_type: 'application/pdf' } } }, client);
    if (u.kind !== 'message') throw new Error();
    expect(u.inbound.text).toBe('field trip thu bring $10');
    expect(u.inbound.unsupported).toBeUndefined();
  });

  it('regression: service messages stay ignored, so joining a group gets no reply', () => {
    for (const extra of [{ new_chat_members: [{ id: 9 }] }, { left_chat_member: { id: 9 } }, { pinned_message: { message_id: 1 } }, { new_chat_title: 'Fam' }]) {
      expect(parseUpdate({ update_id: 22, message: { from: { id: 1 }, chat: { id: -5, type: 'group' }, ...extra } }, client).kind).toBe('ignore');
    }
  });

  it('ignores bots, junk and empty messages', () => {
    expect(parseUpdate({ update_id: 8, message: { from: { id: 1, is_bot: true }, chat: { id: 1 }, text: 'hi' } }, client).kind).toBe('ignore');
    expect(parseUpdate('nope', client).kind).toBe('ignore');
    expect(parseUpdate({ update_id: 9, message: { from: { id: 1 }, chat: { id: 1 } } }, client).kind).toBe('ignore');
  });
});
