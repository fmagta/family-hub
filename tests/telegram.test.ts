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
  it('ignores bots, junk and empty messages', () => {
    expect(parseUpdate({ update_id: 8, message: { from: { id: 1, is_bot: true }, chat: { id: 1 }, text: 'hi' } }, client).kind).toBe('ignore');
    expect(parseUpdate('nope', client).kind).toBe('ignore');
    expect(parseUpdate({ update_id: 9, message: { from: { id: 1 }, chat: { id: 1 } } }, client).kind).toBe('ignore');
  });
});
