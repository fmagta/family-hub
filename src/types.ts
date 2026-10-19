// Domain types shared by the parser, the LLM router and the handlers.

export type Channel = 'telegram' | 'email';

export interface Attachment {
  mimeType: string;
  /** Base64 data. Loaded lazily by the channel so we only download when needed. */
  load: () => string;
  name?: string;
}

export interface Inbound {
  channel: Channel;
  /** Telegram user id or email address. */
  senderKey: string;
  /** Display name from the channel, used when someone joins. */
  senderName: string;
  isGroup: boolean;
  /** Where replies for this message go (Telegram chat id). Empty for email. */
  replyChat: string;
  /** Channel message id, used for de-duplication. */
  externalId: string;
  text: string;
  attachments: Attachment[];
  /** Set for message kinds the bot can't read yet (voice, sticker, file...). The value is the kind. */
  unsupported?: string;
}

export interface Member {
  id: string;
  name: string;
  telegram_id: string;
  email: string;
  role: 'admin' | 'member';
}

export type TxType = 'income' | 'expense';

export type Action =
  | { tool: 'add_event'; title: string; start: string; end?: string; all_day?: boolean; location?: string; remind_min?: number }
  | { tool: 'update_event'; match: string; title?: string; start?: string; end?: string; location?: string }
  | { tool: 'add_transaction'; type: TxType; amount: number; currency?: string; category?: string; merchant?: string; date?: string; note?: string }
  | { tool: 'add_todo'; title: string; assignee?: string; due?: string }
  | { tool: 'complete_todo'; match: string }
  | { tool: 'add_grocery'; items: { item: string; qty?: string }[] }
  | { tool: 'check_grocery'; items: string[] }
  | { tool: 'query'; what: 'today' | 'week' | 'events' | 'todos' | 'groceries' | 'spending'; range?: 'today' | 'week' | 'month'; category?: string };

export type ToolName = Action['tool'];

export type Command =
  | 'start' | 'help' | 'invite' | 'members' | 'remove' | 'undo' | 'leaks' | 'here'
  | 'private' | 'cat' | 'about' | 'share' | 'email';

export interface ParseResult {
  /** Actions found by the rules parser. */
  actions: Action[];
  /** 0..1. Below the threshold the router asks the LLM. */
  confidence: number;
}

/** A record a handler created or changed, so /undo can reverse it. */
export interface RecordRef {
  table: string;
  id: string;
  op: 'add' | 'check' | 'done' | 'update';
  /** For 'update': the previous values to restore. */
  before?: Record<string, unknown>;
}

export interface HandledBy {
  /** 'rules', or a provider id like 'gemini'. */
  via: string;
  model?: string;
  /** Short data-policy label shown to the user, e.g. "may be used by Google". */
  policy?: string;
}
