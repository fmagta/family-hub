// Apps Script implementation of the Platform interface.
import type { Calendar, CalendarEventInput, Files, Platform, Row, Store, Table } from '../platform';
import { TABLES, type TableName } from '../store/schema';
import { safeCell } from '../store/cells';
import { SECRET } from '../config';
import { toDateLocal } from '../time';

function sheetFor(name: string): GoogleAppsScript.Spreadsheet.Sheet {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(name);
  if (!sh) throw new Error(`Missing tab "${name}". Run Family Hub › Setup again.`);
  return sh;
}

/** Creates any missing tabs and headers. Every data cell is formatted as plain text, so Sheets never turns "2026-10-15" into a date. */
export function ensureSchema(): void {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  for (const [name, cols] of Object.entries(TABLES)) {
    let sh = ss.getSheetByName(name);
    if (!sh) sh = ss.insertSheet(name);
    const width = cols.length;
    const head = sh.getRange(1, 1, 1, width);
    const current = head.getDisplayValues()[0];
    if (current.join() !== cols.join()) {
      head.setValues([cols as unknown as string[]]).setFontWeight('bold');
      sh.setFrozenRows(1);
    }
    sh.getRange(1, 1, sh.getMaxRows(), width).setNumberFormat('@');
  }
  const first = ss.getSheetByName('Sheet1');
  if (first && ss.getSheets().length > 1 && first.getLastRow() === 0) ss.deleteSheet(first);
}

class SheetTable implements Table {
  private cache: Row[] | null = null;
  private readonly cols: readonly string[];
  constructor(readonly name: TableName) {
    this.cols = TABLES[name];
  }
  private sheet() {
    return sheetFor(this.name);
  }
  all(): Row[] {
    if (this.cache) return this.cache.map((r) => ({ ...r }));
    const sh = this.sheet();
    const last = sh.getLastRow();
    if (last < 2) return (this.cache = []);
    const values = sh.getRange(2, 1, last - 1, this.cols.length).getDisplayValues();
    this.cache = values
      .filter((v) => v[0] !== '')
      .map((v) => Object.fromEntries(this.cols.map((c, i) => [c, v[i] ?? ''])));
    return this.cache.map((r) => ({ ...r }));
  }
  insert(row: Row): Row {
    const full: Row = { ...Object.fromEntries(this.cols.map((c) => [c, ''])), ...row };
    if (!full.id) full.id = Utilities.getUuid().slice(0, 8);
    const sh = this.sheet();
    const r = sh.getLastRow() + 1;
    // A new tab has 1000 rows. Grow it before writing past the end.
    if (r > sh.getMaxRows()) {
      sh.insertRowsAfter(sh.getMaxRows(), 500);
      sh.getRange(r, 1, 500, this.cols.length).setNumberFormat('@');
    }
    sh.getRange(r, 1, 1, this.cols.length).setNumberFormat('@').setValues([this.cols.map((c) => safeCell(full[c]))]);
    this.cache = null;
    return full;
  }
  update(id: string, patch: Row): void {
    const sh = this.sheet();
    const last = sh.getLastRow();
    if (last < 2) return;
    const ids = sh.getRange(2, 1, last - 1, 1).getDisplayValues().map((v) => v[0]);
    const idx = ids.indexOf(id);
    if (idx < 0) return;
    const rowNum = idx + 2;
    const range = sh.getRange(rowNum, 1, 1, this.cols.length);
    const current = range.getDisplayValues()[0];
    const next = this.cols.map((c, i) => (c in patch && c !== 'id' ? safeCell(patch[c]) : safeCell(current[i])));
    range.setValues([next]);
    this.cache = null;
  }
}

class SheetStore implements Store {
  private tables = new Map<string, SheetTable>();
  table(name: string): Table {
    if (!(name in TABLES)) throw new Error(`unknown table ${name}`);
    let t = this.tables.get(name);
    if (!t) this.tables.set(name, (t = new SheetTable(name as TableName)));
    return t;
  }
}

/**
 * Family calendar through the Calendar REST API. CalendarApp would read all-day dates in the
 * script's fixed time zone, which puts events on the wrong day for families elsewhere.
 */
class GoogleCalendar implements Calendar {
  private base(): string {
    const id = PropertiesService.getScriptProperties().getProperty(SECRET.calendarId);
    if (!id) throw new Error('Family calendar not found. Run Setup again.');
    return `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(id)}/events`;
  }
  private call(url: string, method: 'post' | 'patch' | 'delete', body?: unknown): any {
    const res = UrlFetchApp.fetch(url, {
      method,
      contentType: body ? 'application/json' : undefined,
      payload: body ? JSON.stringify(body) : undefined,
      headers: { Authorization: `Bearer ${ScriptApp.getOAuthToken()}` },
      muteHttpExceptions: true,
    });
    const code = res.getResponseCode();
    if (code === 404 || code === 410) return null; // already gone
    if (code < 200 || code >= 300) throw new Error(`calendar ${code}: ${res.getContentText().slice(0, 200)}`);
    return JSON.parse(res.getContentText() || '{}');
  }
  private body(ev: CalendarEventInput): Record<string, unknown> {
    const when = (d: Date) => (ev.allDay ? { date: toDateLocal(d, ev.timeZone) } : { dateTime: d.toISOString(), timeZone: ev.timeZone });
    return {
      summary: ev.title,
      location: ev.location ?? '',
      start: when(ev.start),
      end: when(ev.end),
      reminders: !ev.allDay && ev.remindMin !== undefined
        ? { useDefault: false, overrides: [{ method: 'popup', minutes: Math.min(ev.remindMin, 40320) }] }
        : { useDefault: true },
    };
  }
  create(ev: CalendarEventInput): string {
    return this.call(this.base(), 'post', this.body(ev)).id;
  }
  update(id: string, ev: CalendarEventInput): void {
    this.call(`${this.base()}/${encodeURIComponent(id)}`, 'patch', this.body(ev));
  }
  remove(id: string): void {
    this.call(`${this.base()}/${encodeURIComponent(id)}`, 'delete');
  }
}

/** Receipts go to a Drive folder this script created. The drive.file scope cannot see any other file. */
class DriveFiles implements Files {
  saveReceipt(name: string, mimeType: string, base64: string): string {
    const folder = PropertiesService.getScriptProperties().getProperty(SECRET.receiptsFolderId);
    const boundary = 'fh' + Utilities.getUuid().replace(/-/g, '');
    const meta = JSON.stringify({ name, mimeType, parents: folder ? [folder] : [] });
    const body =
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n` +
      `--${boundary}\r\nContent-Type: ${mimeType}\r\nContent-Transfer-Encoding: base64\r\n\r\n${base64}\r\n--${boundary}--`;
    const res = UrlFetchApp.fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink', {
      method: 'post',
      contentType: `multipart/related; boundary=${boundary}`,
      payload: body,
      headers: { Authorization: `Bearer ${ScriptApp.getOAuthToken()}` },
      muteHttpExceptions: true,
    });
    if (res.getResponseCode() !== 200) throw new Error(`drive upload ${res.getResponseCode()}`);
    return JSON.parse(res.getContentText()).webViewLink;
  }
}

export function createDriveFolder(name: string): string {
  const res = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files?fields=id', {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder' }),
    headers: { Authorization: `Bearer ${ScriptApp.getOAuthToken()}` },
    muteHttpExceptions: true,
  });
  if (res.getResponseCode() !== 200) throw new Error(`drive folder ${res.getResponseCode()}: ${res.getContentText().slice(0, 200)}`);
  return JSON.parse(res.getContentText()).id;
}

export function gasPlatform(): Platform {
  const props = PropertiesService.getScriptProperties();
  const cache = CacheService.getScriptCache();
  return {
    http: {
      fetch(url, req = {}) {
        const res = UrlFetchApp.fetch(url, {
          method: req.method ?? 'get',
          headers: req.headers,
          contentType: req.json !== undefined ? 'application/json' : undefined,
          payload: req.json !== undefined ? JSON.stringify(req.json) : undefined,
          muteHttpExceptions: true,
        });
        return { status: res.getResponseCode(), text: res.getContentText() };
      },
      fetchBase64(url) {
        const res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
        const blob = res.getBlob();
        return { status: res.getResponseCode(), base64: Utilities.base64Encode(blob.getBytes()), mimeType: blob.getContentType() ?? '' };
      },
    },
    props: {
      get: (k) => props.getProperty(k),
      set: (k, v) => void props.setProperty(k, v),
      del: (k) => void props.deleteProperty(k),
      keys: () => props.getKeys(),
    },
    cache: {
      get: (k) => cache.get(k),
      put: (k, v, ttl) => cache.put(k, v, Math.min(ttl, 21600)),
    },
    store: new SheetStore(),
    calendar: new GoogleCalendar(),
    files: new DriveFiles(),
    now: () => new Date(),
    uuid: () => Utilities.getUuid(),
    sha256: (s) => Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8)
      .map((b) => ((b + 256) % 256).toString(16).padStart(2, '0')).join(''),
    log: (m) => console.log(m),
  };
}
