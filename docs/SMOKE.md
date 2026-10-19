# Smoke test

Run this on a **staging** copy with a **test bot** before every release, and before inviting anyone new. Never run it on a family's live Sheet, because it writes test events, lists and spending into it.

The `src/gas/` layer (Sheet store, Calendar, Gmail, Drive, polling) can't run in the unit tests. This checklist is the proof that it works. Allow about 20 minutes.

## Setup
1. `npm run push:staging` (see [deploy/README.md](../deploy/README.md)). The command runs typecheck, tests and the build first.
2. Open the staging Sheet. In **Family Hub › Setup…**, paste the test bot's token and a Gemini key, then press **Save and start**. All the ✓ lines should appear.
3. In the Apps Script editor, go to **Triggers** and set failure notifications to **Notify me immediately**.
4. Open the admin link on your phone and press **Start**. The welcome lists admin commands.

## Messages (send each to the test bot, then wait up to a minute)
| # | Send | Expect |
|---|---|---|
| 5 | `need milk, eggs` | 🛒 Added, plus an Undo button. Groceries tab has 2 rows. |
| 6 | `got milk` | 🧺 Bought: milk |
| 7 | `dentist tue 3pm` | 📅 reply. The event appears in the Family calendar at 3:00 PM in your time zone. |
| 8 | `school picture day Nov 2` | All-day event on Nov 2, not Nov 1. |
| 9 | `40 gas` | 💸 $40.00 · Transport |
| 10 | `todo renew passport by friday`, then `done passport` | ✅ then ☑️ |
| 11 | A receipt photo | 💸 amount and store. The Transactions row has a Drive link, and the AI_Log row says "image sent unredacted". |
| 12 | `move the dentist to wednesday 4pm` | ✏️ the existing event moves. There's no second dentist event. |
| 13 | Press **Undo** on #7's reply | ↩️ Undone. The event is gone from the calendar. |
| 14 | A voice note, then a sticker | "Please type it" each time. Messages rows say `unsupported:voice` and `unsupported:sticker`. |
| 15 | From a second Telegram account that isn't a member: `need milk` | No reply and no new row. |
| 16 | `/leaks` | Lists the AI calls from #11 and #12, and says which messages stayed private. |
| 17 | `today` | Today's events and the grocery count. |

## Email and timers
18. Run `/email <your address>`, then from that address forward an email that says "Soccer practice Saturday 10am". Within 5 minutes you get 📅 on Telegram.
19. Reminder: add an event 70 minutes out. About an hour before it, you get ⏰.
20. The next morning at `digest_hour`, you get ☀️ Good morning.

## Done
21. The Apps Script **Executions** page shows no failures you can't explain.
22. Delete the staging test data, or the whole staging Sheet.
