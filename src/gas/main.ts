// Apps Script entry points. scripts/build.mjs exposes these as top-level functions.
import { gasPlatform, ensureSchema, createDriveFolder } from './platform';
import { ensureDoneLabel, getAttachment, getMessage, listNew, markDone } from './gmail';
import { SETUP_HTML } from './setup_html';
import { telegramClient, parseUpdate, type TelegramClient } from '../channels/telegram';
import { messageToInbound } from '../channels/gmail';
import { createInvite, handleInbound, handleUndoButton, loadMembers, setSetting, type Hooks, type Reply } from '../app';
import { tick as runTick } from '../digests';
import { loadSettings, SECRET, SETTING_DEFAULTS } from '../config';
import type { Platform } from '../platform';

declare const __VERSION__: string;

const POLL_FUNCTION = 'poll';
const TIME_BUDGET_MS = 4.5 * 60_000; // Apps Script stops a run at 6 minutes.

function hooks(p: Platform): Hooks {
  return {
    version: __VERSION__,
    botUsername: () => p.props.get(SECRET.botUsername) ?? '',
    shareCalendar: (email) => shareCalendar(p, email),
  };
}

function client(p: Platform): TelegramClient | null {
  const token = p.props.get(SECRET.telegramToken);
  return token ? telegramClient(p.http, token) : null;
}

function send(tg: TelegramClient, replies: Reply[], p: Platform): void {
  for (const r of replies) {
    if (!r.chat) continue;
    try {
      tg.send(r.chat, r.text, r.undoId);
    } catch (e) {
      p.log(`send failed: ${(e as Error).message}`);
    }
  }
}

function pollTelegram(p: Platform, tg: TelegramClient, started: number): void {
  const offset = Number(p.props.get(SECRET.telegramOffset) ?? 0);
  const updates = tg.getUpdates(offset) as { update_id: number }[];
  for (const raw of updates) {
    // Out of time: stop before taking this update, so the next run picks it up.
    if (Date.now() - started > TIME_BUDGET_MS) break;
    // Advance before handling: a message that crashes the handler is skipped rather than retried forever.
    p.props.set(SECRET.telegramOffset, String(raw.update_id + 1));
    try {
      const u = parseUpdate(raw, tg);
      if (u.kind === 'message') send(tg, handleInbound(p, u.inbound, hooks(p)), p);
      else if (u.kind === 'undo') {
        const text = handleUndoButton(p, u.senderKey, u.msgId);
        tg.answerCallback(u.callbackId, text ?? 'Not allowed.');
        if (text) {
          tg.editMarkup(u.chat, u.messageId);
          tg.send(u.chat, text);
        }
      }
    } catch (e) {
      p.log(`update ${raw.update_id} failed: ${(e as Error).stack ?? e}`);
    }
  }
}

function pollEmail(p: Platform, tg: TelegramClient, started: number): void {
  let ids: string[];
  try {
    ids = listNew();
  } catch (e) {
    p.log(`gmail list failed: ${(e as Error).message}`);
    return;
  }
  for (const id of ids) {
    if (Date.now() - started > TIME_BUDGET_MS) break;
    try {
      const { inbound, verified } = messageToInbound(getMessage(id), (aid) => getAttachment(id, aid));
      if (verified) send(tg, handleInbound(p, inbound, hooks(p)), p);
      else p.log(`email ${id} ignored: sender not verified`);
    } catch (e) {
      p.log(`email ${id} failed: ${(e as Error).message}`);
    }
    markDone(id);
  }
}

/** Runs every minute: Telegram messages always, email and reminders every 5 minutes. */
export function poll(): void {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return; // the previous run is still busy
  const started = Date.now();
  try {
    const p = gasPlatform();
    const tg = client(p);
    if (!tg) return;
    pollTelegram(p, tg, started);
    if (!p.cache.get('slow-lane')) {
      p.cache.put('slow-lane', '1', 290);
      pollEmail(p, tg, started);
      send(tg, runTick(p), p);
    }
  } finally {
    lock.releaseLock();
  }
}

function shareCalendar(p: Platform, email: string): string {
  const id = p.props.get(SECRET.calendarId);
  if (!id) return 'No family calendar yet. Run Setup first.';
  const res = UrlFetchApp.fetch(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(id)}/acl?sendNotifications=true`, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify({ role: 'writer', scope: { type: 'user', value: email } }),
    headers: { Authorization: `Bearer ${ScriptApp.getOAuthToken()}` },
    muteHttpExceptions: true,
  });
  return res.getResponseCode() === 200
    ? `Shared the Family calendar with ${email}. They'll get an email from Google to add it.`
    : `Couldn't share the calendar (${res.getResponseCode()}).`;
}

// ---------- Sheet menu & setup ----------

export function onOpen(): void {
  SpreadsheetApp.getUi()
    .createMenu('Family Hub')
    .addItem('Setup…', 'showSetup')
    .addItem('Check messages now', 'poll')
    .addSeparator()
    .addItem('About & privacy', 'showAbout')
    .addToUi();
}

export function showSetup(): void {
  SpreadsheetApp.getUi().showSidebar(HtmlService.createHtmlOutput(SETUP_HTML).setTitle('Family Hub setup'));
}

export function showAbout(): void {
  SpreadsheetApp.getUi().alert(
    'Family Hub',
    [
      `Version ${__VERSION__}`,
      '',
      'Your data stays in this Sheet, your Family calendar and a Drive folder in this Google account.',
      'Messages the built-in rules can read never leave Google. Others go to the AI providers you set up, with names and numbers removed from the text. Photos are sent as they are. Every such call is in the AI_Log tab.',
      'Keys are kept in Script Properties. Anyone with edit access to this Sheet can read them, so do not share edit access.',
    ].filter((x) => x !== '').join('\n'),
    SpreadsheetApp.getUi().ButtonSet.OK,
  );
}

export function getSetupState(): Record<string, unknown> {
  const p = gasPlatform();
  return {
    timezone: SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone(),
    currency: 'USD',
    hasToken: !!p.props.get(SECRET.telegramToken),
    hasGemini: !!p.props.get(SECRET.geminiKey),
    hasOpenrouter: !!p.props.get(SECRET.openrouterKey),
    hasGroq: !!p.props.get(SECRET.groqKey),
    bot: p.props.get(SECRET.botUsername) ?? '',
  };
}

interface SetupForm {
  telegramToken?: string;
  geminiKey?: string;
  openrouterKey?: string;
  groqKey?: string;
  timezone?: string;
  currency?: string;
}

function check(p: Platform, url: string, headers: Record<string, string>): boolean {
  return p.http.fetch(url, { headers }).status === 200;
}

export function runSetup(form: SetupForm): { ok: boolean; lines: string[]; link?: string } {
  const p = gasPlatform();
  const lines: string[] = [];
  const clean = (v?: string) => (v ?? '').trim();

  ensureSchema();
  const settings = p.store.table('Settings');
  const have = new Set(settings.all().map((r) => r.id));
  for (const [k, v] of Object.entries(SETTING_DEFAULTS)) if (!have.has(k)) settings.insert({ id: k, value: v.value, help: v.help });
  lines.push('✓ Sheet tabs ready');

  const token = clean(form.telegramToken);
  if (token) {
    if (!/^\d+:[A-Za-z0-9_-]{30,}$/.test(token)) return { ok: false, lines: [...lines, '✗ That does not look like a Telegram bot token.'] };
    const me = telegramClient(p.http, token).getMe();
    if (!me) return { ok: false, lines: [...lines, '✗ Telegram rejected the token. Copy it again from @BotFather.'] };
    p.props.set(SECRET.telegramToken, token);
    p.props.set(SECRET.botUsername, me.username);
    p.props.del(SECRET.telegramOffset);
  }
  const tg = client(p);
  if (!tg) return { ok: false, lines: [...lines, '✗ A Telegram bot token is required.'] };
  tg.deleteWebhook();
  lines.push(`✓ Telegram bot @${p.props.get(SECRET.botUsername)}`);

  const gemini = clean(form.geminiKey);
  if (gemini) {
    if (check(p, 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', { 'x-goog-api-key': gemini })) {
      p.props.set(SECRET.geminiKey, gemini);
      lines.push('✓ Gemini key works');
    } else lines.push('✗ Gemini key was rejected. It was not saved.');
  }
  const or = clean(form.openrouterKey);
  if (or) {
    if (check(p, 'https://openrouter.ai/api/v1/key', { Authorization: `Bearer ${or}` })) {
      p.props.set(SECRET.openrouterKey, or);
      lines.push('✓ OpenRouter key works. Set openrouter_model in the Settings tab.');
    } else lines.push('✗ OpenRouter key was rejected. It was not saved.');
  }
  const groq = clean(form.groqKey);
  if (groq) {
    if (check(p, 'https://api.groq.com/openai/v1/models', { Authorization: `Bearer ${groq}` })) {
      p.props.set(SECRET.groqKey, groq);
      lines.push('✓ Groq key works. Set groq_model in the Settings tab.');
    } else lines.push('✗ Groq key was rejected. It was not saved.');
  }
  if (!p.props.get(SECRET.geminiKey) && !p.props.get(SECRET.openrouterKey) && !p.props.get(SECRET.groqKey)) {
    lines.push('• No AI key: the bot still works with the built-in rules, but cannot read receipts or free-form messages.');
  }

  const tz = clean(form.timezone);
  if (tz) {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: tz });
      setSetting(p, 'timezone', tz);
    } catch {
      lines.push(`✗ Unknown time zone "${tz}". Kept the previous one.`);
    }
  }
  const ccy = clean(form.currency).toUpperCase();
  if (/^[A-Z]{3}$/.test(ccy)) setSetting(p, 'currency', ccy);

  if (!p.props.get(SECRET.calendarId)) {
    const cal = CalendarApp.createCalendar('Family', { timeZone: tz || SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone() } as never);
    p.props.set(SECRET.calendarId, cal.getId());
  }
  lines.push('✓ "Family" Google Calendar');

  if (!p.props.get(SECRET.receiptsFolderId)) p.props.set(SECRET.receiptsFolderId, createDriveFolder('Family Hub receipts'));
  lines.push('✓ Drive folder for receipts');

  try {
    ensureDoneLabel();
    lines.push('✓ Email: this account\'s inbox is the family address');
  } catch (e) {
    lines.push(`• Email inbox not available: ${(e as Error).message.slice(0, 80)}`);
  }

  for (const t of ScriptApp.getProjectTriggers()) if (t.getHandlerFunction() === POLL_FUNCTION) ScriptApp.deleteTrigger(t);
  const every = loadSettings(p).check_every_min;
  ScriptApp.newTrigger(POLL_FUNCTION).timeBased().everyMinutes(every).create();
  lines.push(`✓ Checks for messages every ${every === 1 ? 'minute' : `${every} minutes`}`);

  let link: string | undefined;
  if (!loadMembers(p).length) {
    link = `https://t.me/${p.props.get(SECRET.botUsername)}?start=${createInvite(p, 'admin')}`;
    lines.push('Last step: open the link below on your phone and press Start. You become the admin. The link works once, for 24 hours.');
  } else {
    lines.push('Members are already set up. Use /invite in Telegram to add someone.');
  }
  return { ok: true, lines, link };
}
