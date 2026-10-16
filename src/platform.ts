// The only seam between the core logic and Google Apps Script.
// src/gas/*.ts implements these with Apps Script services; tests/fakes.ts implements them in memory.

export interface HttpResponse {
  status: number;
  text: string;
}

export interface HttpRequest {
  method?: 'get' | 'post';
  headers?: Record<string, string>;
  /** JSON body. Serialized by the implementation. */
  json?: unknown;
}

export interface Http {
  fetch(url: string, req?: HttpRequest): HttpResponse;
  /** Raw bytes as base64, for Telegram file downloads. */
  fetchBase64(url: string): { status: number; base64: string; mimeType: string };
}

/** Script Properties: secrets and small private state. Never visible in the Sheet. */
export interface Props {
  get(key: string): string | null;
  set(key: string, value: string): void;
  del(key: string): void;
  keys(): string[];
}

/** Short-lived cache (de-duplication, rate limits). */
export interface Cache {
  get(key: string): string | null;
  put(key: string, value: string, ttlSeconds: number): void;
}

export type Row = Record<string, string>;

export interface Table {
  readonly name: string;
  all(): Row[];
  /** Appends a row and returns it with a generated id. */
  insert(row: Row): Row;
  update(id: string, patch: Row): void;
}

export interface Store {
  table(name: string): Table;
}

export interface CalendarEventInput {
  title: string;
  /** The family's time zone. All-day events are dates in this zone. */
  timeZone: string;
  start: Date;
  end: Date;
  allDay: boolean;
  location?: string;
  remindMin?: number;
}

export interface Calendar {
  create(ev: CalendarEventInput): string;
  update(id: string, ev: CalendarEventInput): void;
  remove(id: string): void;
}

export interface Files {
  /** Saves a file in the receipts folder and returns a link to it. */
  saveReceipt(name: string, mimeType: string, base64: string): string;
}

export interface Platform {
  http: Http;
  props: Props;
  cache: Cache;
  store: Store;
  calendar: Calendar;
  files: Files;
  now(): Date;
  uuid(): string;
  /** Hex SHA-256 of a string, used to fingerprint images in AI_Log. */
  sha256(s: string): string;
  log(msg: string): void;
}
