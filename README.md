# Family Hub

A family assistant you text on Telegram. It keeps your calendar, spending, todos and grocery list in a Google Sheet that you own, and it sends you both reminders and a morning summary.

```
You:  dentist tue 3pm for Riley
Bot:  📅 Dentist for Riley · Tue, Oct 20, 3:00 PM
      (via rules (stayed private))                       [↩️ Undo]

You:  84.20 costco
Bot:  💸 $84.20 · Groceries · Costco

You:  need milk, eggs
Bot:  🛒 Added: milk, eggs

You:  [photo of a receipt]
Bot:  💸 $63.10 · Groceries · Safeway
      (via gemini/gemini-flash-latest · Gemini free tier: Google may use it to improve products)
```

It costs nothing to run. There is no server: each family copies a Google Sheet, and the code runs inside their own Google account. The author of this project never sees your data.

## What it does

- **Calendar.** Events go into a real Google Calendar called "Family" that you share with each other. You get a Telegram reminder an hour before (configurable).
- **Money.** Log spending and income by text ("40 gas", "salary 5200") or by sending a receipt photo. Categories are guessed and you can teach it ("/cat tuxedo cafe = Dining"). Weekly and monthly summaries arrive on their own.
- **Todos.** "todo renew passport by friday", "remind Sam to pay the water bill", "done passport". Overdue tasks get one nudge a day.
- **Groceries.** One shared list. "need milk", "got milk", "what do we need".
- **Email.** Forward a school email, a party invite or an e-receipt to the hub's Gmail address and it gets filed the same way.
- **Questions.** "today", "this week", "todos", "how much did we spend on dining this month".

Every change gets an Undo button. `/help` in the chat lists everything.

## How it reads your messages

Most messages are handled by built-in rules that run inside Google and send nothing anywhere. Only messages the rules can't read, plus receipt photos, go to an AI model. Before text is sent, card numbers, phone numbers, emails, addresses, links and your names are replaced with placeholders. Photos can't be cleaned that way and are sent as they are, so a receipt's card digits or store address go along with it. Every AI call is written to the `AI_Log` tab with the exact text that was sent, and `/leaks` in Telegram shows a summary.

The default AI is Google's Gemini on a free API key. On the free tier Google may use what you send to improve its products. If you don't want that, either turn on `/private on` (money messages and photos never go to free-tier AI), add billing to the Gemini key and set `gemini_tier` to `paid`, or leave the AI key out entirely and use only the rules.

See [PRIVACY.md](PRIVACY.md) for exactly where each piece of data goes, and [SECURITY.md](SECURITY.md) for the threat model.

## Set it up (about 10 minutes)

You need a Google account and Telegram on your phone. No terminal.

1. **Make a Google account for the hub** (recommended), for example `smithfamilyhub@gmail.com`, and turn on 2-step verification. Its inbox becomes your family email address, and it keeps the script away from your personal mail. You can use your own account instead, but read the scopes section in SECURITY.md first.
2. **Copy the template Sheet** while signed in to that account: *template link coming with the first release*. The script comes with the copy.
3. **Create a Telegram bot.** In Telegram, message [@BotFather](https://t.me/BotFather), send `/newbot`, pick a name, and copy the token it gives you.
4. **Get a free Gemini key** (optional but recommended) at [aistudio.google.com/apikey](https://aistudio.google.com/apikey), signed in as the hub account.
5. **Run setup.** Reload the Sheet, then open the **Family Hub › Setup…** menu. Paste the token and key, check the time zone and currency, and press **Save and start**.
   Google will ask you to authorize the script and show a "Google hasn't verified this app" screen. That screen appears for any script you run in your own account. Click **Advanced › Go to Family Hub (unsafe)** to continue. The scopes it asks for are listed in SECURITY.md.
6. **Become the admin.** Setup shows a `t.me/...` link. Open it on your phone and press **Start**.
7. **Add your partner.** Send `/invite` to the bot and forward the link it returns. It works once and expires in 24 hours. Then send `/share their@gmail.com` so the Family calendar shows up on their phone.
8. **Optional:**
   - For a shared group chat, create a Telegram group with both of you and the bot, send `/here` in it, and in @BotFather turn off **Group Privacy** for the bot so it can read normal messages.
   - Send `/email you@gmail.com` so the bot accepts emails you forward to the hub address.

The bot checks for new messages once a minute, so replies take up to a minute. You can slow that down with `check_every_min` in the Settings tab.

## Settings

Everything that isn't a secret is in the **Settings** tab: time zone, currency, the hour of the morning summary, the weekly summary day, reminder lead time, spending categories, extra names to hide from the AI (your kids, for example), and which AI providers to try in which order. Edit a cell and it takes effect on the next message.

Keys live in the script's Script Properties, never in a cell.

## Costs and limits

Free. A free Google account allows about 90 minutes of background script time a day. Checking every minute uses an estimated 15 to 25 of those. If Google ever warns you about the limit, set `check_every_min` to 5 and run Setup again. Gemini's free tier has daily request limits that a family won't reach because most messages never use it. If it does run out, the bot falls back to the rules, or to OpenRouter or Groq if you added those keys.

## Design decisions

**There is no server.** The whole app is one Apps Script bundle that runs inside each family's own Google account, attached to their own Sheet.

That choice buys three things:

- I never see anyone's data. There is no account to breach and no backup of someone's spending to leak. The privacy claim is a property of where the code runs, not a promise you have to take on trust.
- It costs nothing to run, for them and for me, so the project doesn't need a business model to stay alive.
- A bug reaches one family at a time. There is no shared blast radius.

It also costs a lot:

- **No webhooks.** Serving one would mean a public URL, so the bot polls Telegram once a minute instead. Replies take up to a minute, and polling spends 15 to 25 of the roughly 90 minutes of daily script time a free Google account gets.
- **No central upgrade path.** A fix reaches a family only when they copy the new template or push the bundle themselves. Releases carry the SHA-256 of `dist/Code.js` so a copy can be checked against the source.
- **Nothing learns across families.** Category guessing and the rules parser improve only in this repo, never from aggregate data, because there is no aggregate.
- **Apps Script is the runtime.** No npm at run time, a six minute cap per execution, no real debugger, and one global namespace. That is why the build bundles everything into a single `Code.js`.

**Rules first, model second.** `src/parse/rules.ts` handles the common message shapes offline. Only what it can't read goes to a model. This started as a cost decision, because free API tiers have daily caps, and ended up being the privacy design: most messages never leave Google at all. Every reply says which path handled it, so the trade is visible in the chat instead of buried in a doc.

**The model gets eight tools, not a shell.** It can't delete in bulk, message anyone outside the family chat, fetch a URL, or read settings and keys, and every argument is validated in `src/llm/tools.ts` before anything is written. That bounds a successful prompt injection to adding a wrong record, which Undo reverses. Injection can be reduced, not prevented, so the tool surface is where the real control lives.

**One seam for the part that can't be tested.** Everything Google-specific sits behind `src/platform.ts`. `src/gas/` is the Apps Script implementation and `tests/fakes.ts` is an in-memory one, so 143 tests run in Node in under a second with no network. The layer that genuinely can't be faked (triggers, Calendar, Gmail, Drive) is covered by the manual checklist in [docs/SMOKE.md](docs/SMOKE.md) rather than by tests that would only assert against mocks.

### What I'd do differently at scale

If this had to serve thousands of families instead of one Google account each:

- Polling would become webhooks behind a real endpoint with a rotatable per-family secret. The quota math stops working long before the architecture does.
- The Sheet is the database. That works while a family's history is a few thousand rows and the owner wants to open it and edit a cell by hand. Past that it would be per-tenant Postgres, with an export so the data still belongs to them.
- Receipt photos would need an object store and a retention policy instead of a Drive folder.

All three put a server back in the middle, and that server would see the data. The privacy story would then have to be rebuilt out of encryption, retention limits and audit logs rather than out of the fact that no shared system exists. That is the real cost of scaling this design, and it is the main reason I'd rather it stayed small.

## For developers

```sh
npm ci
npm test          # unit tests, no network
npm run build     # dist/Code.js + dist/appsscript.json
```

`dist/Code.js` is the whole app in one file, so a copied Sheet carries everything. To push to a Sheet you own, set up a target (see [DEPLOY.md](DEPLOY.md)) and run `npm run push:staging`. `npm run build` prints the SHA-256 of `dist/Code.js`, and each release lists it. To check a template, copy the whole `Code.js` out of the Apps Script editor into a file and run `shasum -a 256` on it.

Layout:

| Path | What it is |
| --- | --- |
| `src/parse/rules.ts` | The offline parser |
| `src/llm/` | Redaction, tool schemas and validation, the provider fallback chain |
| `src/app.ts` | The message pipeline, commands, invites, undo |
| `src/actions.ts`, `src/queries.ts`, `src/digests.ts` | Writes, read-only answers, reminders and summaries |
| `src/channels/` | Telegram and Gmail adapters |
| `src/gas/` | The only code that touches Apps Script services |

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT. No warranty. This is a family organizer, not financial or accounting software.
