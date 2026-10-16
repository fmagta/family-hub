import type { Platform } from './platform';

// Non-secret settings live in the Settings tab so the family can see and edit them.
// Secrets live in Script Properties (see SECRET below) and never touch a cell.

export interface Settings {
  timezone: string;
  currency: string;
  digest_hour: number;
  weekly_day: number; // 0 = Sunday
  event_remind_min: number;
  check_every_min: 1 | 5 | 10 | 15;
  private_money: boolean;
  llm_chain: string[];
  gemini_model: string;
  gemini_tier: 'free' | 'paid';
  openrouter_model: string;
  groq_model: string;
  redact_names: string[];
  categories: string[];
}

export const DEFAULT_CATEGORIES = [
  'Groceries', 'Dining', 'Transport', 'Housing', 'Utilities', 'Health', 'Kids', 'Education',
  'Shopping', 'Entertainment', 'Travel', 'Gifts', 'Insurance', 'Subscriptions', 'Salary', 'Other',
];

export const SETTING_DEFAULTS: Record<keyof Settings, { value: string; help: string }> = {
  timezone: { value: 'America/Los_Angeles', help: 'IANA time zone, e.g. Europe/London' },
  currency: { value: 'USD', help: 'Default currency code' },
  digest_hour: { value: '7', help: 'Hour (0-23) for the daily digest' },
  weekly_day: { value: '0', help: 'Weekly summary day, 0 = Sunday' },
  event_remind_min: { value: '60', help: 'Minutes before an event to remind' },
  check_every_min: { value: '1', help: 'How often to check for messages: 1, 5, 10 or 15 minutes. Run Setup again after changing it.' },
  private_money: { value: 'off', help: 'on = money messages never go to free-tier AI' },
  llm_chain: { value: 'gemini,openrouter,groq', help: 'AI providers to try, in order. Providers without a key are skipped.' },
  gemini_model: { value: 'gemini-flash-latest', help: 'Gemini model id' },
  gemini_tier: { value: 'free', help: 'free or paid. Paid (billing on) keys are not used to improve Google products.' },
  openrouter_model: { value: '', help: 'OpenRouter model id with tool support, from openrouter.ai/models. Ids ending in ":free" cost nothing.' },
  groq_model: { value: '', help: 'Groq model id with tool support, from console.groq.com/docs/models' },
  redact_names: { value: '', help: 'Extra names to hide from AI (kids, relatives), comma separated' },
  categories: { value: DEFAULT_CATEGORIES.join(', '), help: 'Spending categories, comma separated' },
};

export const SECRET = {
  telegramToken: 'TELEGRAM_TOKEN',
  geminiKey: 'GEMINI_KEY',
  openrouterKey: 'OPENROUTER_KEY',
  groqKey: 'GROQ_KEY',
  botUsername: 'BOT_USERNAME',
  telegramOffset: 'TELEGRAM_OFFSET',
  calendarId: 'CALENDAR_ID',
  receiptsFolderId: 'RECEIPTS_FOLDER_ID',
  groupChatId: 'GROUP_CHAT_ID',
} as const;

const list = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);

function isValidTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function int(raw: string, fallback: number, min: number, max: number): number {
  const n = Number(raw);
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
}

/** Reads the Settings tab, falling back to defaults for anything missing or invalid. */
export function loadSettings(p: Platform): Settings {
  const raw: Record<string, string> = {};
  for (const r of p.store.table('Settings').all()) raw[r.id] = (r.value ?? '').trim();
  const get = (k: keyof Settings) => (raw[k] !== undefined && raw[k] !== '' ? raw[k] : SETTING_DEFAULTS[k].value);

  const tz = get('timezone');
  const chain = list(get('llm_chain').toLowerCase()).filter((x) => ['gemini', 'openrouter', 'groq'].includes(x));
  const cats = list(get('categories'));
  return {
    timezone: isValidTimezone(tz) ? tz : SETTING_DEFAULTS.timezone.value,
    currency: /^[A-Za-z]{3}$/.test(get('currency')) ? get('currency').toUpperCase() : 'USD',
    digest_hour: int(get('digest_hour'), 7, 0, 23),
    weekly_day: int(get('weekly_day'), 0, 0, 6),
    event_remind_min: int(get('event_remind_min'), 60, 0, 10080),
    check_every_min: ([1, 5, 10, 15] as const).find((n) => n === Number(get('check_every_min'))) ?? 1,
    private_money: get('private_money').toLowerCase() === 'on',
    llm_chain: chain,
    gemini_model: get('gemini_model'),
    gemini_tier: get('gemini_tier').toLowerCase() === 'paid' ? 'paid' : 'free',
    openrouter_model: get('openrouter_model'),
    groq_model: get('groq_model'),
    redact_names: list(get('redact_names')),
    categories: cats.length ? cats : DEFAULT_CATEGORIES,
  };
}
