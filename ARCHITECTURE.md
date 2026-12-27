# Dellivery NDR Rescue: Architecture

## 1. System and Rescue Diagrams

```mermaid
flowchart TB
  Judge["Judge Harness"] -->|"POST /api/eval/*"| EvalAPI["Judge Endpoints (EVAL_HOOKS_ENABLED)"]
  TMS["TMS Sandbox API"] -->|"POST /api/webhooks/tms?sig="| Ingest["Webhook & Open-NDR Polling"]
  Cron["GET /api/cron/tick & after() tickIfDue"] --> Ingest
  Ingest -->|"GET /v1/ndr"| TMS

  Chat["Customer Chat (/c/[token])"] -->|"GET & POST /api/chat/[token]"| Orch["Orchestrator (src/lib/orchestrator.ts)"]
  Voice["Browser Call & Twilio (/api/voice/*)"] -->|"STT / TTS via Sarvam with Gnani backup"| Orch
  Ops["Ops Console (/console & /api/ops/*)"] -->|"Takeover, Manual Reply, Demo, Metrics"| Orch
  EvalAPI --> Orch
  Ingest --> Orch

  Orch -->|"120s Row Lease, Journal, Shared Bucket"| DB[("PostgreSQL (Drizzle ORM)")]
  Orch -->|"Masked Text + Safe Context"| Agent["Agent + Consent & Policy Guard (src/lib/agent)"]
  Agent -->|"Strict JSON Extraction"| LLM["LLM Chain: Gemini -> Groq -> Keywords"]
  Agent -->|"GET /v1/pincodes/{pin}"| TmsClient["TmsClient + Write Journal (src/lib/tms)"]
  Orch -->|"Ordered Idempotent Writes"| TmsClient
  TmsClient -->|"Bearer Key + Idempotency-Key"| TMS
```

```mermaid
sequenceDiagram
  autonumber
  participant C as Customer (/c/[token])
  participant O as Orchestrator
  participant A as Agent + Consent Guard
  participant L as LLM Chain
  participant DB as PostgreSQL
  participant T as TmsClient + TMS API

  C->>O: POST /api/chat/{token} ("Tomorrow evening")
  O->>DB: Acquire 120s lease (lock_token) & store message
  O->>A: agentStep(state, ndr, text)
  A->>L: maskPII(text) -> Gemini / Groq / Keywords
  L-->>A: {intent: "provide_slot", dayOffset: 1, slot: "evening"}
  A-->>O: Validate IST date (no Sunday), stage pending, confirm_slot read-back
  O->>DB: Save awaiting_confirmation + read-back reply, release lease
  O-->>C: "To confirm: re-attempt delivery on YYYY-MM-DD (evening)..."

  C->>O: POST /api/chat/{token} ("Yes")
  O->>DB: Acquire 120s lease & store message
  O->>A: agentStep(confirm_slot, pending, "Yes")
  A-->>O: Consent verified -> emit reattempt action
  O->>DB: Insert tms_writes (key = "{ndrId}:reattempt", status = "pending")
  O->>T: POST /v1/shipments/{awb}/reattempt (Idempotency-Key: "{ndrId}:reattempt")
  Note over O,T: TMS commits reschedule, but HTTP response is lost (timeout)
  O->>T: Backoff & retry POST with SAME Idempotency-Key: "{ndrId}:reattempt"
  T-->>O: 200 OK (idempotent-replay: true, shipment)
  O->>DB: Mark tms_writes "ok" (attempts=2, replays=1), status="resolved", save reply, release lease
  O-->>C: "Done! Your delivery is scheduled..."
```

## 2. Data Model (`src/lib/db/schema.ts`)

PostgreSQL is accessed through Drizzle ORM (`prepare: false` in `src/lib/db/index.ts` for Neon transaction poolers) across ten tables defined in `drizzle/0000_minor_rockslide.sql` and `drizzle/0001_conversation_safety_and_calls.sql`:

| Table | Purpose | Key Columns |
| --- | --- | --- |
| `conversations` | One rescue thread per `(awb, tmsApiKey)` | `id` (HMAC PK), `token` (unique chat secret), `awb`, `ndr_id`, `tms_key_enc`, `reason_code`, `brand`, `lang`, `status`, `outcome`, `agent_state` (JSONB), `human_takeover`, `ndr` (JSONB), `lock_token`, `locked_until`, `first_contact_at`, `reminder_sent_at`, `voice_call_at`, `resolved_at`, `finished_at`, `tts_calls`, `tts_characters`, `stt_seconds` |
| `messages` | Ordered chat and voice transcript | `id`, `conversation_id`, `role` (`customer \| agent \| ops \| system`), `text`, `channel` (`web \| eval \| voice \| twilio`), `created_at` |
| `timeline_events` | Per-shipment audit log rendered in `/console` | `id`, `awb`, `conversation_id`, `type` (17 lifecycle/write event types), `data` (JSONB), `created_at` |
| `tms_writes` | Write-ahead journal for idempotent TMS mutations | `idempotency_key` (`${ndrId}:${action}` PK), `conversation_id`, `awb`, `action`, `payload` (JSONB), `status` (`pending \| ok \| unknown \| failed`), `attempts`, `replays`, `last_error`, `updated_at` |
| `tms_buckets` | Cross-instance token bucket per TMS API key | `key_hash` (SHA-256 PK), `tokens`, `updated_at`, `paused_until` |
| `brand_configs` | Per-brand tone, action, and language policy (G2) | `brand` (PK), `tone` (`friendly \| formal`), `allowed_actions` (`text[]`), `languages` (`text[]`), `updated_at` |
| `llm_usage` | INR cost ledger for LLM tokens and speech from Sarvam or Gnani | `id`, `conversation_id`, `provider`, `model`, `input_tokens`, `output_tokens`, `cost_inr`, `created_at` |
| `voice_calls` | Browser and Twilio call state tracking | `id`, `conversation_id`, `kind` (`browser \| twilio`), `status`, `twilio_sid`, `follow_up`, `started_at`, `ended_at` |
| `login_failures` | Brute-force throttle for operator login | `email_hash` (SHA-256 PK), `failures`, `window_start` |
| `job_claims` | Distributed lock throttling background ticks to 20s | `name` (PK), `claimed_at` |

## 3. How a Turn Works

1. **Ingress and deadline:** `src/app/api/chat/[token]/route.ts`, `src/app/api/eval/conversations/[id]/messages/route.ts`, or `src/lib/voice/twilio-http.ts` validates input via `src/app/api/_route.ts`, sets a 90-second turn deadline (`requestDeadline()` in `src/lib/tms/client.ts`), and calls `handleCustomerMessage` (`src/lib/orchestrator.ts`).
2. **Lease acquisition:** `withLease` (`src/lib/db/lease.ts`) claims `lock_token` and `locked_until = now() + 120s` on `conversations`, polling every 200 ms until `deadline` if another turn is active.
3. **Inbound persistence and fast guards:** Inside a transaction, `processTurn` (`src/lib/orchestrator.ts`) updates `last_customer_at`, inserts the customer row in `messages`, appends `message_received` (`src/lib/timeline.ts`), and ends any ringing follow-up call (`src/lib/voice/calls.ts`). Opted-out chats return `[]`. `extractKeywords` (`src/lib/agent/keywords.ts`) checks for `STOP` immediately; non-`STOP` turns exit early if `human_takeover` is active or the status is final.
4. **Masking and extraction:** `agentStep` (`src/lib/agent/machine.ts`) masks PII via `maskPIIWithMap` (`src/lib/agent/pii.ts`) and calls `createLlmExtractor` (`src/lib/agent/llm.ts`), racing against `deadline - 1500ms`.
5. **Policy and read-back:** `src/lib/agent/policy.ts` and `src/lib/agent/machine.ts` validate IST dates, slots, brand `allowedActions`, and 6-digit pincodes (`TmsClient.checkPincode`), staging `state.pending` until `confirm_yes`. `llm_usage` and `outcome_extracted` are logged.
6. **Journaled writes:** Each emitted `TmsAction` runs sequentially through `writeAction` (`src/lib/tms/journal.ts`) and `TmsClient.write` (`src/lib/tms/client.ts`) after re-checking `human_takeover` and lease ownership. Any failed or `unknown` non-`opt_out` write transitions the turn to `handed_off` with `writeFailedMessage`.
7. **Commit and release:** A final transaction verifies `ownsLease`, updates `conversations`, stores agent `messages` only after all writes settle, and releases `lock_token` in `finally`.

## 4. Reliability

- **Retry and backoff:** `TmsClient` retries `5xx`, `429`, network errors, and 10-second per-attempt timeouts up to 6 attempts with `min(8000, 500 * 2^(attempt - 1))` ms backoff plus 0–249 ms jitter, honoring `Retry-After` headers. Non-429 `4xx` responses are final.
- **Shared rate limiter:** `src/lib/tms/bucket.ts` enforces 28 requests/minute per hashed TMS key in Postgres (`tms_buckets`) via atomic conditional upserts and shares `429` pause windows across instances, falling back to in-process memory only if Postgres is unreachable.
- **Deadline:** Every turn shares a 90-second budget (inside Vercel's 120-second `maxDuration`), reserving 1.5 seconds to persist handoff state and release the lease if providers stall.
- **Idempotency key design:** `writeAction` commits `${ndrId}:${actionType}` and its JSON payload to `tms_writes` before any HTTP POST. Retries always reuse the journaled key and payload; conflicting later payloads fail with `PAYLOAD_CONFLICT` and hand off. Conversation creation is likewise deduplicated via `HMAC-SHA256(SESSION_SECRET, ["ndr/conversation/v1", awb, apiKey])`.
- **Verification:** If retries exhaust without a definitive response, `TmsClient.write` calls `GET /v1/shipments/{awb}` once and verifies whether `next_attempt`, `address`, `payment_mode`, `opted_out`, or `RTO*` status matches the requested change before returning `ok` or `unknown`.
- **Reconciliation:** `reconcileWrites` (`src/lib/tms/journal.ts`), invoked by `GET /api/cron/tick` and `after(() => tickIfDue())` (throttled via `job_claims`), replays `pending` or `unknown` writes older than 120 seconds under a non-blocking lease and repairs conversation status.
- **Per-conversation lease:** Database row leases (`lock_token`, `locked_until`) outlive pooled transaction connections while waiting on LLM/TMS I/O, and `ownsLease` predicates prevent stale workers from overwriting newer state or releasing another worker's lock.

## 5. Safety

- **Consent guard:** `src/lib/agent/machine.ts` never emits `reattempt`, `address`, `payment_mode`, or `rto` on the proposal turn; it reads back `state.pending` in a `confirm_*` phase and writes only on explicit `confirm_yes`, while `src/lib/agent/keywords.ts` blocks `confirm_yes` when negation tokens or new slot/address fields appear.
- **Date and pincode rules in code:** `src/lib/agent/policy.ts` enforces IST (`UTC+05:30`) dates from `today` to `today + 3` excluding Sundays and deterministic slot boundaries (`<12` morning, `12–16` afternoon, `>16` evening). `machine.ts` checks `/^\d{6}$/` and live `checkPincode` serviceability before address read-back.
- **PII masking:** `src/lib/agent/pii.ts` replaces emails, 10–13 digit phone numbers, house/flat numbers (`[HOUSE]`), and first names before LLM calls while keeping 6-digit pincodes, restoring `[HOUSE]` locally afterward. UI surfaces mask AWBs and phone numbers, and error handlers strip raw payloads.
- **STOP:** Global `STOP` detection bypasses the LLM, takeover, and terminal states, commits `optedOut: true` and ends open calls before the TMS `/opt-out` request leaves, sends one confirmation, and permanently blocks further outreach.
- **No promises:** `refund_or_discount` intents return fixed `noPromiseText` templates refusing discounts, refunds, or free delivery; template-only replies prevent hallucinated concessions.
- **Encrypted TMS key:** `src/lib/crypto.ts` derives an HKDF-SHA256 key from `SESSION_SECRET` to encrypt `tms_key_enc` with AES-256-GCM and random 12-byte nonces, omitting `tmsKeyEnc` from general queries.
- **Never dialling TMS numbers:** `placeCall` (`src/lib/voice/twilio.ts`) accepts no phone parameter and dials only `DEMO_CALL_TO`.

## 6. Trade-Offs

- **Next.js monolith:** *Decision:* Run API routes, orchestrator, customer chat, and ops console in one Next.js 15 Node app. *Why:* Zero cross-service deployment drift for a 5-day build on Vercel. *Gave up:* Independent scaling and long-lived background workers beyond 120-second request limits.
- **Postgres lease instead of a queue:** *Decision:* Serialize turns and ticks with `conversations` row leases and `job_claims` in Postgres. *Why:* Avoided operating Redis/SQS while remaining safe on Neon transaction poolers. *Gave up:* High-throughput backpressure, dead-letter queues, and sub-50ms job dispatch.
- **Polling instead of WebSockets:** *Decision:* Poll `/api/chat/[token]` and `/api/ops/*` every 3 seconds (piggybacking `after()` ticks). *Why:* Stateless serverless compatibility without a sticky socket tier. *Gave up:* Sub-second push updates and lower idle database read volume.
- **LLM only for understanding, templates for replies:** *Decision:* Restrict LLMs to Zod-validated `Extraction` JSON and render all customer text from `src/lib/agent/templates.ts`. *Why:* Guarantees policy compliance, zero false promises, and accurate Tamil/Hindi/Kannada scripts. *Gave up:* Open-ended conversational nuance on unusual questions.
- **Gemini then Groq then keywords:** *Decision:* Try `gemini-3.5-flash-lite` -> `gemini-3.1-flash-lite` -> `qwen/qwen3.8-27b` -> `openai/gpt-oss-20b` -> deterministic `extractKeywords` (4s per model, 10s total). *Why:* Keeps low cost/latency on Gemini, survives single-provider outages via Groq, and keeps `STOP`/slots/pincodes working with zero keys. *Gave up:* Consistent extraction quality when degraded to regex rules on complex prose.
- **Speech failover.** Browser calls and Twilio playback use Sarvam (`saaras:v4`, `bulbul:v4-flash`) first and Gnani Vachana (`prisma-v3.0`, `timbre-v3.0`) as backup. Each request reserves conversation budget once and logs the answering provider's cost. Both providers share a 20-second deadline. Sarvam gets 8 seconds per attempt. The process skips Sarvam for 10 minutes after HTTP 401, 402 or 403 and 30 seconds after 429. Gnani retries a 429 once after 1.1 seconds. Browser calls can fall back to Web Speech.
- **One reschedule per NDR, changes go to a human:** *Decision:* Key `tms_writes` by `${ndrId}:${actionType}` and hand off `PAYLOAD_CONFLICT`. *Why:* Eliminates duplicate courier re-attempts and conflicting retries. *Gave up:* Self-service rescheduling if a customer changes their mind after confirming.

## 7. Production Changes at 2,000 Brands

- **Real messaging and compliant telephony:** Integrate WhatsApp Business API templates with SMS fallback, and replace `DEMO_CALL_TO` with verified customer dialing backed by TRAI/DND checks and quiet-hour rules.
- **Dedicated event queue and per-tenant TMS budgets:** Replace 3-second poll-driven `after()` ticks and the 10-NDR ingest cap with durable queues (SQS or Kafka) and per-brand TMS credentials/rate tiers above 28 req/min.
- **Streaming voice, push console, and enterprise security:** Move Twilio and browser calls to bidirectional WebSocket audio streams, replace `/console` polling with SSE/WebSockets + cursor pagination, adopt SSO/RBAC in place of `OPS_USERS`, and move `tms_key_enc` encryption to KMS-managed envelope keys with rotation.
