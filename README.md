# Dellivery NDR Rescue

Dellivery NDR Rescue is an AI chat and voice system that contacts cash-on-delivery customers within minutes of a failed delivery to save the order before it returns to the seller. It speaks English, Hinglish, Hindi, Tamil, and Kannada to book a valid re-delivery slot, fix a bad address with a live pincode check, switch cash orders to prepaid, confirm a return, or honor `STOP`. Every shipment update requires an explicit customer "yes" after a clear read-back, writes safely to the Transport Management System (TMS) without duplicates, and gives operators a live console with one-click takeover.

- **Live app:** LIVE_URL
- **Demo video:** LIVE_URL

## Try It in 2 Minutes

1. Open LIVE_URL (or `http://localhost:3000` locally) and click **Try the demo**.
2. Sign in at `/login` with email `ops@dellivery.test` and password `changeme` (or click **Fill credentials**).
3. On the **Demo** page (`/console/demo`), pick a failed-delivery reason and language, then click **Create**.
4. Click **Open chat** or scan the QR code with your phone to open the customer chat (`/c/{token}`).
5. Reply as the customer (pick a date and slot, or type a new address) and reply **Yes** to the read-back prompt.
6. Watch the live preview and `/console` update every 3 seconds with chat messages and the shipment timeline, or toggle **Take over** to pause the bot and reply manually.
7. Click **Ring the customer** to make the open customer chat ring for a browser voice call, **Simulate no reply** to send the follow-up reminder, or **Call my phone** to test a Twilio phone call to `DEMO_CALL_TO`.

## Local Setup

Requires **Node.js 22** and **PostgreSQL 16+**.

```bash
# 1. Start local Postgres
docker run --name ndr-postgres \
  -e POSTGRES_PASSWORD=postgres \
  -e POSTGRES_DB=ndr_rescue \
  -p 5432:5432 -d postgres:16

# 2. Install dependencies and configure environment
npm install
cp .env.example .env
# Edit .env and set DATABASE_URL=postgres://postgres:postgres@localhost:5432/ndr_rescue,
# SESSION_SECRET (any strong random string), and TMS_API_KEY.

# 3. Run database migrations, start the app, and run tests
npm run db:migrate
npm run dev
npm test
```

### Environment Variables (`.env.example`)

All variables are optional at `next build` time (`src/lib/env.ts`); required keys are checked lazily at runtime.

| Variable | Purpose | Required or Optional |
| --- | --- | --- |
| `TMS_BASE_URL` | Base URL of the TMS API (`/v1` is appended by `TmsClient`) | Required at runtime |
| `TMS_API_KEY` | Default TMS bearer key for demo NDRs, webhooks, and open-NDR polling | Required for demo, webhook, and polling |
| `TMS_TENANT_ID` | TMS tenant identifier parsed in environment config | Optional |
| `DATABASE_URL` | PostgreSQL connection string (`prepare: false` supports Neon poolers) | Required at runtime |
| `GEMINI_API_KEY` | Google Gemini key for primary structured intent extraction | Optional (falls back to Groq, then keywords) |
| `GROQ_API_KEY` | Groq key for secondary LLM fallback extraction | Optional (falls back to keywords) |
| `SARVAM_API_KEY` | Primary speech provider for Saaras transcription and Bulbul synthesis | Optional. Falls back to Gnani when available. |
| `GNANI_API_KEY` | Gnani Vachana key for Prisma transcription and Timbre synthesis | Optional. Either key enables server speech. Browser calls fall back to Web Speech if neither provider is available. |
| `TWILIO_ACCOUNT_SID` | Twilio account SID for outbound phone calls | Optional (needed only for Twilio calls) |
| `TWILIO_AUTH_TOKEN` | Twilio auth token for placing calls and verifying webhook signatures | Optional (needed only for Twilio calls) |
| `TWILIO_FROM_NUMBER` | Twilio caller number for outbound calls | Optional (needed only for Twilio calls) |
| `EVAL_HOOKS_ENABLED` | Exposes `/api/eval/*` judge endpoints only when set to `"true"` | Optional (defaults to `false`) |
| `OPS_USERS` | Comma-separated `email:password` pairs for `/login` and `/api/ops/*` | Required for ops console login |
| `SESSION_SECRET` | Signs session cookies,webhook/TTS URLs, and derives the AES-256-GCM TMS key cipher | Required at runtime |
| `CRON_SECRET` | Bearer secret checked by `GET /api/cron/tick` | Optional (needed for cron endpoint) |
| `PUBLIC_BASE_URL` | Public origin for demo chat links, Twilio callbacks, and webhook registration | Optional (required by `scripts/register-webhook.ts`) |
| `REMINDER_AFTER_MINUTES` | Minutes without a customer reply before sending one reminder | Optional (defaults to `2`) |
| `VOICE_AFTER_MINUTES` | Minutes after first contact (once reminded) before starting a follow-up browser call | Optional (defaults to `4`) |
| `GEMINI_MODEL` | Comma-separated Gemini model IDs, tried in order | Optional (defaults to `gemini-3.5-flash-lite,gemini-3.1-flash-lite`) |
| `GROQ_MODEL` | Comma-separated Groq model IDs, tried in order after Gemini | Optional (defaults to `qwen/qwen3.8-27b,openai/gpt-oss-20b`) |
| `DEMO_CALL_TO` | Owner-verified phone number dialed by Twilio (never dials TMS customer phones) | Optional (needed only for Twilio calls) |

## Judge Endpoints

Both routes return `404 Not found` unless `EVAL_HOOKS_ENABLED=true`. Set `BASE_URL` to LIVE_URL or `http://localhost:3000`.

```bash
# 1. Start (or resume) a rescue conversation for an AWB
curl -sS -X POST "$BASE_URL/api/eval/conversations" \
  -H "Content-Type: application/json" \
  -d '{"awb":"<AWB>","tms_api_key":"<TMS_API_KEY>"}'

# 2. Send a customer turn (returns only after any TMS write finishes)
curl -sS -X POST "$BASE_URL/api/eval/conversations/<CONVERSATION_ID>/messages" \
  -H "Content-Type: application/json" \
  -d '{"text":"Deliver tomorrow evening"}'
```

Calling `POST /api/eval/conversations` again with the same `awb` and `tms_api_key` derives the same HMAC conversation ID and replays the original opening message without re-querying the TMS.

Before sending any TMS write, `src/lib/tms/journal.ts` commits `${ndrId}:${actionType}` and its payload to `tms_writes`. `TmsClient.write` (`src/lib/tms/client.ts`) retries `5xx`, `429` (`Retry-After`), network drops, and 10-second timeouts up to 6 attempts with exponential backoff using the **same `Idempotency-Key`**. If a write succeeded on the TMS but its HTTP response was lost, the retry receives the cached replay (`idempotent-replay: true`). If all retries still fail transiently, the client calls `GET /v1/shipments/{awb}` once to verify whether the shipment state matches the requested update; if unconfirmed, it marks the write `unknown`, hands off to an operator without claiming success, and reconciles unsettled writes after 120 seconds.

## Feature Status

| Feature | Status | Where in the Code | How to See It |
| --- | --- | --- | --- |
| M1: NDR ingestion & resilient TMS client | Built, not yet verified live | `src/lib/tms/client.ts`, `src/app/api/webhooks/tms/route.ts`, `src/app/api/ops/ingest/route.ts` | Click **Load open failed deliveries** on `/console/demo` or run `npm test` (`tests/tms/client.test.ts`) |
| M2: Multilingual rescue flows (all 5 NDR reasons) | Built, not yet verified live | `src/lib/agent/machine.ts`, `src/lib/agent/llm.ts`, `src/lib/agent/keywords.ts` | Create NDRs for each reason on `/console/demo` and complete a chat |
| M3: Idempotent TMS write-backs & reconciliation | Built, not yet verified live | `src/lib/tms/journal.ts`, `src/lib/orchestrator.ts` | Confirm a slot or address and inspect `tms_write_ok` in the `/console` timeline |
| M4: Safety, read-back consent, PII masking & `STOP` | Built, not yet verified live | `src/lib/agent/policy.ts`, `src/lib/agent/pii.ts`, `src/lib/crypto.ts` | Try Sunday dates, discounts, or `STOP` in `/c/{token}`; run `tests/agent/*` |
| M5: Customer chat & Ops console with takeover | Built, not yet verified live | `src/app/c/[token]/page.tsx`, `src/app/(ops)/console/page.tsx`, `src/components/ops/Detail.tsx` | Open `/console`, toggle **Take over**, and send a manual reply |
| M6: Judge evaluation HTTP hooks | Built, not yet verified live | `src/app/api/eval/conversations/route.ts`, `src/app/api/eval/conversations/[id]/messages/route.ts` | Run the two `curl` commands above with `EVAL_HOOKS_ENABLED=true` |
| G1: Evaluation harness & ₹/rescue report | Verified offline (`--llm`: Built, not yet verified live) | `scripts/eval-harness.ts`, `src/lib/evaluation/replay.ts`, `src/lib/evaluation/score.ts` | Run `npm run eval` (offline) or `npm run eval -- --llm` |
| G2: Per-brand configuration | Built, not yet verified live | `src/app/(ops)/console/brands/page.tsx`, `src/app/api/ops/brands/route.ts` | Edit tone, allowed actions, and languages on `/console/brands` |
| Voice call (Sarvam, then Gnani, then browser Web Speech) | Failover verified offline | `src/components/call/CallScreen.tsx`, `src/lib/voice/speech.ts`, `src/app/api/voice/stt/route.ts`, `src/app/api/voice/tts/route.ts` | Click **Ring the customer** on `/console/demo` or tap the phone icon in `/c/{token}` |
| Voice call (Twilio outbound phone call) | Built, not yet verified live | `src/lib/voice/twilio.ts`, `src/lib/voice/twilio-flow.ts`, `src/app/api/voice/twilio/start/route.ts` | Configure Twilio + `DEMO_CALL_TO`, then click **Call my phone** on `/console/demo` |
| Pincode check | Built, not yet verified live | `src/lib/agent/machine.ts`, `src/lib/tms/client.ts` | Create an `ADDRESS_ISSUE` demo, send a 5-digit or unserved pincode, watch `pincode_checked` |
| Tamil / Hindi / Kannada script | Verified in local UI & tests | `src/lib/agent/templates.ts`, `src/lib/agent/keywords.ts`, `src/app/layout.tsx` | Pick Hindi, Tamil, or Kannada on `/console/demo` or switch script mid-chat |

## Evaluation

Run offline keyword evaluation on the 300 scrubbed sample chats with `npm run eval`, or run with live Gemini/Groq extraction using `npm run eval -- --llm`. The harness (`scripts/eval-harness.ts`) writes `reports/eval-latest.md` and `reports/eval-latest.json` and exits non-zero if any chat repeats a write type.

It scores per-action and per-language outcome accuracy (including exact IST day offset, time slot, final pincode, rejection of `must_reject_pincode` before read-back, and zero duplicate writes), rescued shipment count, and ₹ cost per rescued shipment (`EVAL_RESULTS`).

Honest limits: `tests/fixtures/samples/sample_conversations.scrubbed.jsonl` contains no Kannada rows and repeats about 50 sentence patterns across 300 chats, so high sample accuracy alone overstates real-world robustness. To catch real failures, we added a **131-case** adversarial suite in `tests/agent/adversarial.test.ts`.

## AI Usage Log

| Tool | What It Did | How It Was Checked |
| --- | --- | --- |
| Claude Code | Lead: plan, shared contract (`docs/CONTRACT.md`), code review, merging worktrees, live tests | Typechecked and ran Vitest across every merge; verified contract routes, SQL migrations, and sandbox behavior |
| Codex (`gpt-6.3-astra`) | Backend core, voice & Twilio flows, eval harness, customer chat app, ops console, adversarial review of the agent | Checked with PGlite integration tests (`tests/orchestrator/backend.test.ts`), TMS retry/replay tests, voice budget/signature tests, and 131 adversarial cases |
| agy (Gemini 4 Neon) | Conversation agent (`src/lib/agent/*`) and review of the backend | Checked with IST policy, PII masking, state-machine, and 300-chat replay tests (`tests/agent/*`), plus multi-instance concurrency review |
| agy (Gemini 4 Carbon) | Discovery note (`docs/discovery.md`), `README.md`, `ARCHITECTURE.md` | Verified every statement, column, route, env var, and file path directly against source code and migrations |
| Google Stitch | Initial screen designs for customer chat, voice call screen, and ops console | Reviewed for mobile layout, light-theme contrast, Indic script rendering, and live state wiring before implementation |

Two real examples where AI output was wrong and got caught:
- **False confirmation on sample-tuned rules:** The first agent scored 100% on the 300 sample chats, but Codex's adversarial review failed **47 of 131** cases — including treating `"Don't confirm yet"` as a `"yes"` confirmation and firing an unapproved TMS write.
- **Concurrent turn race across server instances:** The first backend had no cross-instance conversation lock, allowing two serverless instances to process one customer's messages at the same time on stale `agent_state`. Backend review caught this and added 120-second Postgres row leases (`src/lib/db/lease.ts`) and shared rate buckets (`src/lib/tms/bucket.ts`).

## Known Limits

- **Web chat instead of live WhatsApp Business API:** Customers use token links (`/c/{token}`) rather than Meta WABA templates.
- **One write per action type per NDR:** Changing an already-confirmed slot triggers `PAYLOAD_CONFLICT` and hands off to an operator instead of overwriting silently.
- **Demo-only PSTN destination:** Twilio calls dial only `DEMO_CALL_TO` and never customer numbers from TMS payloads.
- **3-second HTTP polling & 28 req/min TMS cap:** UI updates poll every 3 seconds, open-NDR polling caps at 10 new chats per tick, and each TMS key is throttled to 28 requests/minute.
