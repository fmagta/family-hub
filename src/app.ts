// The message pipeline: identify the sender, run commands, parse, call AI if needed, apply, reply.
import type { Platform } from './platform';
import { loadSettings, SECRET, type Settings } from './config';
import type { Action, HandledBy, Inbound, Member, RecordRef } from './types';
import { CONFIDENT, parseCommand, parseRules, type ParsedCommand } from './parse/rules';
import { routeToAi } from './llm/router';
import { applyAction, undoRefs } from './actions';
import { bullets, truncate } from './format';

export interface Reply {
  chat: string;
  text: string;
  /** Message id to undo, shown as an Undo button. */
  undoId?: string;
}

export interface Hooks {
  version: string;
  botUsername(): string;
  /** Shares the Family calendar with a Google account. Returns a message for the user. */
  shareCalendar(email: string): string;
}

export const LIMITS = { perMinute: 20, perDay: 500, textChars: 4000 };

/** Anything that might be about money, so private money mode can keep it away from free-tier AI. */
const MONEY_HINT = /\d|[$€£¥₹]|\b(paid|pay|spent|spend|cost|costs|charged|price|bill|bills|bucks|dollars?|euros?|pounds?|dirhams?|riyals?|salary|paycheck|income|bonus|refund|receipt|invoice|rent|mortgage|bank|card|account|budget|money|cash|owe|loan|debt)\b/i;

// ---------- members & invites ----------

export function loadMembers(p: Platform): Member[] {
  return p.store.table('Members').all()
    .filter((r) => r.role === 'admin' || r.role === 'member')
    .map((r) => ({ id: r.id, name: r.name, telegram_id: r.telegram_id, email: r.email.toLowerCase(), role: r.role as Member['role'] }));
}

function findMember(members: Member[], m: Inbound): Member | undefined {
  if (m.channel === 'telegram') return members.find((x) => x.telegram_id && x.telegram_id === m.senderKey);
  return members.find((x) => x.email && x.email === m.senderKey.toLowerCase());
}

const INVITE_PREFIX = 'invite:';
const INVITE_TTL_MS = 24 * 3600_000;

export function createInvite(p: Platform, role: Member['role']): string {
  const code = p.uuid().replace(/-/g, '').slice(0, 12).toUpperCase();
  p.props.set(INVITE_PREFIX + code, JSON.stringify({ role, exp: p.now().getTime() + INVITE_TTL_MS }));
  return code;
}

/** Single use: the code is deleted whether or not it was still valid. */
function redeemInvite(p: Platform, code: string): Member['role'] | null {
  const key = INVITE_PREFIX + code.trim().toUpperCase();
  if (!/^invite:[A-Z0-9]{6,32}$/.test(key)) return null;
  const raw = p.props.get(key);
  if (!raw) return null;
  p.props.del(key);
  try {
    const v = JSON.parse(raw) as { role: Member['role']; exp: number };
    return v.exp > p.now().getTime() ? v.role : null;
  } catch {
    return null;
  }
}

export function purgeExpiredInvites(p: Platform): void {
  for (const k of p.props.keys()) {
    if (!k.startsWith(INVITE_PREFIX)) continue;
    try {
      if (JSON.parse(p.props.get(k) ?? '{}').exp <= p.now().getTime()) p.props.del(k);
    } catch {
      p.props.del(k);
    }
  }
}

// ---------- guards ----------

function seenBefore(p: Platform, m: Inbound): boolean {
  const key = `seen:${m.channel}:${m.externalId}`;
  if (p.cache.get(key)) return true;
  p.cache.put(key, '1', 6 * 3600);
  return false;
}

function overLimit(p: Platform, key: string): boolean {
  const now = p.now().getTime();
  const minute = `rl:m:${key}:${Math.floor(now / 60000)}`;
  const day = `rl:d:${key}:${Math.floor(now / 86400000)}`;
  const m = Number(p.cache.get(minute) ?? 0) + 1;
  const d = Number(p.cache.get(day) ?? 0) + 1;
  p.cache.put(minute, String(m), 120);
  p.cache.put(day, String(d), 86400);
  return m > LIMITS.perMinute || d > LIMITS.perDay;
}

// ---------- pipeline ----------

// Members see a short help. The admin commands are listed only for admins.
const MEMBER_HELP = [
  'Text me like you would text family. Try:',
  '• need milk, eggs',
  '• dentist tue 3pm',
  '• 40 gas',
  'Ask "today" or "what do we need". Send a receipt photo to log it. /undo takes back your last change.',
].join('\n');

const ADMIN_HELP = [
  MEMBER_HELP,
  '',
  'More: salary 5200 · got milk · todo renew passport by friday · done passport · how much did we spend this month',
  'Admin: /invite /members /remove name /email you@x.com /share them@gmail.com /cat costco = Groceries /private on|off /here /leaks /about',
].join('\n');

const helpFor = (m: Member | Pick<Member, 'role'>) => (m.role === 'admin' ? ADMIN_HELP : MEMBER_HELP);

const SORRY = 'Sorry, something went wrong and I may not have saved that. Check the list before resending.';
const TYPE_IT = 'I can only read text and photos for now. Please type it.';

function replyChatFor(p: Platform, m: Inbound, member: Member | undefined): string {
  if (m.channel === 'telegram') return m.replyChat;
  return member?.telegram_id || p.props.get(SECRET.groupChatId) || '';
}

function viaLabel(h: HandledBy): string {
  if (h.via === 'rules') return 'via rules (stayed private)';
  return `via ${h.via}${h.model ? `/${h.model}` : ''}${h.policy ? ` · ${h.policy}` : ''}`;
}

export function handleInbound(p: Platform, m: Inbound, hooks: Hooks): Reply[] {
  if (seenBefore(p, m)) return [];
  const members = loadMembers(p);
  const member = findMember(members, m);
  const chat = replyChatFor(p, m, member);
  const text = m.text.slice(0, LIMITS.textChars);

  if (!member) {
    // The only thing a stranger can do is redeem an invite. Everything else is dropped silently.
    const start = m.channel === 'telegram' && !m.isGroup ? /^\/start(?:@\w+)?\s+(\S+)$/i.exec(text.trim()) : null;
    if (!start || overLimit(p, `join:${m.senderKey}`)) return [];
    const role = redeemInvite(p, start[1]);
    if (!role) return [];
    // Names must be unique: /undo, /remove and todo assignment look members up by name.
    const base = m.senderName.trim().slice(0, 40) || 'Member';
    const taken = new Set(members.map((x) => x.name.toLowerCase()));
    let name = base;
    for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${base} ${i}`;
    p.store.table('Members').insert({ name, telegram_id: m.senderKey, email: '', role, joined_at: p.now().toISOString() });
    return [{ chat, text: `Welcome, ${name}!\n\n${helpFor({ role })}` }];
  }
  if (overLimit(p, m.senderKey)) return [];

  // From here on the sender is a member, so failures get a visible reply instead of silence.
  let msgId = '';
  const state: RunState = { refs: [], handledBy: '' };
  try {
    msgId = p.store.table('Messages').insert({
      at: p.now().toISOString(), channel: m.channel, sender: member.name, member_id: member.id, text: truncate(text, 2000), handled_by: '', records: '', status: 'received',
    }).id;
    return processMessage(p, m, member, members, chat, text, msgId, state, hooks);
  } catch (e) {
    p.log(`message ${m.channel}:${m.externalId} from ${member.id} failed: ${(e as Error).stack ?? e}`);
    if (msgId) {
      // Separate try: the Sheet write that failed may fail again, and the reply must still go out.
      try {
        p.store.table('Messages').update(msgId, {
          handled_by: state.handledBy || 'error', status: 'error', records: state.refs.length ? JSON.stringify(state.refs) : '',
        });
      } catch (e2) {
        p.log(`could not record the failure for ${msgId}: ${(e2 as Error).message}`);
      }
    }
    return [{ chat, text: SORRY, undoId: msgId && state.refs.length ? msgId : undefined }];
  }
}

/** What has happened so far while handling one message, so the crash path can save it. */
interface RunState {
  refs: RecordRef[];
  handledBy: string;
}

function processMessage(
  p: Platform, m: Inbound, member: Member, members: Member[], chat: string, text: string, msgId: string, state: RunState, hooks: Hooks,
): Reply[] {
  const s = loadSettings(p);
  const msgRow = { id: msgId };

  // Voice notes, stickers, files and the like. Logged, because an attempt is still a sign she wanted to use it.
  if (m.unsupported && !text.trim() && !m.attachments.length) {
    p.store.table('Messages').update(msgId, { handled_by: `unsupported:${m.unsupported}`, status: 'reply' });
    return [{ chat, text: TYPE_IT }];
  }

  let body = text.trim();
  // Commands only come from Telegram. Email text is always treated as content, never as an instruction.
  const cmd = m.channel === 'telegram' ? parseCommand(body) : null;
  if (cmd && 'cmd' in cmd) {
    state.handledBy = `command:${cmd.cmd}`;
    const out = runCommand(p, s, cmd, member, members, m, hooks);
    p.store.table('Messages').update(msgRow.id, { handled_by: `command:${cmd.cmd}`, status: 'ok' });
    return out.map((t) => ({ chat, text: t }));
  }
  if (cmd && 'rewrite' in cmd) body = cmd.rewrite;

  const memberNames = members.map((x) => x.name);
  const parsed = body
    ? parseRules(body, {
      now: p.now(), tz: s.timezone, currency: s.currency, senderName: member.name, memberNames,
      learnedMerchants: learnedMerchants(p), categories: s.categories,
    })
    : { actions: [], confidence: 0 };
  const image = m.attachments.find((a) => a.mimeType.startsWith('image/'));

  let actions: Action[] = [];
  let handledBy: HandledBy = { via: 'rules' };
  let replyText = '';

  if (parsed.confidence >= CONFIDENT && !image) {
    actions = parsed.actions;
  } else {
    let img: { mimeType: string; base64: string } | undefined;
    if (image) {
      img = { mimeType: image.mimeType, base64: image.load() };
      try {
        const link = p.files.saveReceipt(`receipt-${msgRow.id}`, img.mimeType, img.base64);
        p.store.table('Messages').update(msgRow.id, { text: truncate(`${text} [receipt: ${link}]`, 2000) });
      } catch (e) {
        p.log(`receipt save failed: ${(e as Error).message}`);
      }
    }
    const isMoney = !!image || parsed.actions.some((a) => a.tool === 'add_transaction') || MONEY_HINT.test(body);
    // Hide full names and each part of them ("Alex Smith" and "Alex").
    const redactNames = members.flatMap((x) => [x.name, ...x.name.split(/\s+/)]);
    const routed = routeToAi(p, s, { msgId: msgRow.id, text: body || 'Receipt photo.', image: img, redactNames, money: isMoney });
    if (routed.kind === 'actions') {
      actions = routed.actions;
      handledBy = routed.handledBy;
    } else if (routed.kind === 'reply') {
      replyText = `${routed.text}\n(${viaLabel(routed.handledBy)})`;
      handledBy = routed.handledBy;
    } else if (parsed.actions.length && parsed.confidence >= 0.5) {
      actions = parsed.actions; // best guess from rules, and the user can /undo
    } else if (routed.reason === 'private_money') {
      replyText = 'Private money mode is on, so I did not send this to a free AI. Try a simple form like "84.20 costco".';
    } else {
      replyText = image
        ? 'I saved the photo but could not read it. Reply with the amount and store, e.g. "84.20 costco".'
        : `I didn't understand that.\n\n${helpFor(member)}`;
    }
  }

  state.handledBy = handledBy.via === 'rules' ? 'rules' : `${handledBy.via}/${handledBy.model ?? ''}`;
  const lines: string[] = [];
  const refs = state.refs;
  for (const a of actions) lines.push(...applyAction(a, { p, s, member, members, msgId: msgRow.id, refs }));
  if (image && refs.length) {
    const tx = refs.find((r) => r.table === 'Transactions');
    const link = p.store.table('Messages').all().find((r) => r.id === msgRow.id)?.text.match(/\[receipt: (\S+)\]/)?.[1];
    if (tx && link) p.store.table('Transactions').update(tx.id, { receipt: link });
  }

  p.store.table('Messages').update(msgRow.id, {
    handled_by: state.handledBy,
    records: refs.length ? JSON.stringify(refs) : '',
    status: refs.length ? 'ok' : actions.length ? 'nothing' : 'reply',
  });

  if (replyText) return [{ chat, text: replyText }];
  const onlyQuery = actions.every((a) => a.tool === 'query');
  const footer = onlyQuery ? '' : `\n(${viaLabel(handledBy)})`;
  return [{ chat, text: lines.join('\n') + footer, undoId: refs.length ? msgRow.id : undefined }];
}

function learnedMerchants(p: Platform): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of p.store.table('Merchants').all()) if (r.merchant) out[r.merchant.toLowerCase()] = r.category;
  return out;
}

// ---------- undo ----------

export function undoMessage(p: Platform, msgId: string, by: Member): string {
  const s = loadSettings(p);
  const t = p.store.table('Messages');
  const row = t.all().find((r) => r.id === msgId);
  if (!row || !row.records) return 'Nothing to undo.';
  if (row.status === 'undone') return 'Already undone.';
  const refs = JSON.parse(row.records) as RecordRef[];
  const { count: n, calendarFailed } = undoRefs(refs, p, s);
  t.update(msgId, { status: 'undone' });
  const note = calendarFailed ? ' The Google Calendar event could not be changed, so check your calendar.' : '';
  return `↩️ Undone (${n} change${n === 1 ? '' : 's'}) by ${by.name}.${note}`;
}

export function handleUndoButton(p: Platform, senderKey: string, msgId: string): string | null {
  const member = loadMembers(p).find((x) => x.telegram_id === senderKey);
  if (!member || !/^[A-Za-z0-9-]{1,64}$/.test(msgId)) return null;
  return undoMessage(p, msgId, member);
}

// ---------- commands ----------

function runCommand(p: Platform, s: Settings, c: ParsedCommand, member: Member, members: Member[], m: Inbound, hooks: Hooks): string[] {
  const admin = member.role === 'admin';
  const adminOnly = () => ['Only an admin can do that.'];
  switch (c.cmd) {
    case 'start':
    case 'help':
      return [helpFor(member)];
    case 'about':
      return [`Family Hub ${hooks.version}\nYour data lives in your own Google Sheet. Messages the rules can't read go to the AI providers listed in /leaks.`];
    case 'members':
      return [`Members:\n${bullets(members.map((x) => `${x.name} (${x.role})${x.telegram_id ? ' · Telegram' : ''}${x.email ? ` · ${x.email}` : ''}`))}`];
    case 'invite': {
      if (!admin) return adminOnly();
      const code = createInvite(p, 'member');
      const bot = hooks.botUsername();
      return [`Single-use invite, valid 24 hours. Send this link to the person joining:\nhttps://t.me/${bot}?start=${code}`];
    }
    case 'remove': {
      if (!admin) return adminOnly();
      const target = members.find((x) => x.name.toLowerCase() === c.args.toLowerCase());
      if (!target) return [`No member named "${c.args}".`];
      if (target.role === 'admin' && members.filter((x) => x.role === 'admin').length === 1) return ["You can't remove the last admin."];
      p.store.table('Members').update(target.id, { role: 'removed', telegram_id: '', email: '' });
      return [`Removed ${target.name}.`];
    }
    case 'undo': {
      const last = p.store.table('Messages').all()
        .filter((r) => r.member_id === member.id && r.records && (r.status === 'ok' || r.status === 'error'))
        .pop();
      return [last ? undoMessage(p, last.id, member) : 'Nothing to undo.'];
    }
    case 'share': {
      if (!admin) return adminOnly();
      const email = c.args.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return ['Use: /share name@gmail.com'];
      return [hooks.shareCalendar(email)];
    }
    case 'email': {
      const email = c.args.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return [`Use: /email you@example.com to let me accept forwarded emails from you.${member.email ? ` Current: ${member.email}` : ''}`];
      if (members.some((x) => x.email === email && x.id !== member.id)) return ['That address belongs to another member.'];
      p.store.table('Members').update(member.id, { email });
      return [`Saved. Emails from ${email} to the family inbox will be filed for you.`];
    }
    case 'leaks':
      return [leaksText(p, Number(c.args) > 0 ? Math.min(Number(c.args), 365) : 7)];
    case 'here': {
      if (!admin) return adminOnly();
      if (c.args.toLowerCase() === 'off') {
        p.props.del(SECRET.groupChatId);
        return ['Reminders and digests will go to each member directly.'];
      }
      if (m.channel !== 'telegram' || !m.isGroup) return ['Send /here inside the family group chat.'];
      p.props.set(SECRET.groupChatId, m.replyChat);
      return ['Reminders and digests will go to this group.'];
    }
    case 'private': {
      if (!admin) return adminOnly();
      const on = c.args.toLowerCase() === 'on';
      if (!['on', 'off'].includes(c.args.toLowerCase())) return [`Private money mode is ${s.private_money ? 'on' : 'off'}. Use /private on or /private off.`];
      setSetting(p, 'private_money', on ? 'on' : 'off');
      return [on ? 'Private money mode on: money messages will not go to free-tier AI.' : 'Private money mode off.'];
    }
    case 'cat': {
      const mm = /^(.+?)\s*=\s*(.+)$/.exec(c.args);
      const cat = mm && s.categories.find((x) => x.toLowerCase() === mm[2].trim().toLowerCase());
      if (!mm || !cat) return [`Use: /cat costco = Groceries\nCategories: ${s.categories.join(', ')}`];
      const merchant = mm[1].trim().toLowerCase().slice(0, 60);
      const t = p.store.table('Merchants');
      const existing = t.all().find((r) => r.merchant === merchant);
      if (existing) t.update(existing.id, { category: cat });
      else t.insert({ merchant, category: cat });
      return [`Got it: ${merchant} → ${cat}.`];
    }
  }
}

export function setSetting(p: Platform, key: string, value: string): void {
  const t = p.store.table('Settings');
  if (t.all().some((r) => r.id === key)) t.update(key, { value });
  else t.insert({ id: key, value, help: '' });
}

export function leaksText(p: Platform, days: number): string {
  const since = p.now().getTime() - days * 86400000;
  const rows = p.store.table('AI_Log').all().filter((r) => Date.parse(r.at) >= since);
  const msgs = p.store.table('Messages').all().filter((r) => Date.parse(r.at) >= since && !r.handled_by.startsWith('command'));
  const local = msgs.filter((r) => r.handled_by === 'rules').length;
  if (!rows.length) return `Last ${days} days: nothing was sent to any AI provider. ${local} message${local === 1 ? '' : 's'} handled privately by the rules.`;
  const by = new Map<string, number>();
  for (const r of rows) by.set(`${r.provider}/${r.model} · ${r.policy.replace(/ \(served by .*\)$/, '')}`, (by.get(`${r.provider}/${r.model} · ${r.policy.replace(/ \(served by .*\)$/, '')}`) ?? 0) + 1);
  const recent = rows.slice(-5).map((r) => `${r.at.slice(0, 16).replace('T', ' ')} → ${r.provider}: "${truncate(r.sent.replace(/<\/?message>/g, '').trim(), 80)}"`);
  return [
    `Last ${days} days: ${rows.length} call${rows.length === 1 ? '' : 's'} left Google for AI. ${local} message${local === 1 ? '' : 's'} stayed private (rules).`,
    bullets([...by.entries()].map(([k, v]) => `${v} × ${k}`)),
    'Most recent (exactly what was sent, after redaction):',
    bullets(recent),
    'Full log: AI_Log tab in your Sheet.',
  ].join('\n');
}

export function leaksSummaryLine(p: Platform, days: number): string {
  const since = p.now().getTime() - days * 86400000;
  const rows = p.store.table('AI_Log').all().filter((r) => Date.parse(r.at) >= since);
  if (!rows.length) return '🔒 No messages went to an AI provider this week.';
  const providers = [...new Set(rows.map((r) => r.provider))].join(', ');
  return `🔒 ${rows.length} message${rows.length === 1 ? '' : 's'} went to AI this week (${providers}). Send /leaks for details.`;
}
