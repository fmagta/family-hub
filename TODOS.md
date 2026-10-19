# TODOS

## Channels

### Capture at source (screenshots and share sheet)

**What:** Accept screenshots and shared text from a phone's share sheet. On iOS, a Shortcut posts to a web endpoint. On Android, the user shares to the hub Gmail address. Each item is filed as an event, plus a todo when there's something to bring or pay.

**Why:** Household info usually arrives in school emails and group chats, not as typed messages to a bot. Sharing a screenshot meets people where the info already is.

**Context:** This is the planned fallback if a first family member sends fewer than 5 messages in week 1 of dogfooding. The Gemini vision path, the email channel and `AI_Log` already exist.
- Re-adding a web endpoint brings back the Apps Script 302 redirect problem. iOS Shortcuts follow the redirect, so it works, but the endpoint needs a rotatable shared secret.
- Screenshots can't be redacted, so they go behind `/private`.

**Effort:** M
**Priority:** P2
**Depends on:** The dogfood week 1 result.

### Voice note transcription

**What:** Send voice notes to Gemini, which accepts audio input, and file the transcript the same way a text message would be.

**Why:** Families send voice notes all the time. Right now they get a "please type it" reply.

**Context:** Audio can't be redacted, so this should go behind `/private` and be logged in `AI_Log` with a size and hash, the same way images are. Telegram delivers voice notes as OGG/Opus.

**Effort:** M
**Priority:** P3
**Depends on:** The "please type it" reply, plus evidence from the Messages log that voice attempts actually happen.

## Parser

### Arabic rules parser

**What:** Add to `src/parse/rules.ts`:
- Arabic keywords (need, bought, todo, done, spent)
- Arabic-Indic digits (٠-٩)
- Arabic weekday and month names

**Why:** Right now every Arabic message falls through to the AI. That breaks the "most messages stay private" promise for Arabic-speaking families, which may be the strongest market.

**Context:** chrono-node has no Arabic locale, so dates need hand-written patterns. Name redaction already handles non-Latin names (Unicode boundaries in `redact.ts`). Start by collecting real Arabic family messages as test fixtures.

**Effort:** L
**Priority:** P3
**Depends on:** Evidence that Arabic-speaking families want this.

## Infrastructure

### Public template Sheet in a dedicated account

**What:** A blank template Sheet owned by its own Google account, with the bundle pushed through its own folder and `.clasp.json` (`clasp -u template`). Setup is never run on it. Before sharing it "anyone with the link can view", confirm it has no Script Properties.

**Why:** The README's "make a copy" link must never point at a family's live Sheet. Copying a live Sheet would copy its data, and possibly its keys. A dedicated account also keeps the maintainer's personal email off the shared file.

**Context:** This was deferred from the 2026-10-18 reviews because the template only matters for the public release, and the release waits on the dogfood result. `clasp -u <name>` picks which login is used, not which script. Use one directory per target so a push can't go to the wrong project. On each release, push the new bundle to the template and list the `Code.js` SHA-256 in the release notes.

**Effort:** S
**Priority:** P2
**Depends on:** Dogfood premise 1 passing, then the decision to go public.

### Adopt TypeScript 7 and vitest 5

**What:** Upgrade the parked major versions (TypeScript 7, vitest 5, @types/node 26) and remove their ignore rules from `dependabot.yml`.

**Why:** Ignoring majors forever also hides security fixes that only ship in majors.

**Context:** These were parked before launch to keep `main` green. TypeScript 7 is the new native compiler, so check `tsc --noEmit` behavior and the esbuild build. Run `npm run check` on a branch.

**Effort:** S
**Priority:** P3
**Depends on:** The launch being done.

## Completed
