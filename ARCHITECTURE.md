# Dellivery NDR Rescue architecture

Next.js 15 serves the customer chat, operator console and Node.js API routes. Drizzle uses PostgreSQL with `prepare: false`. The app stores each non-delivery report (NDR) and sends confirmed shipment changes to the Transport Management System (TMS). The [HTTP contract](docs/CONTRACT.md) lists the routes and payloads.

## System

```mermaid
flowchart TB
  Chat["Customer chat and browser call"] --> API["Chat routes"]
  Chat --> Speech["Speech routes"]
  Phone["Twilio"] -->|Gather| Inbox["Customer message inbox"]
  Phone -->|Wait| Wait["Read stored replies"]
  Wait --> DB[(PostgreSQL)]
  Phone -->|Signed playback URL| Speech
  Speech --> Providers["Sarvam then Gnani"]
  API --> Inbox
  Eval["Eval routes"] --> Inbox
  Eval --> Start["Start or resume conversation"]
  Ingest["TMS webhook, demo and open NDR polling"] --> Start
  Start --> Client["TMS client"]
  Start --> DB
  Ops["Ops API"] -->|Takeover and manual replies| DB
  Inbox --> DB
  Inbox --> Worker["Turn worker"]
  Worker --> Agent["Agent and consent checks"]
  Agent --> Local["Local keyword parser"]
  Agent -->|Eligible masked turns| Extract["Gemini, Groq, Nebius, then keywords"]
  Agent -->|Pincode lookup| Client
  Worker --> Journal["Write journal"]
  Journal --> DB
  Journal --> Client
  Client --> TMS["TMS sandbox"]
```

## One booking with a lost response

The customer selects a valid slot. The first TMS request succeeds but its response never arrives.

```mermaid
sequenceDiagram
  participant C as Customer
  participant O as Orchestrator
  participant D as PostgreSQL
  participant A as Agent
  participant T as TMS
  C->>O: Request a day and slot
  O->>D: Queue message, then acquire 30-second lease
  O->>A: Interpret the request and validate the date
  A-->>O: Pending reattempt and read-back
  O->>D: Save proposal and reply, clear queue flag
  O->>D: Release lease
  O-->>C: Ask for confirmation
  C->>O: Confirm the displayed proposal
  O->>D: Queue confirmation, then acquire a new lease
  O->>A: Check consent and revalidate date
  A-->>O: Reattempt action
  O->>D: Commit pending write and payload
  O->>T: POST reattempt with idempotency key
  Note over O,T: Response lost after booking
  O->>D: Recheck ownership and record retry
  O->>T: Retry with the same key and body
  T-->>O: Replay of the successful write
  O->>D: Mark write ok, then save resolution and reply
  O->>D: Release lease
  O-->>C: Confirm the booking
```

## Conversation and turn order

1. `src/lib/orchestrator.ts` looks up the conversation by ID. The ID is an HMAC-SHA256 of a version tag, waybill number (AWB) and TMS key, signed with `SESSION_SECRET`. Later attempts on the same AWB and key include the NDR ID in the conversation ID. A repeat start for an attempt returns the saved opening. A new start saves the NDR snapshot, a random chat token, the opening and the first timeline events together.
2. `src/lib/orchestrator/inbox.ts` briefly locks the conversation row, saves the customer message with `queued_turn` and records `last_customer_at`. It checks for opt-outs before waiting for a worker. “Please remove me from the message list” and `STOP` both qualify, even during takeover or after a booking.
3. `src/lib/db/lease.ts` claims a **30-second lease** with a new `lock_token`. Every **10 seconds** the worker resets `locked_until` to 30 seconds from database time if the token still matches and the lease has not expired. Waiting requests retry at intervals of up to 200 ms. Recovery skips busy rows. Cleanup stops renewal and releases only the matching token.
4. The worker processes queued messages in ID order through the requested message. `src/lib/orchestrator/turn.ts` checks status, opt-out and takeover. A change to `takeover_version` invalidates earlier automated work even if the operator has already released control. A stale `pendingId` cannot confirm a different proposal.
5. The worker runs actions in order. It checks lease ownership again before clearing `queued_turn` and saving state and linked replies in one transaction. A write already in flight can succeed during takeover. Its result is recorded and the operator handles the reply.
6. A repeated `clientId` in the same conversation reuses the stored message and its linked replies. If work remains queued at the deadline, chat returns a retryable 409 and eval returns 503. A retry, a later message or a background tick can resume it.

`src/lib/orchestrator/attempts.ts` locks the first conversation for the AWB and TMS key. New attempts use the same lock. An explicit opt-out blocks outreach immediately and closes open calls across every attempt for that pair. A request in an old chat therefore covers the latest attempt and prevents new starts. The same AWB under another key is unaffected. Only the first request queues an opt-out write and acknowledgement. The local block survives a failed write.

The chat and eval message routes set `maxDuration = 120` seconds. `requestDeadline()` in `src/lib/tms/client.ts` gives the request a 90-second budget. The inbox reserves 1.5 seconds for saving and releasing the lease.

## Interpretation and consent

### What reaches a model

1. `machine.ts` handles explicit opt-outs and simple greetings without extraction. Otherwise `pii.ts` masks the customer's known name and its parts, recognised self-introductions, email addresses and phone numbers. Phone matching uses decimal digits in any script. It covers runs of eight or more digits and common separated formats with 10 to 13 digits. Labelled house numbers and shorthand units get separate placeholders.
2. The local parser can still read place names and PINs. Before remote extraction, `maskAddress` replaces detected street, building, landmark and city words and PINs with numbered placeholders. It keeps delivery vocabulary, dates and time cues readable. The agent restores address fields locally from that turn's map. It also masks the AWB and address in its previous read-back.
3. The live worker in `turn.ts` checks both the current message and the last agent reply again against the full NDR name. It normalises Devanagari, Tamil and Kannada digits. **Only the keyword parser runs in `collect_address` and `confirm_address`** or if either masked message still triggers `hasAddressDetails`. That check looks for a house marker, long digit sequences, street endings or landmark cues. Finished conversations that qualify for processing also stay local.
4. Other turns can send the two masked messages, phase, reason, language, IST date, request summary and missing field names. A name without an introduction, a phone written in words or an unfamiliar place without address cues can slip through. The NDR and transcript retain personal data. The standalone evaluation harness skips the worker's extra checks and local routing.

### Extraction

`src/lib/agent/llm.ts` tries configured models in order. `src/lib/env.ts` trims comma-separated lists and supplies these defaults.

| Order | Provider | Models in order |
| --- | --- | --- |
| 1 | Gemini (`GEMINI_MODEL`) | `gemini-3.5-flash-lite`, `gemini-3.1-flash-lite` |
| 2 | Groq (`GROQ_MODEL`) | `qwen/qwen3.8-27b`, `openai/gpt-oss-20b` |
| 3 | Nebius Token Factory (`NEBIUS_MODEL`) | `Qwen/Qwen3.8-27B` with reasoning off |
| 4 | Local | `extractKeywords` in `src/lib/agent/keywords.ts` |

- A missing key skips the provider. Each attempt gets at most 4 seconds and the chain gets 10 seconds total. With Nebius configured, earlier providers stop at 6.5 seconds, leaving 3.5 seconds for Nebius. `takeDailyCall` in `src/lib/db/daily-limit.ts` reserves each Nebius call in PostgreSQL first and refuses after `NEBIUS_DAILY_LIMIT` calls in a day. With all three keys, Gemini stops at 4 seconds so Groq also gets a turn.
- Each process remembers skips per provider and model across turns. HTTP 404 skips for 10 minutes. HTTP 429 uses `Retry-After` in seconds or HTTP-date form, then a provider `retryDelay`, then 20 seconds by default. The cap is 60 seconds. Overlapping failures cannot shorten a skip.
- Errors, timeouts, malformed JSON or a missing `intent` advance the chain. An object with an `intent` that fails schema validation yields `unclear`. With no usable model or time left, keyword rules extract language, intent, dates, slots and address details.
- The agent compares the extraction with local rules. `src/lib/agent/consent.ts` checks the customer's actual words against the pending proposal. `src/lib/agent/templates.ts` supplies replies, including refusals of discounts, refunds and free delivery.

### Decisions after extraction

- **Consent.** For a slot, address, prepaid switch or return, the agent reads back the proposal. It needs a clear yes or an instruction that repeats that action. A model's `confirm_yes` cannot supply consent. Questions, conditions and unknown replies do not approve a write. The agent asks again. Two consecutive unclear replies go to a person. Edits require another read-back. A confirmation queued before the read-back gets the question again.
- **Delivery.** `policy.ts` allows today through three days ahead in IST, excluding Sundays. The agent checks the date again at confirmation.
- **Address.** `address.ts` requires a house or unit number, a landmark and a serviceable six-digit PIN. A building name or a numbered road alone fails, and the agent asks for the number. A correction such as “14C not 14B” replaces the old flat number and preserves the rest of the address. The agent reads it back again. A doubtful choice such as “17 or 19?” leaves the proposal unchanged. See `tests/agent/city.test.ts`.
- **Return.** The agent clarifies a refusal once. In `confirm_rto`, “don't cancel” or a request to receive the parcel withdraws the pending return. The agent uses any supplied schedule or asks for a slot. A request to change a completed booking goes to an operator.
- **Contact.** A model-only `stop` can end contact after local checks rule out conflicting requests, including delivery, address changes, returns, waiting or switching channels. The worker propagates a confirmed opt-out to the other attempts. “Don't message, call me” goes to a person. Abuse alone clears the pending request and closes politely with directions to support. Its status is `closed`. Call-backs and repeated unclear replies use `handed_off`.

The agent alone hands a new delivery request after abuse to a person in `tests/agent/practice.test.ts`. The live worker skips ordinary messages on a `closed` chat. Its exception for booking changes applies to `resolved` and `rto`. Explicit opt-outs still go through.

## TMS writes and recovery

- `src/lib/tms/journal.ts` commits the key `${ndrId}:${actionType}` and payload to `tms_writes` before sending a shipment update. Retries reuse both. An identical successful write can be reused locally. The replay counter and timeline event commit together. Only `RTO_CONFIRMED` verifies a return, and only `REATTEMPT_SCHEDULED` with the same date and slot verifies a booking. A different payload for that key produces `PAYLOAD_CONFLICT` and requires an operator.
- `src/lib/tms/bucket.ts` shares a PostgreSQL request count per hashed key. It allows 28 requests in each clock minute of the database, then makes interactive requests wait for the next minute. Customer turns, demo creation, eval calls and operator actions may use all 28. Background work leaves 16 of them free and stops until the next tick instead of waiting. The console's shipment history counts as background work, but retries a quick failure up to twice. A 429 pauses that key across workers for the specified `Retry-After` delay. Database errors fall back to a process-local bucket.
- The client makes at most **6 attempts** per request, each limited to 10 seconds or the time left. It retries 429, 5xx, network errors, timeouts and invalid success responses. Other 4xx responses are final. Backoff starts at 500 ms, doubles to 8 seconds and adds 0–249 ms of jitter. A longer `Retry-After` takes precedence.
- After an uncertain write or mismatched AWB, the client tries `GET /v1/shipments/{awb}` once if time remains. It checks the AWB and the requested change. Without confirmation the write is `unknown`. A failed or unknown booking goes to the desk without a success reply. A TMS opt-out blocks further contact.
- A tick can reconcile `pending` and `unknown` writes last updated at least 120 seconds ago. It retries the journaled payload under a lease. If the customer has withdrawn an uncertain booking or return, recovery only looks the shipment up and never sends the write again. Except for opt-out, recovery requires the latest attempt, no takeover, no opt-out and the original takeover version.

## Polling and follow-up

`src/components/poll.ts` pauses polling in hidden tabs or after 10 minutes of inactivity. It catches up when the page becomes visible or the user returns. Chat, queue, detail and demo preview poll every 3 seconds. Metrics poll every 15 seconds. Chat continues polling during a ringing or active browser call to support call state and heartbeats.

Successful chat and ops conversation-list GETs schedule `tickIfDue` with `after`. A database claim allows one such tick every 20 seconds. Authenticated `GET /api/cron/tick` calls `runTick` directly. The schedule in `vercel.json` requests a tick every 15 minutes, day and night. From 21:00 to 09:00 IST the route calls `runMaintenanceTick`, which polls NDRs, resumes queued turns and reconciles writes but sends no reminders and places no calls. The route returns 401 if `CRON_SECRET` is unset or the bearer token does not match. From 09:00 to 21:00 IST, follow-up can wait up to 15 minutes for the next tick. Page-triggered ticks can still send follow-ups overnight.

A tick sends due reminders, checks calls, resumes queued turns, reconciles writes and polls open NDRs if a default TMS key is set. Polling requests at most 3 pages of 50 records and starts at most 10 new conversations per run. It reads page 1 for new events, then continues older pages from a cursor in `job_claims`.

For unanswered conversations outside eval, a tick can send one reminder after 2 minutes and ring the browser after 4 minutes by default. Both thresholds run from first contact. The automatic ring requires a reminder sent at least 2 minutes before and no earlier call. A chat that goes quiet after a reply can get its one reminder after 2 minutes, then enter `no_reply` after another 4 minutes without a call. A customer who replies after that reminder and goes quiet again enters `no_reply` 6 minutes after the last reply, without a second reminder. Takeover, opt-out or a finished status stops automatic follow-up.

`src/lib/voice/calls.ts` expires ringing calls after 45 seconds, active browser calls after 60 seconds without a heartbeat and active Twilio calls 10 minutes after starting. Ending an unanswered follow-up while still eligible records `no_reply` and a timeline event with that reason. Metrics counts these chats under **No reply**. **Handed off** counts only chats currently in `handed_off`.

The console combines the TMS shipment history with local events across attempts for the same AWB and key. The transcript and write warning belong to the selected attempt. A later successful write clears the warning. During takeover an operator can close the chat and release control without creating a rescue or changing the shipment.

## Speech and phone calls

`src/lib/voice/speech.ts` tries configured providers in order for speech to text (STT) and text to speech (TTS). `src/lib/voice/provider.ts` shares a 20-second deadline across admission, attempts and cost recording.

| Provider | STT / TTS | Failure handling |
| --- | --- | --- |
| Sarvam | `saaras:v4` / `bulbul:v4-flash` | Up to 8 seconds per attempt. Skip for 10 minutes on 401, 402 or 403, and 30 seconds on 429. Both directions share this process-local skip. Retry a 5xx once only if no Gnani key is set. |
| Gnani Vachana | `prisma-v3.0` / `timbre-v3.0` | Uses remaining time. Retries 429 once after 1.1 seconds if time permits. |

Sarvam unavailability can trigger Gnani. Input errors such as 400 and 422 stop the request. Server STT requests transliteration for Hinglish and rejects Indic-script output for that hint. Other languages use automatic detection. After a 503 or 429 with `fallback: "browser"`, supported browsers can use Web Speech. Switching to browser recognition requires the customer to repeat the message.

`src/lib/voice/budget.ts` reserves at most once per server request across retries and provider switches. Each conversation allows 180 STT seconds and up to 12 TTS requests totaling at most 2,000 characters. Only the provider returning nonempty output gets a cost entry.

For detected address, phone and email read-backs the browser receives a fallback response. Browser speech may use remote services. Twilio gets a short prompt to check chat. A spoken yes cannot save an address that Twilio did not read aloud. The worker keeps the proposal pending and asks for confirmation in chat. Browser calls display the address and can accept voice confirmation. See `tests/voice/twilio.test.ts` and `tests/orchestrator/follow-up.test.ts`. Greetings can still send a name and waybill to speech providers, and STT receives the recording.

Twilio dials only `DEMO_CALL_TO`. It plays TTS audio through an encrypted URL and uses its own `<Gather input="speech">` for up to six turns. `src/lib/voice/twilio-http.ts` validates callback signatures and targets a 2.9-second response for Gather and Wait. The call SID and turn number determine a stable `clientId`.

For a slow turn, Gather stops waiting for a direct reply 2.4 seconds after entry. The original work continues via `after`. If still pending, `src/lib/voice/twilio-flow.ts` asks Twilio to play a short prompt, pause up to 4 seconds and POST to `/api/voice/twilio/wait`. Later pauses last up to 14 seconds. `src/lib/voice/twilio-turn.ts` checks stored replies and call eligibility without resubmitting speech. If the turn is still pending at the 60-second cutoff, Twilio plays a follow-up notice and hangs up. The original work can still finish.

## Data model

`src/lib/db/schema.ts` defines eleven tables. The five migrations are in `drizzle/`, and each deployment applies them before the build.

| Table | Purpose | Columns |
| --- | --- | --- |
| `conversations` | One thread per delivery attempt and TMS key. `id` is the primary key and `token` is unique. | `id`, `token`, `awb`, `ndr_id`, `tms_key_enc`, `reason_code`, `brand`, `lang`, `status`, `outcome`, `opted_out`, `agent_state`, `human_takeover`, `takeover_version`, `channel`, `ndr`, `created_at`, `first_contact_at`, `last_customer_at`, `resolved_at`, `reminder_sent_at`, `voice_call_at`, `finished_at`, `lock_token`, `locked_until`, `tts_calls`, `tts_characters`, `stt_seconds` |
| `messages` | Transcript and pending work. Client UUIDs are unique per conversation. | `id`, `conversation_id`, `role`, `client_id`, `queued_turn`, `reply_to_id`, `text`, `channel`, `created_at` |
| `timeline_events` | Local history of messages, decisions, writes, calls and takeover | `id`, `awb`, `conversation_id`, `type`, `data`, `created_at` |
| `tms_writes` | Shipment journal keyed by `idempotency_key` | `idempotency_key`, `conversation_id`, `awb`, `action`, `takeover_version`, `payload`, `status`, `attempts`, `replays`, `last_error`, `created_at`, `updated_at` |
| `daily_calls` | Daily limit on Nebius calls | `name`, `day`, `calls` |
| `tms_buckets` | Shared rate limits | `key_hash`, `tokens`, `updated_at`, `paused_until` |
| `brand_configs` | Brand preferences and allowed changes | `brand`, `tone`, `allowed_actions`, `languages`, `updated_at` |
| `llm_usage` | Estimated extraction and speech costs | `id`, `conversation_id`, `provider`, `model`, `input_tokens`, `output_tokens`, `cost_inr`, `created_at` |
| `voice_calls` | Browser and Twilio calls | `id`, `conversation_id`, `kind`, `status`, `twilio_sid`, `follow_up`, `started_at`, `heartbeat_at`, `accepted_at`, `ended_at` |
| `login_failures` | Login throttling per normalized email hash | `email_hash`, `failures`, `window_start` |
| `job_claims` | Last claim for a poll-triggered tick and the polling cursor | `name`, `claimed_at`, `next_page` |

`src/lib/crypto.ts` encrypts the TMS key with AES-256-GCM using a key derived from `SESSION_SECRET`. Changing the secret affects both conversation lookup and decryption. `src/lib/db/lifecycle.ts` preserves a recorded booking outcome and resolution time across later status changes such as handoff or opt-out.

## Trade-offs

- **PostgreSQL for coordination.** Leases, queued messages and the journal survive a worker exit without a separate queue service. Recovery depends on later requests or ticks. Renewal and polling add database traffic.
- **Polling.** Short HTTP requests keep deployment simple. Updates can lag until the next poll. Without an open page, follow-up waits for the next authenticated scheduled request.
- **Templates and local consent checks.** The model extracts fields and the agent controls the reply and actions. Unusual phrasing can require another question or an operator.
- **One key per action type and NDR.** Retries can recover a lost response. A later change to a completed booking needs human review.
