# Dellivery NDR Rescue

The app opens a web chat for a non-delivery report (NDR) after a failed cash-on-delivery attempt. Customers can choose another slot, correct an address, switch to prepaid, confirm a return or send `STOP`. Operators can review the timeline and take over the chat.

[Live app](https://dellivery-rescue-desk.vercel.app) · [Architecture](ARCHITECTURE.md) · [API contract](docs/CONTRACT.md) · [Pilot goals](docs/discovery.md)

## Demo and Test Logins

1. Open the live app or [local app](http://localhost:3000), pick a scenario and language, and select **Try the demo**. It signs in with the public test login and opens the demo with your choices.
2. If you land on `/login` instead, use **Fill credentials** and **Sign in**. The example operator login is `ops@dellivery.test` with password `changeme`. The login page shows the first configured `.test` account.
3. In `/console/demo`, choose **Not reachable** and **English**, then **Create test delivery**. Select **Open chat** or scan the QR code on a device that can reach the app. The customer link `/c/{token}` grants access without a login. Keep it private.
4. Choose a day and time, select **Send my slot**, check the read-back and select **Confirm**. Use **View conversation** to inspect the shipment timeline in `/console`.
5. On a fresh, unanswered chat, expand **Test calls & reminders** and try **Simulate no reply** for the reminder or **Ring the customer** for a browser call. Use **Take over** in the console to reply manually. During takeover, **Close chat** closes an eligible chat and releases control without changing the shipment. The **Customer chat** QR button in the console gives a QR code and link for any conversation, so you can answer as that customer. **Call my phone** dials only `DEMO_CALL_TO`, which is not set on the live site.

## Operator console

- **Conversations** opens the priority queue. Search by waybill (AWB), brand or name. Use the filter button for a delivery issue, language, brand or status. Use **Previous** and **Next** to page through all matches. Each chat keeps its own draft while you stay in the queue.
- On smaller screens, switch between **Chat** and **Shipment & timeline**. The open chat combines local events across attempts with shipment history from the TMS. If the shipment read fails, use **Try now**. A later successful write in this chat clears its warning.
- **Metrics** starts with the rescue rate among customers who replied, the median time to resolve, cost per rescue and repeated writes prevented. Below that are the number contacted, how many have yet to answer and all rescues as a share of those contacted. **Handed off** and **No reply** are separate. **By source** compares live feed, demo and judge API chats.
- **Conversations by language** shows each language’s share of all conversations. Select a language under **Delivery issues** to see percentages within that language. Select a row to open the matching queue.
- **Brands** lists brands found in shipments and saved settings. Select a brand to edit its tone, actions and languages. The default language applies when a customer has no language preference. Changes take effect after saving.

## Local Setup

This example uses Node.js 22 (22.13 or later in that series), npm and PostgreSQL 16 in Docker. Start in the repository root.

```bash
docker run --name ndr-postgres \
  -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=ndr_rescue \
  -p 127.0.0.1:5432:5432 -d postgres:16
npm ci
cp -n .env.example .env
```

Edit `.env` before migrating. Use `.env` rather than `.env.local` because `drizzle.config.ts` and the scripts load it by default through `dotenv/config`. Keep any overrides consistent.

- Set `DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5432/ndr_rescue`.
- Set `SESSION_SECRET` to a private, stable random value. Supply a sandbox `TMS_API_KEY` for the demo and keep the example `TMS_BASE_URL` and `OPS_USERS`.
- Check that PostgreSQL is accepting connections before running the migrations and starting the server.

```bash
docker exec ndr-postgres pg_isready -h 127.0.0.1 -U postgres -d ndr_rescue &&
npm run db:migrate &&
npm run dev
```

Open `http://localhost:3000`. Run `npm test` in a separate terminal for the Vitest suite.

### Environment Variables

[.env.example](.env.example) lists all settings. `src/lib/env.ts` treats blank values as unset. Keep real credentials out of Git.

| Setting | Use |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection for migrations and app data. |
| `SESSION_SECRET` | Signs operator sessions, TMS webhook URLs and speech playback URLs. Also determines conversation IDs and the TMS key encryption key. |
| `OPS_USERS` | Comma-separated `email:password` pairs for operator login. Use `.test` addresses only for public demo credentials. |
| `TMS_BASE_URL` | Transport Management System (TMS) origin. The client appends `/v1`. |
| `TMS_API_KEY` | Used for demo creation, open NDR polling and webhooks. The eval API takes its own key. |
| `TMS_TENANT_ID` | Parsed but unused. |
| `PUBLIC_BASE_URL` | Origin for demo links and Twilio callbacks. Defaults to the request origin if unset. Required by `scripts/register-webhook.ts`. Use a public URL for external callbacks. |
| `EVAL_HOOKS_ENABLED` | Only `true` enables the judge routes. The example sets it to `true`. Unset means disabled. |
| `CRON_SECRET` | Required bearer secret for `GET /api/cron/tick`. Vercel sends it with each scheduled call. |
| `REMINDER_AFTER_MINUTES`, `VOICE_AFTER_MINUTES` | Default thresholds of 2 and 4 minutes from first contact. The automatic browser call requires a prior reminder and no customer reply. |
| `GEMINI_API_KEY`, `GROQ_API_KEY`, `NEBIUS_API_KEY` | Optional extraction keys. Providers without a key are skipped. |
| `NEBIUS_DAILY_LIMIT` | Most Nebius calls per day in IST, 100 by default. It protects a prepaid balance. |
| `GEMINI_MODEL`, `GROQ_MODEL`, `NEBIUS_MODEL` | Optional comma-separated model lists in priority order. Defaults appear below. |
| `SARVAM_API_KEY`, `GNANI_API_KEY` | Either enables server speech. Sarvam has priority. |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`, `DEMO_CALL_TO` | All four are required to dial the demo phone. The auth token also verifies Twilio callbacks. |

## How a conversation works

**Consent.** The agent reads back every slot, address, prepaid switch or return before writing to the TMS. Code then checks the customer's own words for a clear yes or an instruction that repeats the pending action. A model label alone cannot approve a change. If the words are not clear, the agent asks again. A correction needs a fresh read-back. So does a yes sent just after an operator hands the chat back.

**Returns.** A return cannot be undone, so its check is the strictest: a single unknown word means the agent asks again. "I will return home" and "cancel the return" never return the parcel. After one repeat, an unclear answer goes to a person.

**Addresses.** An address needs a house or flat number, a landmark and a six-digit PIN the TMS serves. "14C not 14B" changes only the flat number, and the agent reads the new address back.

**Opt-outs.** `STOP` and requests such as "please remove me from the message list" block contact at once, across every attempt of the same shipment and TMS key. "Don't message, call me" goes to a person instead.

**Privacy.** Before a model call, the agent masks names it knows or recognises, phone numbers in any script, emails and detected address details. Address questions use only the local keyword parser. Unfamiliar names, numbers written in words and places without address clues can still slip through.

**Intent extraction.** The default order is Gemini `gemini-3.5-flash-lite` → `gemini-3.1-flash-lite` → Groq `qwen/qwen3.8-27b` → `openai/gpt-oss-20b` → Nebius Token Factory `Qwen/Qwen3.8-27B` → local keywords. Each model gets up to 4 seconds within a 10-second total. The chain reserves 3.5 seconds for Nebius when configured and calls it at most `NEBIUS_DAILY_LIMIT` times a day. With no keys, extraction goes straight to keywords.

Each process skips the affected model on that provider for 10 minutes after HTTP 404. For 429 it uses `Retry-After` or `retryDelay`, defaulting to 20 seconds and capped at 60 seconds. See [extraction and consent](ARCHITECTURE.md#interpretation-and-consent) for how the agent handles invalid replies.

**Voice.** The app supports English, Hinglish in Latin letters, Hindi, Tamil and Kannada. Browser calls try Sarvam, then Gnani, then the browser's own Web Speech APIs where supported. Twilio gathers speech itself and plays audio from encrypted URLs. Detected address read-backs use browser fallback or a prompt to check chat on Twilio. A spoken yes on a Twilio call cannot save an address that was not read aloud. For slow replies it checks `/api/voice/twilio/wait` while the original turn finishes.

**Polling.** Chat, demo preview, queue and conversation detail poll every 3 seconds. Metrics poll every 15 seconds. The console reads shipment history when a chat opens and refreshes it when the status, outcome or latest write result changes. Polling pauses in hidden tabs or after 10 idle minutes and resumes on return or activity. Chat keeps polling for a ringing or active browser call.

## Feature Status

| Feature | Status | Evidence or scope |
| --- | --- | --- |
| M6 · Eval API with the real TMS sandbox | Verified on the live site | 6 of 6 scripted customers reached the expected outcome, including Hinglish and Tamil slot bookings, an English address correction and a prepaid switch. Each TMS write was recorded once. |
| Access checks | Verified on the live site | The console, ops API, cron and Twilio webhook rejected unauthenticated requests. |
| Sarvam and Gnani speech | Verified with real API calls from a local machine | Speech to text and text to speech in all five languages on both providers. Gnani took over when Sarvam refused the key. |
| Twilio phone call | Built and tested on one demo number | On the final test call the agent asked its question, understood "tomorrow evening" and read the date back. The call ended before a yes, so no booking has been made by phone yet. Switched off on the public site, because anyone could make that phone ring. Use the browser call there. |
| Light and dark theme | Checked on screen | Follows the device setting until the theme button is used. Text contrast is at least 4.5:1 in both. |
| Interactive home page | Checked on screen | Scripted sample chats, labelled as a sample. They make no AI calls. `tests/ui-ops/home.test.ts` |
| M1 · Webhook ingestion, open NDR polling and TMS retries | Verified by automated tests | `tests/orchestrator/backend.test.ts`, `tests/tms/client.test.ts` |
| M2 · Multilingual flows, slot and pincode checks | Verified by automated tests | `tests/agent/machine.test.ts`, `tests/agent/policy.test.ts`, `tests/agent/adversarial.test.ts` |
| M3 · Write journal, lost responses and recovery | Verified locally against the real sandbox | A proxy dropped the first reply to every write and added random 500 and 429 errors. All 6 scripted customers ended correctly and each write was recorded once. Also `tests/tms/client.test.ts`, `tests/orchestrator/backend.test.ts`. |
| M4 · Read-back checks, masking and opt-out | Verified by automated tests | `tests/agent/consent.test.ts`, `tests/agent/pii.test.ts`, `tests/agent/plan.test.ts` |
| M5 · Chat controls, takeover and operator replies | Verified by automated tests | `tests/ui-chat/chat.test.ts`, `tests/orchestrator/backend.test.ts` |
| Model order, timeouts and fallback | Verified on the live site | 48 questions sent by six chats at once were all answered: 16 by Gemini, 13 by Groq and 19 by Nebius. Also `tests/agent/llm.test.ts`. |
| Daily limit on Nebius calls | Verified by automated tests | `tests/orchestrator/daily-limit.test.ts` |
| Polling and browser call lifecycle | Verified by automated tests | `tests/ui-chat/poll.test.ts`, `tests/voice/routes.test.ts` |
| Speech budget and provider fallback | Verified by automated tests | `tests/voice/budget.test.ts`, `tests/voice/speech.test.ts` |
| Twilio callback signatures, waits and replay | Verified by automated tests | `tests/voice/twilio.test.ts` |
| G1 · Replay, scoring and cost per rescue | Verified by automated tests | `tests/evaluation/replay.test.ts`, `tests/evaluation/score.test.ts` |
| G1 · Report generation and optional model run | Built | `scripts/eval-harness.ts` |
| G2 · Brand settings API and action restrictions | Verified by automated tests | `tests/orchestrator/backend.test.ts`, `tests/agent/machine.test.ts` |
| Demo QR code and brand editor | Built | `/console/demo` and `/console/brands` |

## Judge Endpoints

Both endpoints return 404 unless `EVAL_HOOKS_ENABLED=true`. Use the waybill number (AWB) of an open NDR and its sandbox key. Replace the placeholders and copy `conversation_id` from the first response into the second URL. For local use, set `BASE_URL=http://localhost:3000`.

```bash
BASE_URL=https://dellivery-rescue-desk.vercel.app
curl -sS -X POST "$BASE_URL/api/eval/conversations" \
  -H 'Content-Type: application/json' \
  -d '{"awb":"<AWB>","tms_api_key":"<TMS_API_KEY>"}'

curl -sS -X POST "$BASE_URL/api/eval/conversations/<CONVERSATION_ID>/messages" \
  -H 'Content-Type: application/json' \
  -d '{"text":"Deliver tomorrow evening"}'
```

Starting again for the same attempt and key returns the stored opening. A new open NDR after a finished attempt can start a new chat. Choose a date from today through three days ahead in IST, skipping Sundays. After the slot read-back, send `{"text":"Yes"}` to the same message URL to book it. A successful response includes `messages` after the turn's write attempts. A busy eval turn returns 503 and can remain queued.

## Evaluation

The Gemini and Nebius figures were measured on 27 December 2026 on commit `b3931a5`, before that evening's agent changes:

| Chats | Gemini 3.5 Flash-Lite | Nebius Qwen3.8-27B | Keywords only |
| --- | --- | --- | --- |
| 75 held-out chats in five languages, never used for fixes | 68 of 75 | 70 of 75 | 61 of 75 |
| 48 practice chats, used to find and fix faults | 46 of 48 | 46 of 48 | 44 of 48 |
| 300 pilot samples, used during the build | Not scored | Not scored | 300 of 300 |

No scored chat produced a wrong type of write or a repeated write. The held-out figure is the one to trust, because the agent was built on the other two sets. We looked only at its totals, not at the failed chats.

That evening we made the consent rule stricter after reviews found sentences that could book or return a parcel by mistake. On commit `c3578d8`, keywords alone gave 58 of 75 held-out chats, down from 61, because the agent asks again more often. We could not repeat the Gemini run: its free daily quota was used up. The final version has no model figure yet.

`npm run eval` replays the 300 chats in `tests/fixtures/samples/sample_conversations.scrubbed.jsonl` offline with keywords. `npm run eval -- --llm` uses configured models and needs at least one model API key. Use scrubbed samples only. The standalone harness bypasses the live orchestrator’s extra masking and local address handling. Both modes simulate pincode checks and collect agent actions locally. They make no TMS writes. If a sample ends at a confirmation prompt, the harness adds a yes in the sample language.

`scripts/eval-harness.ts` writes `reports/eval-latest.md` and `reports/eval-latest.json`. It reports accuracy by language and expected action. Scoring checks IST day offsets, slots, final pincodes and required pincode rejections. Repeating a write type in a chat causes a nonzero exit. Only correct reattempts, address updates and prepaid switches count as rescues. The cost estimate covers LLM usage only.

The 300 samples contain 123 distinct sequences of customer messages and no Kannada rows. The separate `tests/fixtures/samples/blind_dev.jsonl` has 75 chats, including Kannada. `tests/agent/adversarial.test.ts` adds 131 cases outside the default replay.

## AI Usage Log

| Tool | Contribution | Checks |
| --- | --- | --- |
| Claude Code | Planning, shared contract, integration, review and live checks | The live eval and access checks are listed above. |
| Codex (`gpt-6.3-astra`) | Backend, chat, console, voice, Twilio, evaluation harness and adversarial review | Backend, UI, voice and scoring tests listed above. |
| Codex, Claude Code | Nebius fallback (Codex) and its daily limit (Claude Code) | `tests/agent/llm.test.ts`, `tests/orchestrator/daily-limit.test.ts` and the live check above. |
| Codex | Gnani adapter in `src/lib/voice/gnani.ts` and speech fallback | `tests/voice/gnani.test.ts`, `tests/voice/speech.test.ts` and the local API checks above. |
| Codex | Documentation check for README, architecture, contract and discovery | Checked source, migrations, test cases, example settings, package scripts and Git history. Parsed both Mermaid diagrams offline. |
| agy (Gemini 4 Neon) | Conversation agent and backend review | Policy, consent, masking and replay tests under `tests/agent`. |
| agy (Gemini 4 Carbon) | Discovery note and first README and architecture drafts | Reviewed against the implementation in the documentation check. |
| Google Stitch | Initial chat, call and console designs | Implemented screens are under `src/components/chat`, `src/components/call` and `src/components/ops`. |
| Codex, agy, Claude Code | Reviewed the finished app and fixed consent, opt-out, address and console faults on 27 December 2026 | `tests/agent/consent.test.ts`, `tests/orchestrator/backend.test.ts`, `tests/orchestrator/follow-up.test.ts` |

Two issues found during review explain the current safeguards.

- The original agent trusted a `confirm_yes` label. Commit `9a2915a` added a consent check against the customer's words. `tests/agent/consent.test.ts` forces a false positive on “Don't confirm yet, let me check” and expects no action.
- The first backend (`479bd69`) ordered turns only within one process. Commit `df87375` added a fixed 120-second PostgreSQL lease and shared TMS rate buckets. Commit `3a0fdae` changed the lease to **30 seconds, renewed every 10 seconds** while the worker still owns the unexpired lease.

## Known limits

- The demo shares a private web chat link. It sends no SMS or WhatsApp messages, collects no payments and does not verify final delivery.
- Some natural confirmations get the question once more. An address told as a long story can take a second message.
- One TMS key allows 28 requests a minute. After that, replies wait for the next minute.
- With no page open, a schedule runs every 15 minutes, day and night, and can start up to 15 minutes late. It polls for new failed deliveries and finishes queued work at any hour. It sends reminders and places calls only from 09:00 to 21:00 IST. The schedule needs `CRON_SECRET`.
- Two delivery attempts of the same shipment that are open at the same time are not fully handled.
- A phone read-back can be held back if the waybill number looks like a phone number.
- A change to a completed booking needs an operator.
