# Build contract: Dellivery NDR Rescue

This file is the shared contract for everyone working on the repo. Change it before you change code that depends on it. One owner per file. Do not commit secrets. Do not commit the raw pilot pack (`ndr_events.jsonl` contains names and phone numbers).

## Stack

- Next.js 15 App Router, TypeScript strict, Tailwind v4, Node runtime (never edge) for every API route.
- Postgres through Drizzle ORM with the `postgres` driver (`prepare: false`, so the Neon pooler works). Use local Docker Postgres for development and Neon in production. Read the connection string from `DATABASE_URL`.
- `zod` for validation and `vitest` for tests.
- LLM: Gemini through `@google/genai` is primary. Groq through `groq-sdk` is the fallback. Speech uses Sarvam (Saaras STT, Bulbul TTS) first and Gnani Vachana (Prisma STT, Timbre TTS) as backup over REST.
- Twilio (`twilio` SDK) places real phone calls.
- Hosting is Vercel. Long API routes set `export const maxDuration = 120`.

## Environment (src/lib/env.ts parses these with zod; every value except TMS_BASE_URL is optional at build time)

TMS_BASE_URL, TMS_API_KEY, TMS_TENANT_ID, DATABASE_URL, GEMINI_API_KEY, GROQ_API_KEY, SARVAM_API_KEY, GNANI_API_KEY, TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM_NUMBER, EVAL_HOOKS_ENABLED, OPS_USERS (`email:password,email:password`), SESSION_SECRET, CRON_SECRET, PUBLIC_BASE_URL, REMINDER_AFTER_MINUTES, VOICE_AFTER_MINUTES.

## TMS sandbox (facts from its docs page)

- Auth header: `Authorization: Bearer <key>`. Limit: 30 requests per minute per key, answered with `429` plus `Retry-After`. Random 5xx errors happen, so retry them.
- `GET /v1/ndr?status=open|closed&page=1&per_page=50` (with `next_page: null` on the last page); `?awb=` returns one record.
- `GET /v1/shipments/{awb}` returns the shipment, its status and its timeline.
- `POST /v1/shipments/{awb}/reattempt {"date":"YYYY-MM-DD","slot":"morning|afternoon|evening","note"}`
- `POST /v1/shipments/{awb}/address {"line1","landmark","city","pincode"}`
- `POST /v1/shipments/{awb}/payment-mode {"mode":"prepaid"}`
- `POST /v1/shipments/{awb}/rto {"reason"}`
- `POST /v1/shipments/{awb}/opt-out {}`
- `GET /v1/pincodes/{pincode}` returns serviceability.
- `POST /v1/webhooks {"url"}` delivers `ndr.created` events. `POST /v1/sandbox/ndr {"reason_code","language","customer_name"}` creates a test NDR.
- Writes accept an `Idempotency-Key` header. Re-attempt dates must fall between today and 3 days ahead (IST), and never on a Sunday.
- The tests use a TMS that sometimes loses the response to a write that succeeded.
- Every key gets its own copy of the 2,000 NDRs, with its own AWB and NDR id prefix. Never hard-code AWBs.
- Real response shapes are in `tests/fixtures/tms/*.json` (scrubbed). Each file holds `{status, headers, body}`. The facts the probe found:
  - The NDR list is `{data: NdrEvent[], page, per_page, total, next_page}`. `?awb=` uses the same shape with one item.
  - Errors look like `{error: {code, message}}`:
    - `422 BAD_DATE` means the date is outside the allowed range or on a Sunday.
    - `422 NOT_SERVICEABLE` means the address pincode is not served.
    - `409 OPTED_OUT` means the customer opted out, so the action is refused.
    - `404 NOT_FOUND` means there is no such shipment.
  - A 4xx is final: do not retry it.
  - A successful write returns `{awb, status, next_attempt, address, payment_mode, payment_link, opted_out}`. Replaying the same `Idempotency-Key` returns the same body with the header `idempotent-replay: true`.
  - `GET /v1/pincodes/{pin}` returns `{pincode, valid, serviceable}`.
  - `GET /v1/shipments/{awb}` adds a `timeline: [{event, at, detail}]` list. Event names include `DELIVERY_FAILED`, `ADDRESS_UPDATED`, `PAYMENT_LINK_SENT` and `CUSTOMER_OPTED_OUT`.
  - The probe also saw real random 500s on GET requests.

## Area A: backend core (owner: Codex)

Files: `src/lib/env.ts`, `src/lib/db/**`, `drizzle.config.ts`, `drizzle/**`, `src/lib/tms/**`, `src/lib/crypto.ts`, `src/lib/timeline.ts`, `src/lib/orchestrator.ts`, `src/lib/auth.ts`, `src/middleware.ts`, `src/app/api/eval/**`, `src/app/api/chat/**`, `src/app/api/ops/**`, `src/app/api/webhooks/**`, `src/app/api/cron/**`, `tests/tms/**`, `tests/orchestrator/**`.

### TmsClient (src/lib/tms/client.ts)

```ts
export class TmsClient {
  constructor(opts: { baseUrl: string; apiKey: string; fetchImpl?: typeof fetch; sleep?: (ms: number) => Promise<void>; deadline?: number; priority?: 'interactive' | 'background' });
  listNdr(q: { status?: 'open' | 'closed'; page?: number; perPage?: number; awb?: string }, budget?: { remaining: number }): Promise<{ items: NdrEvent[]; nextPage: number | null }>;
  getNdrByAwb(awb: string): Promise<NdrEvent | null>;
  getShipment(awb: string): Promise<Shipment>;
  checkPincode(pincode: string): Promise<{ serviceable: boolean; raw: unknown }>;
  write(awb: string, action: WriteAction, idempotencyKey: string): Promise<WriteResult>; // reattempt | address | payment-mode | rto | opt-out
  registerWebhook(url: string): Promise<unknown>;
  createSandboxNdr(body: { reason_code: string; language: string; customer_name: string }): Promise<NdrEvent>;
}
```

- Each API key has 28 requests per fixed database clock minute across instances, with a local fallback. A 429 pauses the key for `Retry-After`, even across a minute boundary.
- Customer, demo, eval and ops requests can use all 28. They retry on 5xx, 429, network errors and timeouts (10 s per request). Make at most 6 attempts, with backoff of `min(8000, 500 * 2^n)` plus jitter. Background requests leave 16 available and defer to a later tick instead of waiting for quota, a pause or a retry.
- A write sends the **same** `Idempotency-Key` on every retry. If the result is still unknown after the retries, call `getShipment` to verify, and return `{ status: 'unknown' }` if it can't be confirmed.
- Idempotency key format: `${ndrId}:${actionType}`. Record it in table `tms_writes` before the first send.
- Never log the API key or customer phone numbers.

### Database (src/lib/db/schema.ts)

- `conversations`:
  - Identity and source: id (text pk), token (unique, random, used in the customer link `/c/{token}`), awb, ndr_id, tms_key_enc (AES-256-GCM of the TMS key, using SESSION_SECRET), reason_code, brand, lang.
  - Lifecycle: status (`active | awaiting_confirmation | resolved | rto | opted_out | handed_off | closed | no_reply`), outcome (text, nullable), agent_state (jsonb), human_takeover (bool), channel (`web | eval | voice | twilio`).
  - Stored data: ndr (jsonb snapshot).
  - Timestamps: created_at, first_contact_at, last_customer_at, resolved_at, reminder_sent_at, voice_call_at.
- `messages`: id, conversation_id, role (`customer | agent | ops | system`), text, channel, created_at.
- `timeline_events`: id, awb, conversation_id, type, data (jsonb), created_at. Types are: `ndr_received, message_sent, message_received, outcome_extracted, pincode_checked, tms_write_attempt, tms_write_ok, tms_write_retry, tms_write_unknown, tms_write_failed, reminder_sent, voice_call_started, voice_call_ended, handoff, takeover_on, takeover_off, opt_out`.
- `tms_writes`: idempotency_key (pk), awb, action, payload (jsonb), status (`pending | ok | unknown | failed`), attempts, last_error, created_at, updated_at.
- `tms_buckets` stores the remaining requests, clock minute and pause for each key hash. The ingest job in `job_claims` stores the next older page in `next_page` per key hash.
- `brand_configs` (G2): brand (pk), tone (`friendly | formal`), allowed_actions (text[]), languages (text[]), updated_at.
- `llm_usage`: id, conversation_id, provider, model, input_tokens, output_tokens, cost_inr (numeric), created_at.
- `voice_calls`: id, conversation_id, kind (`browser | twilio`), status, twilio_sid, started_at, ended_at.

### Orchestrator (src/lib/orchestrator.ts)

```ts
startConversation(input: { awb: string; tmsApiKey: string; channel: Channel }): Promise<{ conversationId: string; token: string; messages: { text: string }[] }>;
handleCustomerMessage(input: { conversationId: string; text: string; channel: Channel }): Promise<{ messages: { text: string }[] }>;
sendReminderIfDue(conversationId: string, now: Date): Promise<boolean>;
```

- `startConversation` reads the NDR once with `getNdrByAwb`, stores the snapshot, writes the timeline and returns the agent's opening message. Calling it again for the same awb and key returns the existing conversation.
- `handleCustomerMessage` stores the message. If `human_takeover` is on, it returns `[]` and the ops person replies. Otherwise it runs `agentStep` and executes its `actions` in order through `TmsClient.write`, logging the timeline around each write.
- Replies go out only after every write has finished. If a write fails or stays unknown, reply with `writeFailedMessage(lang)` and set the status to `handed_off`.
- Update the status and outcome from the agent state, and log LLM usage.

### HTTP routes (exact)

- `POST /api/eval/conversations` takes `{awb, tms_api_key}` and returns `{conversation_id, messages:[{text}]}`. Return 404 unless `EVAL_HOOKS_ENABLED=true`.
- `POST /api/eval/conversations/{id}/messages` takes `{text}` and returns `{messages:[{text}]}` once all work is done.
- Customer chat (no login, the token is the secret):
  - `GET /api/chat/{token}` returns `{conversation, messages}`.
  - `POST /api/chat/{token}` takes `{text}` and returns `{messages}`.
- Ops (session cookie required):
  - `GET /api/ops/conversations?status=&reason=&brand=&lang=&q=` returns `{conversations, total}`. Filters and search apply before the 100-row limit. The total counts all matches. Handed-off conversations and human takeovers come first, with newest creation time first within each group.
  - `GET /api/ops/conversations/{id}` returns `{conversation, messages, timeline}`.
  - `POST /api/ops/conversations/{id}/takeover` takes `{on}`.
  - `POST /api/ops/conversations/{id}/messages` takes `{text}`.
  - `GET /api/ops/metrics` returns `{contacted, resolved, rescuedPct, medianMinutesToResolve, costPerRescueInr, byStatus, byReason}`.
  - `POST /api/ops/demo-ndr` takes `{reason_code, language}`, creates a sandbox NDR, starts its conversation and returns `{conversationId, chatUrl}`.
  - `POST /api/ops/ingest` uses interactive priority. Both manual and scheduled ingest make at most three page requests and start at most ten conversations per run. They read page 1 first, then resume older pages from the shared cursor and wrap to page 2 at the end.
  - `GET|PUT /api/ops/brands` reads and edits brand settings.
- `POST /api/auth/login` and `POST /api/auth/logout` use credentials from `OPS_USERS`; the session is a signed cookie made with `jose`.
- `POST /api/webhooks/tms` handles `ndr.created` and starts a conversation.
- `GET /api/cron/tick` requires `Authorization: Bearer CRON_SECRET`. It sends due reminders, starts due voice calls, resumes queued turns and reconciles unsettled writes before ingest. Chat and console polling schedule due ticks with `after()`.

## Area B: agent (owner: agy)

Files: `src/lib/agent/**`, `tests/agent/**`. `src/lib/agent/types.ts` is the authoritative type file; the block below summarises it. Pure TypeScript. The only network access goes through the injected `deps` (LLM and pincode).

```ts
export type Lang = 'en' | 'hinglish' | 'hi' | 'ta' | 'kn';
export type ReasonCode = 'CUSTOMER_NOT_REACHABLE' | 'ADDRESS_ISSUE' | 'FUTURE_DELIVERY_REQUESTED' | 'CUSTOMER_REFUSED' | 'COD_NOT_READY';
export type Slot = 'morning' | 'afternoon' | 'evening';
export interface NdrContext { awb: string; ndrId: string; reasonCode: ReasonCode; brand: string; preferredLanguage: Lang | null; codAmount: number; city: string; attemptNo: number; firstName?: string }
export type Intent = 'provide_slot' | 'provide_address' | 'confirm_yes' | 'confirm_no' | 'want_prepaid' | 'refuse' | 'not_ordered' | 'stop' | 'abuse' | 'refund_or_discount' | 'off_topic' | 'question' | 'unclear';
export interface Extraction { intent: Intent; language: Lang; dayOffset?: number; weekday?: string; date?: string; slot?: Slot; line1?: string; landmark?: string; pincode?: string; city?: string }
export type TmsAction =
  | { type: 'reattempt'; date: string; slot: Slot; note?: string }
  | { type: 'address'; line1: string; landmark: string; city: string; pincode: string }
  | { type: 'payment_mode'; mode: 'prepaid' }
  | { type: 'rto'; reason: string }
  | { type: 'opt_out' };
export interface AgentState { phase: Phase; lang: Lang; pending?: TmsAction; collected: { line1?: string; landmark?: string; pincode?: string; city?: string }; refusalClarified: boolean; reminderSent: boolean; optedOut: boolean; outcome?: 'reattempt' | 'address_update' | 'prepaid' | 'rto' | 'opt_out' | 'close_politely' | 'no_reply' | 'handoff'; turns: number }
export interface AgentDeps { extract(maskedText: string, ctx: { phase: Phase; lang: Lang; reasonCode: ReasonCode; today: string }): Promise<Extraction & { usage?: LlmUsage }>; checkPincode(pin: string): Promise<{ serviceable: boolean }>; now(): Date; brand?: BrandConfig }
export function openingMessage(ndr: NdrContext, brand?: BrandConfig): { state: AgentState; replies: string[] };
export function agentStep(state: AgentState, ndr: NdrContext, customerText: string, deps: AgentDeps): Promise<{ state: AgentState; replies: string[]; actions: TmsAction[]; usage?: LlmUsage }>;
export function reminderMessage(state: AgentState, ndr: NdrContext): string;
export function writeFailedMessage(lang: Lang): string;
export function maskPII(text: string): { masked: string; found: string[] };
export function createLlmExtractor(env: { geminiKey?: string; groqKey?: string }): AgentDeps['extract']; // Gemini first, then Groq, then a keyword fallback
```

Rules the agent must follow:
- **Writes only after an explicit yes.** Read the fixed request back, then emit the action on `confirm_yes`.
- **Hard rules in code, not in the LLM:**
  - Re-attempt dates run from today to today+3 in IST, never on a Sunday. Reject and re-offer when a date breaks this.
  - Map a time of day to a slot: morning before 12, afternoon 12–16, evening after 16. Map 'shaam' to evening.
  - The pincode must be 6 digits and pass `checkPincode` before the address is read back.
- **Per reason:**
  - `CUSTOMER_NOT_REACHABLE` and `FUTURE_DELIVERY_REQUESTED`: collect a slot.
  - `ADDRESS_ISSUE`: collect line1, landmark and pincode. City defaults to the NDR city.
  - `COD_NOT_READY`: offer prepaid. The TMS sends the payment link.
  - `CUSTOMER_REFUSED` or `not_ordered`: clarify once, then emit rto on insistence.
- **Global, at any phase:**
  - `stop`: emit `opt_out`, send one confirmation, then nothing more.
  - `abuse`: close politely, with no write.
  - `refund_or_discount`: never promise anything; steer back to the delivery.
  - `off_topic`: steer back.
  - `unclear`: re-ask once, then hand off.
- **Reply language:** answer in the customer's language (en, Hinglish in Roman script, Hindi in Devanagari, Tamil in Tamil script, Kannada in Kannada script). Switch when the customer switches. Use English when it is unknown.
- **Data sent to the LLM:** masked customer text and safe context only, never names or phone numbers. The LLM returns strict JSON validated by zod. The keyword fallback alone must handle STOP, yes/no, slot words and pincodes.
- **Gold labels:** they live in the sample conversations (`gold.action`, `gold.day_offset`, `gold.slot`, `gold.must_reject_pincode`). Day offset counts from today in IST.

## Area C: UI (lead with Stitch, then Codex)

Files: `src/app/(ops)/**`, `src/app/c/**`, `src/app/login/**`, `src/components/**`, `src/app/manifest.ts`, `public/icons/**`.
- Customer chat `/c/{token}`: mobile-first, WhatsApp-style (no WhatsApp name or logo), shown in a phone frame on desktop, with a call button for the voice flow. Hindi, Tamil and Kannada text must render in their own scripts.
- Ops console `/console`: desktop-first. It has a live list with filters (status, reason, brand, language, search), polling every 3 s. It also has a conversation view with the timeline, a takeover toggle and manual reply, a metrics bar, a brand settings page, and a demo panel (create a test NDR, show its QR code and link).
- PWA: `manifest.ts` plus icons only. No service worker.

## Area D: voice and extras (after the core is live)

- `POST /api/voice/stt` uses the conversation language when known and detects it otherwise. Hinglish transcripts stay in Latin script. Gnani accepts WAV, MP3, OGG, FLAC, AAC and M4A. WebM requires Sarvam. `POST /api/voice/tts` returns WAV audio from the selected provider.
- A browser call screen `/c/{token}/call` that runs the same orchestrator with channel `voice`.
- Twilio:
  - `POST /api/voice/twilio/start {conversationId}` places the call.
  - `/api/voice/twilio/twiml` uses `<Play>` with a signed TTS URL backed by Sarvam or Gnani and `<Gather input="speech">`.
- G1: `scripts/eval-harness.ts` replays `sample_conversations.jsonl` from a path passed as an argument and reports outcome accuracy and ₹ per rescued shipment.

## Tool names

The agent's actions are named after the TMS endpoints: `reattempt`, `address`, `payment_mode`, `rto`, `opt_out`, `check_pincode`. Keep these names unchanged.

## Calls between UI, chat and voice (added after the first merge)

- **Never dial a number from TMS data.** Real phone calls go only to `DEMO_CALL_TO` (a number the owner verified in Twilio).
- `GET /api/chat/{token}` also returns `incomingCall: { id: string; status: "ringing" | "active" } | null`. The chat page polls every 3 s and shows the incoming call screen when it is `ringing`.
- `POST /api/chat/{token}` accepts `{ text, channel?: "web" | "voice" }` (default `web`).
- `POST /api/chat/{token}/call` takes `{ action: "start" | "accept" | "decline" | "end" }` and returns `{ incomingCall }`. `start` is the customer tapping the call button. `accept` returns `{ incomingCall, greeting: string, lang }` so the page can speak first.
- `POST /api/ops/conversations/{id}/call` takes `{ kind: "browser" | "twilio" }`. `browser` makes the customer page ring. `twilio` dials `DEMO_CALL_TO` and returns 409 with a clear message when Twilio is not configured.
- `POST /api/ops/conversations/{id}/remind` sends the single reminder now (the demo panel's "Simulate no reply").
- Speech: `POST /api/voice/stt` (multipart `audio`, `conversationId`) and `POST /api/voice/tts` (`{ text, lang, conversationId }`). On `503 { fallback: "browser" }` the page uses the browser's own speech APIs. `conversationId` is the id returned by `GET /api/chat/{token}`.
- Shared look: brand tokens live in `src/app/globals.css` (`bg-primary`, `text-ink`, `bg-accent`, ...), fonts in `src/app/layout.tsx`, icons from `lucide-react`. Light theme only.

## Safe confirmations and resends (added after the UI review)

- `GET /api/chat/{token}`: `pending` includes `id`, a short hash of the pending request (type, date, slot, address fields). The conversation also includes `slotDraft: { date?, slot? } | null`.
- `POST /api/chat/{token}` accepts two optional fields:
  - `pendingId`: sent by the Confirm button. If it does not match the current pending request, nothing is written and the agent reads the current request back again.
  - `clientId`: a UUID made by the browser for each message. The server stores it with the message (unique per conversation). Sending the same `clientId` again never stores or processes the message twice; it returns the replies already given.
- `messages[]` entries for customer messages include their `clientId`, so the page can match its own unsent bubbles.
- A message that cannot be processed because the conversation is busy returns `409 { error, retryable: true }`. It is never dropped with a 200.
