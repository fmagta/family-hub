// In-memory Platform for tests.
import { createHash } from 'node:crypto';
import type { Calendar, CalendarEventInput, HttpRequest, HttpResponse, Platform, Row, Table } from '../src/platform';
import { TABLES } from '../src/store/schema';
import { safeCell } from '../src/store/cells';
import { SETTING_DEFAULTS } from '../src/config';
import type { Inbound } from '../src/types';
import type { Hooks } from '../src/app';

export class MemTable implements Table {
  rows: Row[] = [];
  private n = 0;
  /** Test hook: throw on inserts once this many more have succeeded. */
  failAfter: number | null = null;
  /** Test hook: throw on every update. */
  failUpdates = false;
  constructor(readonly name: string) {}
  all() {
    return this.rows.map((r) => ({ ...r }));
  }
  insert(row: Row) {
    if (this.failAfter !== null && this.failAfter-- <= 0) throw new Error(`${this.name} insert failed (test)`);
    const cols = TABLES[this.name as keyof typeof TABLES];
    const full: Row = { ...Object.fromEntries(cols.map((c) => [c, ''])), ...row };
    if (!full.id) full.id = `${this.name[0].toLowerCase()}${++this.n}`;
    // Same protection as the real Sheet store.
    this.rows.push(Object.fromEntries(Object.entries(full).map(([k, v]) => [k, safeCell(v)])));
    return { ...full };
  }
  update(id: string, patch: Row) {
    if (this.failUpdates) throw new Error(`${this.name} update failed (test)`);
    const r = this.rows.find((x) => x.id === id);
    if (r) for (const [k, v] of Object.entries(patch)) if (k !== 'id') r[k] = safeCell(v);
  }
}

export interface FakeCall {
  url: string;
  req?: HttpRequest;
}

export class FakePlatform implements Platform {
  tables = new Map<string, MemTable>();
  propsMap = new Map<string, string>();
  cacheMap = new Map<string, string>();
  events = new Map<string, CalendarEventInput>();
  receipts: string[] = [];
  calls: FakeCall[] = [];
  logs: string[] = [];
  clock: Date;
  /** Return a response for an outbound HTTP call, keyed by URL substring. */
  responder: (url: string, req?: HttpRequest) => HttpResponse = () => ({ status: 404, text: '' });
  private ids = 0;

  constructor(now = '2026-10-15T10:00:00-07:00') {
    this.clock = new Date(now);
    for (const name of Object.keys(TABLES)) this.tables.set(name, new MemTable(name));
    for (const [k, v] of Object.entries(SETTING_DEFAULTS)) this.tables.get('Settings')!.rows.push({ id: k, value: v.value, help: '' });
  }

  http = {
    fetch: (url: string, req?: HttpRequest) => {
      this.calls.push({ url, req });
      return this.responder(url, req);
    },
    fetchBase64: (url: string) => {
      this.calls.push({ url });
      return { status: 200, base64: 'aW1hZ2U=', mimeType: 'image/jpeg' };
    },
  };

  props = {
    get: (k: string) => this.propsMap.get(k) ?? null,
    set: (k: string, v: string) => void this.propsMap.set(k, v),
    del: (k: string) => void this.propsMap.delete(k),
    keys: () => [...this.propsMap.keys()],
  };

  cache = {
    get: (k: string) => this.cacheMap.get(k) ?? null,
    put: (k: string, v: string) => void this.cacheMap.set(k, v),
  };

  store = { table: (name: string) => this.tables.get(name)! };

  /** Test hook: every Calendar call throws. */
  calendarDown = false;

  calendar: Calendar = {
    create: (ev) => {
      if (this.calendarDown) throw new Error('calendar 403 (test)');
      const id = `cal${this.events.size + 1}`;
      this.events.set(id, ev);
      return id;
    },
    update: (id, ev) => {
      if (this.calendarDown) throw new Error('calendar 403 (test)');
      this.events.set(id, ev);
    },
    remove: (id) => {
      if (this.calendarDown) throw new Error('calendar 403 (test)');
      this.events.delete(id);
    },
  };

  files = {
    saveReceipt: (name: string) => {
      this.receipts.push(name);
      return `https://drive.example/${name}`;
    },
  };

  now = () => new Date(this.clock);
  sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
  uuid = () => `00000000-0000-4000-8000-${String(++this.ids).padStart(12, '0')}`;
  log = (m: string) => void this.logs.push(m);

  rows(name: string) {
    return this.tables.get(name)!.rows;
  }

  setSetting(key: string, value: string) {
    this.tables.get('Settings')!.rows.find((r) => r.id === key)!.value = value;
  }

  addMember(name: string, telegram_id: string, role: 'admin' | 'member' = 'member', email = '') {
    return this.store.table('Members').insert({ name, telegram_id, email, role, joined_at: '' });
  }
}

let ext = 0;
export function tg(text: string, from = '111', extra: Partial<Inbound> = {}): Inbound {
  return { channel: 'telegram', senderKey: from, senderName: 'Alex', isGroup: false, replyChat: from, externalId: String(++ext), text, attachments: [], ...extra };
}

export const hooks: Hooks = { version: 'test', botUsername: () => 'family_bot', shareCalendar: (e) => `shared ${e}` };

/** A Gemini response that calls the given tools. */
export function geminiCalls(...calls: { name: string; args: unknown }[]): HttpResponse {
  return { status: 200, text: JSON.stringify({ candidates: [{ content: { parts: calls.map((c) => ({ functionCall: c })) } }] }) };
}
