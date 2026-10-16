// Polls the hub's inbox through the Gmail REST API with the gmail.modify scope (read + label, never send or delete).
import type { GmailMessage } from '../channels/gmail';

const API = 'https://gmail.googleapis.com/gmail/v1/users/me';
export const DONE_LABEL = 'FamilyHub-done';
const LABEL_PROP = 'GMAIL_DONE_LABEL_ID';

function call(path: string, method: 'get' | 'post' = 'get', body?: unknown): any {
  const res = UrlFetchApp.fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${ScriptApp.getOAuthToken()}` },
    contentType: body ? 'application/json' : undefined,
    payload: body ? JSON.stringify(body) : undefined,
    muteHttpExceptions: true,
  });
  const code = res.getResponseCode();
  if (code < 200 || code >= 300) throw new Error(`gmail ${code}: ${res.getContentText().slice(0, 200)}`);
  return JSON.parse(res.getContentText() || '{}');
}

export function ensureDoneLabel(): string {
  const props = PropertiesService.getScriptProperties();
  const known = props.getProperty(LABEL_PROP);
  if (known) return known;
  const labels: { id: string; name: string }[] = call('/labels').labels ?? [];
  const id = labels.find((l) => l.name === DONE_LABEL)?.id ?? call('/labels', 'post', { name: DONE_LABEL, labelListVisibility: 'labelShow', messageListVisibility: 'show' }).id;
  props.setProperty(LABEL_PROP, id);
  return id;
}

export function listNew(max = 10): string[] {
  const q = encodeURIComponent(`in:inbox is:unread -label:${DONE_LABEL} newer_than:3d`);
  return (call(`/messages?q=${q}&maxResults=${max}`).messages ?? []).map((m: { id: string }) => m.id);
}

export function getMessage(id: string): GmailMessage {
  return call(`/messages/${encodeURIComponent(id)}?format=full`);
}

export function getAttachment(messageId: string, attachmentId: string): string {
  return call(`/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`).data ?? '';
}

export function markDone(id: string): void {
  call(`/messages/${encodeURIComponent(id)}/modify`, 'post', { addLabelIds: [ensureDoneLabel()], removeLabelIds: ['UNREAD'] });
}
