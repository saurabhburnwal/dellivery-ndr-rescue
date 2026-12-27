# Dellivery NDR Rescue build contract

Update this contract before changing code that depends on it. Keep one owner per file. Keep API keys and customer phone numbers out of logs. Do not commit secrets or the raw pilot pack. Use the scrubbed fixtures under `tests/fixtures`.

## Stack and settings

The app uses Next.js 15 App Router, strict TypeScript, Tailwind CSS 4, Node.js API routes, Zod and Vitest. Drizzle uses the `postgres` driver with `prepare: false`. The [setup guide](../README.md#local-setup) covers [the example settings](../.env.example). `src/lib/env.ts` parses settings on demand. Drizzle migrations need `DATABASE_URL` before the app starts.

## TMS interface

`src/lib/tms/client.ts` appends `/v1` to `TMS_BASE_URL` and sends `Authorization: Bearer <key>`. The configured key serves demo creation, polling and webhooks. Eval supplies a key when starting the conversation. `src/lib/tms/types.ts` defines the response schemas. Scrubbed responses are under `tests/fixtures/tms`.

| Request | Input and response |
| --- | --- |
| `GET /v1/ndr` | Query by `awb` or use `status`, `page` and `per_page`. The client maps `data` and `next_page` to `items` and `nextPage`. A null next page ends the list. |
| `GET /v1/shipments/{awb}` | Shipment state and `timeline`. |
| `GET /v1/pincodes/{pincode}` | The client reads `serviceable` and keeps the raw response. |
| `POST /v1/webhooks` | Send `{url}`. `scripts/register-webhook.ts` includes the TMS webhook signature in the URL. |
| `POST /v1/sandbox/ndr` | Send `{reason_code, language, customer_name}` and receive an NDR snapshot. |

Shipment writes use `POST /v1/shipments/{awb}/{operation}`. The action type selects the operation and stays out of the JSON body.

| `TmsAction.type` | Operation | Body fields |
| --- | --- | --- |
| `reattempt` | `reattempt` | `date` in `YYYY-MM-DD`, `slot`, optional `note` |
| `address` | `address` | `line1`, `landmark`, `city`, `pincode` |
| `payment_mode` | `payment-mode` | `{"mode":"prepaid"}` |
| `rto` | `rto` | `reason` |
| `opt_out` | `opt-out` | `{}` |

A successful shipment write returns `awb`, `status`, `next_attempt`, `address`, `payment_mode`, `opted_out` and optionally `payment_link`. Only `RTO_CONFIRMED` verifies a return. A replay can carry `idempotent-replay: true`. Registration and sandbox creation use fresh UUIDs for `Idempotency-Key`. Shipment updates use the journal key `${ndrId}:${actionType}`, including the underscore in `payment_mode` and `opt_out`. Reusing an identical confirmed write locally increments the replay count and records `tms_write_ok` with `replayed: true` without another POST.

The PostgreSQL bucket allows 28 requests per hashed key in each clock minute of the database. Customer turns, demo creation, eval calls and operator actions may use all 28. Background work leaves 16 of them free and stops until the next tick instead of waiting. A local bucket covers database errors. The client retries 429, 5xx, network failures, timeouts and invalid success responses within a shared deadline. It honors `Retry-After` and allows up to six attempts of at most 10 seconds each. Other 4xx errors are final. An uncertain write gets one shipment lookup if time remains. An unconfirmed result is `unknown`.

## Storage and orchestration

The [data model](../ARCHITECTURE.md#data-model) lists the tables and columns in `src/lib/db/schema.ts`. The agent types live in `src/lib/agent/types.ts`. Database channels are `web`, `eval`, `voice` and `twilio`.

`src/lib/db/lifecycle.ts` treats `active` and `awaiting_confirmation` as open. The other statuses are `resolved`, `rto`, `opted_out`, `handed_off`, `closed` and `no_reply`. A late reply on the latest `no_reply` attempt reopens the chat and can resume a pending proposal. A handoff marks a conversation for attention. The operator must still enable takeover to reply.

- `startConversation({awb, tmsApiKey, channel}, deadline?)` returns `{conversationId, token, messages}`. A repeat start reuses the stored opening. A new open NDR for the same AWB and key can start another chat after the previous attempt finishes unless the customer opted out. A first lookup by AWB rejects missing or closed NDRs. Demo creation and open NDR polling already have snapshots.
- `handleCustomerMessage({conversationId, text, channel, clientId?, pendingId?}, deadline?)` returns `{messages, status, finished}`. The inbox commits each message before waiting for a **30-second conversation lease**, renewed every **10 seconds** while owned and unexpired. The worker handles queued turns in message ID order.
- `src/lib/orchestrator/turn.ts` checks the takeover version and opt-out flag around automated work. `src/lib/tms/journal.ts` commits each write before sending it and rechecks eligibility on every attempt. A failed or unknown booking goes to `handed_off` without a success reply. An opt-out remains effective locally even on write failure.
- `sendReminderIfDue(conversationId, now, manual?)` returns a boolean. Automatic reminders and follow-up browser calls exclude eval conversations. By default they become eligible 2 and 4 minutes after first contact respectively. A reply stops the automatic call. If the chat then goes quiet, the single reminder can follow the last customer message by 2 minutes. Another 4 minutes of silence after that reminder sets `no_reply`.
- `runTick` handles reminders and calls, resumes queued turns, checks eligible `pending` or `unknown` writes last updated at least 120 seconds ago and polls open NDRs when configured. Successful chat and ops conversation-list GETs schedule `tickIfDue`, which uses `job_claims` to space those ticks at least 20 seconds apart. The cron endpoint runs a tick directly. The schedule in `vercel.json` requests a tick every 15 minutes from 09:00 through 20:45 IST. Page-triggered ticks have no time-of-day restriction.

## HTTP routes

Bodies are JSON unless indicated. Shapes below list field names. Message POSTs require nonblank `text`. Text replies use `{text}` entries.

### Evaluation and customer chat

Both eval routes return 404 unless `EVAL_HOOKS_ENABLED=true`. Customer chat uses the secret link token. The eval conversation ID and the chat token are different values.

| Route | Request | Response |
| --- | --- | --- |
| `POST /api/eval/conversations` | `{awb, tms_api_key}` | `{conversation_id, messages}` |
| `POST /api/eval/conversations/{id}/messages` | `{text}` | `{messages}` after turn processing. A busy turn returns 503. |
| `GET /api/chat/{token}` | No body | `{conversation, messages, incomingCall}` with message history, including `clientId`. |
| `POST /api/chat/{token}` | `{text, channel?, clientId?, pendingId?}`. Channel defaults to `web` and also accepts `voice`. | `{messages}`. A busy turn returns 409 with `retryable: true`. |
| `POST /api/chat/{token}/call` | `{action}` with `start`, `accept`, `decline` or `end` | `{incomingCall}`. The first successful acceptance also returns `greeting` and `lang`. |

`incomingCall` is null or a browser call with a string `id` and `status` of `ringing` or `active`. The chat GET also maintains active browser call heartbeats.

`conversation.slotDraft` holds partial choices. `conversation.pending.id`, when present, identifies the proposed action and its slot or address fields. The Confirm button sends that value as `pendingId`. If it is stale, the server reads back the current proposal or repeats the latest agent message in an open automated chat.

The browser reuses the same `clientId` UUID on retries. The server returns linked replies for a completed turn and can resume a queued turn.

### Operators, webhooks and cron

`POST /api/auth/login` takes `{email, password}` and checks `OPS_USERS`. Five failures for the same normalized email block login until the 10-minute window expires. Success sets the signed `ndr_ops` cookie for 12 hours. `POST /api/auth/logout` clears it. Without a valid session `/console` redirects to `/login` and the ops API returns 401.

| Operator route | Behavior |
| --- | --- |
| `GET /api/ops/conversations` | Returns `{conversations, total, page, pageSize}`: 100 rows a page, with handed-off chats and takeovers first, then the newest. `total` counts all matches. Optional filters are `status`, `reason`, `brand`, `lang`, `q` and `page` (from 1). |
| `GET /api/ops/conversations/{id}` | Returns `{conversation, messages, timeline}`. The conversation omits the encrypted key and lease fields. Messages belong to this chat. The timeline covers all attempts for the same AWB and TMS key. Only the current chat's latest write result controls its warning. |
| `GET /api/ops/conversations/{id}/shipment` | Reads the shipment from the TMS and returns `{shipment, timeline, attemptNo, courierRemark}`. `shipment` is `{status, nextAttempt, paymentMode, optedOut}`, where `nextAttempt` is `{date, slot}` or null. `timeline` is a list of `{event, at, detail}` with `detail` as text. Returns 502 with `{error}` when the TMS does not answer in time. |
| `POST /api/ops/conversations/{id}/takeover` | Takes `{on}` and returns `{humanTakeover}`. Enabling takeover closes open calls. |
| `POST /api/ops/conversations/{id}/close` | During takeover, close an active, awaiting confirmation, handed-off or no-reply chat and release control. Returns `{status: "closed", humanTakeover: false}` or 409 if ineligible or a turn still holds the lease. This leaves the shipment and any recorded rescue unchanged. |
| `POST /api/ops/conversations/{id}/messages` | Takes `{text}` and returns `{messages}`. Requires takeover or returns 409. Opted-out chats get no reply. |
| `POST /api/ops/conversations/{id}/call` | `{"kind":"browser"}` returns `{incomingCall}`. `{"kind":"twilio"}` calls the demo phone and returns `{sid}`. |
| `POST /api/ops/conversations/{id}/remind` | Requests the single reminder without waiting for the timer. Returns `{sent}`. |
| `POST /api/ops/demo-ndr` | Takes `{reason_code, language}` and returns `{conversationId, chatUrl}`. |
| `POST /api/ops/ingest` | Requests at most 3 pages of 50 open NDRs and starts at most 10 new chats. It reads page 1, then continues older pages from a saved cursor. Returns `{started}`. |
| `GET /api/ops/brands` | Returns saved settings in `brands` and distinct brand names from conversations in `shipmentBrands`. |
| `PUT /api/ops/brands` | Takes `{brand, tone, allowedActions, languages}` and returns `{brand}` containing the saved configuration. |
| `GET /api/ops/metrics` | Returns `contacted`, `replied`, `resolved`, `rescuedReplies`, `rescuedPct` (of contacted), `rescuedOfRepliedPct`, `bySource`, `medianMinutesToResolve`, `costPerRescueInr`, `byStatus`, `byReason`, `byLanguage`, `reasonsByLanguage`, `optedOut`, `handedOff`, `noReply`, `awaitingReply` and `repeatedWritesPrevented`. |

`handedOff` counts only the current status `handed_off`. `noReply` counts only `no_reply`, including chats that went quiet mid-conversation. Neither figure counts takeover events. `awaitingReply` counts active chats and those awaiting confirmation.

`replied` counts conversations with at least one customer message. `rescuedReplies` counts rescues in those conversations. The headline shows this count over `replied` and the corresponding `rescuedOfRepliedPct`. With zero replies the API returns 0 for the percentage and the console shows a dash. The smaller figures use `contacted - replied` for unanswered chats and all rescues (`resolved`) for `rescuedPct`.

`bySource` holds `feed` (live feed), `demo` and `eval` (judge API), each with `{contacted, replied, resolved, rescuedReplies}`. The eval channel takes precedence over the demo customer name. `reasonsByLanguage` groups delivery issue counts by current conversation language and reason code. Selecting a language changes only the delivery issue chart and its queue links.

`POST /api/webhooks/tms?sig={signature}` checks a shared signature derived from `SESSION_SECRET`. It accepts `ndr.created` in `event` or `type` and looks for the AWB in `data.awb`, `data.ndr.awb`, `ndr.awb` or `awb`. Other event names return `{ignored:true}`.

`GET /api/cron/tick` requires `Authorization: Bearer <CRON_SECRET>` and returns `{reminders, voiceDue, ingested}`. `voiceDue` lists conversation IDs for browser calls started by that tick.

## Agent rules

`src/lib/agent/index.ts` exports `openingMessage`, `agentStep`, `reminderMessage`, `writeFailedMessage`, `maskPII` and `createLlmExtractor`. `agentStep(state, ndr, customerText, deps)` returns the next state, replies, actions and optional usage. The dependencies supply extraction, pincode checks, time and optional brand configuration.

| Starting reason | Initial phase and next step |
| --- | --- |
| `CUSTOMER_NOT_REACHABLE`, `FUTURE_DELIVERY_REQUESTED` | `collect_slot` asks for a day and time. |
| `ADDRESS_ISSUE` | `collect_address` requires a street line, landmark and serviceable six-digit pincode. The agent uses a supplied city or a pilot pincode prefix, then falls back to the collected or original city. |
| `COD_NOT_READY` | `offer_prepaid` offers an online payment link. Accepting the offer leads to a separate read-back. |
| `CUSTOMER_REFUSED` | `clarify_refusal` checks whether the customer still wants delivery. The opening counts as the clarification. |

- A slot must be today through today plus three days in IST, excluding Sundays. Before noon is `morning`, noon through 16:00 inclusive is `afternoon`, and later is `evening`. `checkPincode` is a read. Only a serviceable pincode can reach address read-back.
- Read back a proposed delivery, address or prepaid change. Accept explicit agreement to that proposal, including agreement that repeats matching details. Read back edits again before committing. A model's `confirm_yes` label alone is insufficient.
- Clarify a refusal once before proposing a return. In `confirm_rto` accept only a plain yes, an explicit return or cancellation request, an explicit refusal of the parcel or a statement that the customer did not order it. Otherwise repeat the read-back once, then hand off to a person if still unconfirmed.
- An explicit `STOP` or another locally recognised opt-out bypasses extraction, takeover and finished states. A model-only `stop` label falls back to keyword checks. The first opt-out requests `opt_out` and one acknowledgement. Further outreach is blocked. Abuse closes politely. Refund and discount requests get a refusal. Off-topic turns are redirected. Two consecutive unclear turns lead to handoff.
- Use `en`, `hinglish` (Latin), `hi` (Devanagari), `ta` (Tamil) or `kn` (Kannada). The opening uses the customer preference, then the first brand language, then English. Replies can switch languages. `allowedActions` restricts writes except opt-out. Tone is `friendly` or `formal`.
- The agent asks for a house number but can accept a street alone as the first line. Outside the ten pilot prefixes the original city may be stale. Keeping the original address can require repeating a slot. A two-digit clock with minutes such as `02:30` uses 24-hour time unless am or pm is explicit.
- The live orchestrator uses local keywords for address collection, confirmation and recognised address details. It normalises Devanagari, Tamil and Kannada digits for phone masking and checks the full NDR name in the current and previous message before remote extraction. The agent restores recognised house numbers locally. Free text can still contain unrecognised personal data. The offline evaluation harness does not run the orchestrator's extra checks. The [model chain](../ARCHITECTURE.md#interpretation-and-consent) tries Gemini, Groq, Nebius Token Factory, then local keywords. Only the agent can propose actions. The orchestrator sends them.

The remaining pilot requirements are to require a unit number or named building, protect every part of an address and phone number in any script, and recognise model opt-outs when no delivery, address, return, wait or channel change conflicts. These are open gaps.

## UI and voice

`/c/{token}` opens chat and `/c/{token}/call` opens the call flow. `/console` shows the paged queue, thread and shipment timeline. Each chat has a separate draft in the workspace. Only the open chat fetches TMS history, on open, on retry and when its status, outcome or latest write result changes. The timeline merges local and TMS events by time and labels remote entries **TMS**. A failed read leaves the chat and local events available. A later successful write clears the current chat’s warning. `/console/demo`, `/console/metrics` and `/console/brands` provide the demo, reports and configuration. The web app has a manifest in `src/app/manifest.ts` and icons under `public/icons`. It has no service worker.

Chat, queue, thread and demo preview poll every 3 seconds. Metrics poll every 15 seconds. Hidden tabs and tabs idle for 10 minutes pause until the user returns, except chat with a ringing or active browser call.

| Route | Contract |
| --- | --- |
| `POST /api/voice/stt` | Multipart `audio` and `conversationId`. Returns `{text, lang}`. Maximum 1,500,000 bytes. Validated PCM WAV clips can run up to 30 seconds. Other accepted formats reserve 30 seconds. |
| `POST /api/voice/tts` | `{text, lang, conversationId}` returns WAV audio. Detected address read-backs and contact details return 503 with browser fallback before server synthesis. |
| `GET /api/voice/tts` | Twilio playback uses one encrypted, authenticated query field `t` containing the text, language and conversation ID. Detected private read-backs play a prompt to check chat instead. |
| `POST /api/voice/twilio/start` | Requires an ops session and `{conversationId}`. Returns `{sid}` on success, 409 for missing configuration or a blocked call, and 502 if dialing fails. |
| `POST /api/voice/twilio/twiml` | Plays the greeting and gathers speech. |
| `POST /api/voice/twilio/gather` | Receives `SpeechResult` and returns a reply or redirects to Wait for a pending turn. |
| `POST /api/voice/twilio/wait` | Reads stored results for the call and turn. Can play the reply, pause and redirect again, or hang up. |
| `POST /api/voice/twilio/status` | Uses `CallStatus` to update call state and returns 204. |

The browser sends transcripts through chat with channel `voice`. Server speech tries Sarvam, then Gnani Vachana. Both request Latin transliteration for Hinglish and otherwise use language detection for STT. Gnani supports WAV, MP3, OGG, FLAC, AAC and M4A. It rejects WebM. HTTP 503 for unavailable speech and 429 for exhausted budget include `fallback: "browser"` for Web Speech where supported.

Twilio dials only `DEMO_CALL_TO`. Its four callbacks validate `X-Twilio-Signature` against the public URL and form fields. Only Gather submits new speech with channel `twilio`. See [speech and phone calls](../ARCHITECTURE.md#speech-and-phone-calls) for budgets, retries and wait timing.

## Evaluation

`npm run eval` passes `tests/fixtures/samples/sample_conversations.scrubbed.jsonl` to `scripts/eval-harness.ts`. `--llm` enables configured models and `--limit N` selects the first N samples. The harness simulates serviceability and records actions locally. See [evaluation](../README.md#evaluation) for scoring and report paths.
