# Privacy

Family Hub has no company or server behind it. It runs in your Google account and talks to the services listed below. Nothing is sent to the project author, and there's no analytics or telemetry.

## Where your data goes

| Service | What it receives | Kept where |
| --- | --- | --- |
| **Google** (Sheets, Calendar, Drive, Gmail, Apps Script) | Everything: messages, records, receipts | In your own Google account, under Google's terms |
| **Telegram** | Every message you send to the bot and every reply | Telegram's servers. Bot chats are not end-to-end encrypted. |
| **Gemini API** (if you add a key) | Only messages the built-in rules couldn't read, with names, numbers, emails, phones, addresses and links replaced first. Receipt photos you send, as they are (photos can't be redacted). | On the free tier, Google may use it to improve its products and people may review it. With billing on (a paid key), Google says it doesn't. |
| **OpenRouter / Groq** (only if you add keys) | Same as Gemini, and only when the providers before them failed | Depends on the model's host. OpenRouter's free models may log or train on prompts. |

## What you can see and control

- The `AI_Log` tab lists every AI call: when, which provider and model, its data-policy label, the exact text sent, and for photos the size and a SHA-256 fingerprint.
- `/leaks` in Telegram summarizes the last 7 days (or `/leaks 30`). The weekly summary has a one-line count.
- Each bot reply says whether it was handled by the rules (nothing left Google) or by which AI.
- `/private on` stops money messages (anything with numbers or words like paid, bill, salary) and all photos from going to free-tier AI.
- The `redact_names` setting hides extra names, such as your children's.
- Leaving out every AI key keeps all processing inside Google. You lose receipt reading and free-form messages.

## Deleting your data

Delete the Sheet, the "Family" calendar, and the "Family Hub receipts" Drive folder. Revoke the bot in @BotFather. Delete the Gemini key in AI Studio. What a provider already received is covered by that provider's retention policy.
