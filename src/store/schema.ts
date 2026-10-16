// Sheet tabs and their columns. The first column of every tab is `id`.
// Column order is the order shown to the family in the Sheet, so keep the readable columns first.

export const TABLES = {
  Events: ['id', 'title', 'start', 'end', 'all_day', 'location', 'remind_min', 'reminded_at', 'calendar_id', 'created_by', 'msg_id', 'deleted'],
  Transactions: ['id', 'date', 'type', 'amount', 'currency', 'category', 'merchant', 'note', 'member', 'receipt', 'msg_id', 'deleted'],
  Todos: ['id', 'title', 'assignee', 'due', 'done_at', 'nudged_at', 'created_by', 'msg_id', 'deleted'],
  Groceries: ['id', 'item', 'qty', 'added_by', 'added_at', 'checked_at', 'msg_id', 'deleted'],
  Members: ['id', 'name', 'telegram_id', 'email', 'role', 'joined_at'],
  Merchants: ['id', 'merchant', 'category'],
  Messages: ['id', 'at', 'channel', 'sender', 'member_id', 'text', 'handled_by', 'records', 'status'],
  AI_Log: ['id', 'at', 'msg_id', 'provider', 'model', 'policy', 'sent', 'ok'],
  Settings: ['id', 'value', 'help'],
} as const;

export type TableName = keyof typeof TABLES;
