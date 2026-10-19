# Contributing

Thanks for helping. A few things keep this project trustworthy for the families running it.

## Ground rules

- **No new data flows without saying so.** Anything that sends data to a new service needs a row in PRIVACY.md and SECURITY.md, and has to show up in `AI_Log` or a similar visible log.
- **The AI only gets tools.** New capabilities go through `src/llm/tools.ts` with validation and a test. Don't add tools that delete in bulk, message people outside the family chat, fetch URLs, or read settings.
- **Keep dependencies rare.** The whole app ships as one file into people's Google accounts. Ask in an issue before adding a runtime dependency.
- **No personal data in the repo**, including tests and screenshots. Use made-up names.

## Workflow

```sh
npm ci
npm run check     # typecheck + tests + build
```

Core logic never calls Apps Script directly. It goes through `src/platform.ts`, which `tests/fakes.ts` implements in memory, so almost everything can be tested in Node. Only `src/gas/` touches `SpreadsheetApp`, `UrlFetchApp` and friends.

To try a change for real, set up a staging target as described in [deploy/README.md](deploy/README.md), run `npm run push:staging`, then work through [docs/SMOKE.md](docs/SMOKE.md).

## Good first contributions

- More rules in `src/parse/rules.ts` (with fixtures in `tests/rules.test.ts`), so fewer messages need an AI
- Other languages for the rules parser
- WhatsApp or SMS adapters in `src/channels/`
