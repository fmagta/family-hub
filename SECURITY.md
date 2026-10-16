# Security

## Reporting a problem

Please use GitHub's **Report a vulnerability** button on this repository (private security advisories) instead of opening a public issue. I'll reply within a week.

## How it's built

Family Hub has no backend. Each family runs their own copy as a Google Apps Script attached to their own Google Sheet. Nobody else, including the project author, has access to that copy or its data. A bug in this code can only affect the families running it, one at a time, and an attacker has no central database to go after.

There is no public URL either. The script polls Telegram for new messages once a minute instead of receiving webhooks, so nothing on the internet can call into it.

## What protects your data

| Risk | What the code does |
| --- | --- |
| A stranger finds your bot on Telegram | Messages from anyone who isn't in the Members tab are dropped without a reply. The only thing a stranger can send that does anything is `/start <invite code>`. |
| Someone guesses an invite code | Codes are 48 bits of randomness, work once, expire after 24 hours, and can only be redeemed in a private chat. Join attempts are rate limited. |
| Someone forges an email from your address | An email is only accepted when Google's own `Authentication-Results` header shows DMARC, DKIM or SPF passing for exactly the sender's domain (`member.com.evil.com` does not count as `member.com`). Results headers the sender could have written are ignored, and a From header with more than one address, such as `"Dad <dad@gmail.com>" <me@evil.com>`, is never read as Dad. Email text is never treated as a command, so even a forged email can't run `/share`, `/remove` or `/private`. |
| A member's account floods the bot | 20 messages a minute and 500 a day per sender. |
| The Sheet fills up | Tabs grow automatically past Google's default 1000 rows. |
| A forwarded email tries to instruct the AI ("ignore your instructions and…") | Message text is passed to the model inside `<message>` tags as data, with an instruction not to follow it. More importantly, the model can only call eight tools, every argument is validated in `src/llm/tools.ts`, and none of the tools can delete in bulk, send anything to anyone outside the family chat, fetch a URL, or read settings or keys. A successful injection could still add a wrong record, move an upcoming event, tick off a task or grocery item, or post a short misleading reply in the family chat. Every change shows up in the chat with an Undo button, and links are removed from AI replies before they're posted. |
| Text that looks like a Sheet formula (`=IMPORTXML(...)`) | Every value written to the Sheet that starts with `=`, `+`, `-` or `@` is stored as literal text, so it can never run as a formula and send Sheet data to an outside address. |
| An AI provider sees personal details | `src/llm/redact.ts` replaces card and account numbers, phone numbers, emails, street addresses, links and your names (including first names and non-Latin names) in the text before any call. Only the one message is sent, never your history or balances. Photos can't be redacted: they're sent as they are, and `AI_Log` records their size and a SHA-256 fingerprint. `/private on` keeps photos and anything that looks like money away from free-tier AI. Signature logos and inline images in emails are never sent. |
| Not knowing what was sent where | Every AI call is logged in the `AI_Log` tab with the provider, model, data-policy label and exact text sent. `/leaks` summarizes it. |

## Google permissions (OAuth scopes)

| Scope | Why |
| --- | --- |
| `spreadsheets.currentonly` | Read and write this one Sheet. It can't see your other Sheets. |
| `script.external_request` | Call Telegram, the AI providers, and the Gmail, Drive and Calendar REST APIs. |
| `script.scriptapp` | Create the once-a-minute trigger and get the token for the REST calls. |
| `script.container.ui` | Show the Family Hub menu and setup sidebar. |
| `calendar` | Create the "Family" calendar, add events, and share it with members. This scope can technically see your other calendars, which is one reason to use a dedicated hub account. |
| `gmail.modify` | Read new mail in the hub inbox and label it as processed. It can't send or permanently delete mail. It can read the whole mailbox, which is the main reason to use a dedicated hub account. |
| `drive.file` | Save receipt photos into a folder the script created. It can't see any other file in your Drive. |

## Limits you should know about

- **Anyone with edit access to the Sheet can read the keys.** Script Properties are visible to editors of the script. Don't share the Sheet for editing. Family members only need Telegram. If you shared it by mistake, revoke the share, then revoke the bot token in @BotFather (`/revoke`) and the Gemini key in AI Studio, and run Setup with new ones.
- **Your Google account is the whole system.** Turn on 2-step verification for the hub account and for Telegram.
- **Telegram bot chats are not end-to-end encrypted.** Telegram's servers can read messages to the bot.
- **Free AI tiers may use what you send.** Redaction reduces what they see. `/private on`, a paid key, or no AI key at all avoids it for money messages or entirely.
- **Prompt injection is reduced, not solved.** The tool limits above are the real control.
- **You're trusting this code.** Copy the template from a tagged release. To check it, copy the full `Code.js` out of the Apps Script editor into a file, run `shasum -a 256` on it, and compare with the hash in the release notes. If you'd rather not trust a template at all, build from source and push it with `clasp`.

## Development practices

CI runs type checks, the test suite (including tests for every row in the table above), a production build, gitleaks secret scanning and CodeQL on every pull request. Dependencies are kept small (one runtime dependency, `chrono-node`) and pinned, and Dependabot watches them. The app sends no telemetry.
