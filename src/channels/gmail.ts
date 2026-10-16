// Email adapter. Reads messages through the Gmail API (gmail.modify scope only) and checks that the
// sender's address was not forged before treating the mail as coming from a family member.
import type { Inbound } from '../types';

export interface GmailHeader {
  name: string;
  value: string;
}

export interface GmailPart {
  mimeType?: string;
  filename?: string;
  headers?: GmailHeader[];
  body?: { data?: string; attachmentId?: string; size?: number };
  parts?: GmailPart[];
}

export interface GmailMessage {
  id: string;
  payload?: GmailPart;
}

const MAX_IMAGE_BYTES = 4_000_000;
const MIN_IMAGE_BYTES = 20_000;

/** A photo someone attached on purpose, not a signature logo or an inline newsletter image. */
function isRealAttachment(p: GmailPart): boolean {
  const size = p.body?.size ?? 0;
  const disposition = (header(p, 'Content-Disposition')[0] ?? '').toLowerCase();
  const inline = disposition.startsWith('inline') || header(p, 'Content-ID').length > 0;
  return !!p.filename && !!p.body?.attachmentId && !inline && size >= MIN_IMAGE_BYTES && size <= MAX_IMAGE_BYTES;
}

export function header(part: GmailPart | undefined, name: string): string[] {
  return (part?.headers ?? []).filter((h) => h.name.toLowerCase() === name.toLowerCase()).map((h) => h.value);
}

/**
 * The single address in a From header, or '' when it is ambiguous.
 * Quoted display names are removed first, so `"Dad <dad@gmail.com>" <me@evil.com>` cannot pass as dad.
 */
export function fromAddress(from: string): string {
  const unquoted = from.replace(/"(?:[^"\\]|\\.)*"/g, ' ').replace(/\([^)]*\)/g, ' ');
  if ((unquoted.match(/@/g) ?? []).length !== 1) return '';
  const m = /<\s*([^<>\s]+@[^<>\s]+)\s*>/.exec(unquoted) ?? /([^\s<>,;]+@[^\s<>,;]+)/.exec(unquoted);
  const addr = (m?.[1] ?? '').trim().toLowerCase();
  return /^[^@\s]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(addr) ? addr : '';
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * True when Google's own Authentication-Results says the From domain is genuine:
 * DMARC passed for exactly that domain, or DKIM/SPF passed for exactly that domain.
 */
export function senderVerified(part: GmailPart | undefined, fromAddr: string): boolean {
  const domain = fromAddr.split('@')[1];
  if (!domain) return false;
  // Gmail adds its result as the top-most header; anything below could have been written by the sender.
  const results = header(part, 'Authentication-Results').find((v) => /^\s*mx\.google\.com\s*;/i.test(v));
  if (!results) return false;
  const d = esc(domain);
  const end = '(?![\\w.-])';
  const clauses = results.toLowerCase().split(';').map((c) => c.trim());
  return clauses.some((c) =>
    (/^dmarc=pass\b/.test(c) && new RegExp(`header\\.from=${d}${end}`).test(c)) ||
    (/^dkim=pass\b/.test(c) && new RegExp(`header\\.(?:i=[^\\s;@]*@|d=)${d}${end}`).test(c)) ||
    (/^spf=pass\b/.test(c) && new RegExp(`smtp\\.mailfrom=(?:[^\\s;@]*@)?${d}${end}`).test(c)),
  );
}

export function decodeBase64Url(data: string): string {
  const b64 = data.replace(/-/g, '+').replace(/_/g, '/');
  // atob is not available in Apps Script, so decode by hand into UTF-8.
  const bin = base64ToBytes(b64);
  return new TextDecoderLite().decode(bin);
}

function base64ToBytes(b64: string): number[] {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const clean = b64.replace(/[^A-Za-z0-9+/]/g, '');
  const out: number[] = [];
  let buf = 0;
  let bits = 0;
  for (const c of clean) {
    buf = (buf << 6) | chars.indexOf(c);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((buf >> bits) & 0xff);
    }
  }
  return out;
}

/** Minimal UTF-8 decoder (TextDecoder is not in the Apps Script runtime). */
class TextDecoderLite {
  decode(bytes: number[]): string {
    let s = '';
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i];
      if (b < 0x80) s += String.fromCharCode(b);
      else if (b >= 0xc0 && b < 0xe0) s += String.fromCharCode(((b & 0x1f) << 6) | (bytes[++i] & 0x3f));
      else if (b >= 0xe0 && b < 0xf0) s += String.fromCharCode(((b & 0x0f) << 12) | ((bytes[++i] & 0x3f) << 6) | (bytes[++i] & 0x3f));
      else {
        const cp = ((b & 0x07) << 18) | ((bytes[++i] & 0x3f) << 12) | ((bytes[++i] & 0x3f) << 6) | (bytes[++i] & 0x3f);
        s += String.fromCodePoint(cp);
      }
    }
    return s;
  }
}

function walk(part: GmailPart | undefined, fn: (p: GmailPart) => void): void {
  if (!part) return;
  fn(part);
  for (const c of part.parts ?? []) walk(c, fn);
}

export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
}

export function messageToInbound(
  msg: GmailMessage,
  loadAttachment: (attachmentId: string) => string,
): { inbound: Inbound; verified: boolean } {
  const from = fromAddress(header(msg.payload, 'From')[0] ?? '');
  const subject = header(msg.payload, 'Subject')[0] ?? '';
  let plain = '';
  let html = '';
  const attachments: Inbound['attachments'] = [];
  walk(msg.payload, (p) => {
    const type = (p.mimeType ?? '').toLowerCase();
    if (type === 'text/plain' && p.body?.data && !p.filename) plain += decodeBase64Url(p.body.data);
    else if (type === 'text/html' && p.body?.data && !p.filename) html += decodeBase64Url(p.body.data);
    else if (type.startsWith('image/') && isRealAttachment(p) && attachments.length < 1) {
      const id = p.body!.attachmentId!;
      attachments.push({
        mimeType: type,
        name: p.filename,
        load: () => loadAttachment(id).replace(/-/g, '+').replace(/_/g, '/'),
      });
    }
  });
  const body = (plain || htmlToText(html)).trim();
  const text = [subject && `Subject: ${subject}`, body].filter(Boolean).join('\n').slice(0, 3000);
  return {
    verified: senderVerified(msg.payload, from),
    inbound: { channel: 'email', senderKey: from, senderName: from, isGroup: false, replyChat: '', externalId: msg.id, text, attachments },
  };
}
