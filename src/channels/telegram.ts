// Telegram Bot API adapter: fetch updates by polling, parse them, and send replies.
import type { Http } from '../platform';
import type { Inbound } from '../types';

export interface TelegramClient {
  send(chat: string, text: string, undoId?: string): void;
  answerCallback(id: string, text: string): void;
  editMarkup(chat: string, messageId: number): void;
  getMe(): { username: string } | null;
  /** Long polling is used instead of a webhook, so the bot needs no public URL. */
  deleteWebhook(): void;
  getUpdates(offset: number): unknown[];
  fileBase64(fileId: string): { mimeType: string; base64: string } | null;
}

export type Update =
  | { kind: 'message'; inbound: Inbound }
  | { kind: 'undo'; callbackId: string; senderKey: string; msgId: string; chat: string; messageId: number }
  | { kind: 'ignore' };

const MAX_PHOTO_BYTES = 4_000_000;

export function telegramClient(http: Http, token: string): TelegramClient {
  const api = (method: string, json: unknown) => http.fetch(`https://api.telegram.org/bot${token}/${method}`, { method: 'post', json });
  return {
    send(chat, text, undoId) {
      // Telegram caps a message at 4096 characters.
      const body: Record<string, unknown> = { chat_id: chat, text: text.slice(0, 4000), disable_web_page_preview: true };
      if (undoId) body.reply_markup = { inline_keyboard: [[{ text: '↩️ Undo', callback_data: `u:${undoId}` }]] };
      api('sendMessage', body);
    },
    answerCallback(id, text) {
      api('answerCallbackQuery', { callback_query_id: id, text: text.slice(0, 190) });
    },
    editMarkup(chat, messageId) {
      api('editMessageReplyMarkup', { chat_id: chat, message_id: messageId, reply_markup: { inline_keyboard: [] } });
    },
    getMe() {
      const r = api('getMe', {});
      if (r.status !== 200) return null;
      const u = JSON.parse(r.text)?.result;
      return u?.username ? { username: u.username } : null;
    },
    deleteWebhook() {
      api('deleteWebhook', { drop_pending_updates: false });
    },
    getUpdates(offset) {
      const r = api('getUpdates', { offset, timeout: 0, limit: 50, allowed_updates: ['message', 'callback_query'] });
      if (r.status !== 200) throw new Error(`getUpdates ${r.status}: ${r.text.slice(0, 200)}`);
      return JSON.parse(r.text)?.result ?? [];
    },
    fileBase64(fileId) {
      const r = api('getFile', { file_id: fileId });
      if (r.status !== 200) return null;
      const f = JSON.parse(r.text)?.result;
      if (!f?.file_path || (f.file_size ?? 0) > MAX_PHOTO_BYTES) return null;
      const dl = http.fetchBase64(`https://api.telegram.org/file/bot${token}/${f.file_path}`);
      if (dl.status !== 200) return null;
      const ext = String(f.file_path).split('.').pop()?.toLowerCase();
      const mimeType = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
      return { mimeType, base64: dl.base64 };
    },
  };
}

/** Turns a raw update into something the app understands. Unknown shapes are ignored. */
export function parseUpdate(raw: unknown, client: Pick<TelegramClient, 'fileBase64'>): Update {
  const u = raw as Record<string, any>;
  if (!u || typeof u !== 'object' || typeof u.update_id !== 'number') return { kind: 'ignore' };

  const cb = u.callback_query;
  if (cb) {
    const data = String(cb.data ?? '');
    if (!data.startsWith('u:') || !cb.from?.id || !cb.message?.chat?.id) return { kind: 'ignore' };
    return {
      kind: 'undo', callbackId: String(cb.id), senderKey: String(cb.from.id), msgId: data.slice(2),
      chat: String(cb.message.chat.id), messageId: Number(cb.message.message_id),
    };
  }

  const m = u.message;
  if (!m || !m.from?.id || m.from.is_bot || !m.chat?.id) return { kind: 'ignore' };
  const text = String(m.text ?? m.caption ?? '');
  const attachments: Inbound['attachments'] = [];
  const photo = Array.isArray(m.photo) && m.photo.length ? m.photo[m.photo.length - 1] : null;
  const doc = m.document && String(m.document.mime_type ?? '').startsWith('image/') ? m.document : null;
  const file = photo ?? doc;
  if (file?.file_id) {
    const id = String(file.file_id);
    let cached: { mimeType: string; base64: string } | null | undefined;
    const fetchOnce = () => (cached === undefined ? (cached = client.fileBase64(id)) : cached);
    attachments.push({
      mimeType: doc ? String(doc.mime_type) : 'image/jpeg',
      load: () => {
        const f = fetchOnce();
        if (!f) throw new Error('could not download the photo');
        return f.base64;
      },
    });
  }
  // Message kinds the bot can't read yet. A caption wins: a captioned file is handled as text.
  // Service messages (someone joined, a pinned message...) match none of these and stay ignored.
  const unsupported = !text && !attachments.length ? unsupportedKind(m) : undefined;
  if (!text && !attachments.length && !unsupported) return { kind: 'ignore' };
  const name = [m.from.first_name, m.from.last_name].filter(Boolean).join(' ');
  return {
    kind: 'message',
    inbound: {
      channel: 'telegram',
      senderKey: String(m.from.id),
      senderName: name || String(m.from.username ?? ''),
      isGroup: m.chat.type === 'group' || m.chat.type === 'supergroup',
      replyChat: String(m.chat.id),
      externalId: String(u.update_id),
      text,
      attachments,
      ...(unsupported ? { unsupported } : {}),
    },
  };
}

// Order matters: an animation also carries a `document`, and a venue also carries a `location`.
const UNSUPPORTED_KINDS = ['voice', 'video_note', 'video', 'audio', 'sticker', 'animation', 'venue', 'location', 'contact', 'poll', 'dice', 'document'];

function unsupportedKind(m: Record<string, unknown>): string | undefined {
  return UNSUPPORTED_KINDS.find((k) => m[k] !== undefined && m[k] !== null);
}
