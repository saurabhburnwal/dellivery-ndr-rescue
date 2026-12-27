# Dellivery NDR Rescue: Pilot Discovery

Dellivery ships for 2,000 D2C brands. About 18% of cash-on-delivery (COD) orders fail on the first attempt (an NDR), and each Return to Origin (RTO) costs brands ₹150–₹200 in two-way freight. This note defines the 5-day build and 4-week pilot for an AI NDR Rescue agent.

## 1. Users and Needs

- **Customers:** Outreach within 30 minutes in English, Hinglish (Roman), Hindi (Devanagari), Tamil, or Kannada via chat or voice to book a slot, fix an address, switch to prepaid, confirm RTO, or opt out (`STOP`).
- **NDR desk agents (40-person Gurugram desk):** One live console with filters, chat and TMS timelines, routine automation, clear handoffs, and one-click human takeover.
- **NDR desk lead:** Queue health by status and reason, clean escalation for non-responders, unclear replies, abuse, and failed writes, plus PII protection.
- **Ops head:** Sub-30-minute contact, lower pilot-brand RTO, Friday demo visibility into rescues and takeover, and ₹ cost per rescued shipment.
- **Brands:** Fewer ₹150–₹200 RTO losses, configurable tone (`friendly`/`formal`), allowed actions, and languages, with zero unauthorized discount or refund promises.
- **Couriers:** Validated next-run updates (serviceable 6-digit pincode, house number, landmark, valid slot) in the TMS before return cutoff, with zero duplicate re-attempts that penalize riders.

## 2. Today's Process and Pain Points

The 40-person desk calls customers manually from spreadsheets:

- **Low, late reach:** ~35% reach, usually after the courier marks RTO.
- **Brand churn:** Fixable issues—missed calls, missing landmarks, bad pincodes, short cash—become ₹150–₹200 RTO losses.
- **No guardrails or audit trail:** Spreadsheets lack pincode checks, TMS timelines, and policy blocks (a past 10% manual discount offer was billed back by the brand).
- **Language friction and fatigue:** Regional scripts and abusive calls drain agents on repetitive outreach.

## 3. Success Metrics

Keep the **18% first-attempt failure rate** and **31% RTO baseline** separate: 18% is the network-wide share of COD orders failing their first attempt (entering NDR), while 31% is the final RTO rate across all shipments for high-RTO pilot brands.

- **Pilot-brand RTO rate (31% to <24% in 4 weeks):** Finalized RTO shipments / total pilot-brand shipments. *4-week pilot* (physical closure).
- **Re-attempt success (>70%):** Delivered re-attempts / NDRs scheduled for re-attempt. *4-week pilot* (courier runs).
- **First contact within 30 minutes:** NDRs with `first_contact_at - attempt_at <= 30 min` / ingested open NDRs. *5-day demo* (pipeline SLA) and *4-week pilot*.
- **Contact rate (vs ~35%):** NDRs with ≥1 customer reply (chat or voice) / NDRs contacted. *Tracked in 5-day demo*; real lift in *4-week pilot*.
- **Rescued %:** NDRs with TMS-confirmed `reattempt`, `address`, or `prepaid` writes / total NDRs processed. *5-day demo* (300-case eval + sandbox) and *4-week pilot*.
- **Median time to resolve (<2 h):** Median(`resolved_at - created_at`) across resolved NDR conversations. *5-day demo* (system flow) and *4-week pilot* (real reply lag).
- **₹ cost per rescued shipment:** Total LLM, STT/TTS, and telephony spend (₹) / rescued NDR shipments. *5-day demo* (eval + unit cost) and *4-week pilot* (live call mix). Target ≤₹10; above ₹10, saving ₹150–₹200 per RTO gives finance a clear ROI story.

## 4. Scope and Non-Scope

**Pilot scope (5-day build):**
- **TMS client:** `ndr.created` webhook plus paginated polling, rate-limited `TmsClient`, pincode serviceability check, and idempotent writes (`reattempt`, `address`, `payment-mode`, `rto`, `opt-out`).
- **Chat and voice agent:** WhatsApp-style web chat (`/c/{token}`), browser call screen, and outbound Twilio calls via Sarvam STT/TTS in all five languages.
- **Workflows and eval:** Slot booking (today to +3 days IST, no Sundays; morning/afternoon/evening), address repair (line1, landmark, serviceable pincode), COD-to-prepaid switch (TMS sends link), one refusal check before RTO, one reminder before voice/desk handoff, and a 300-case eval harness.
- **Ops console:** Authenticated `/console` (3s polling) with filters, timeline, takeover, manual reply, brand settings, metrics, and demo NDR creator.

**Non-scope:**
- Real WhatsApp Business API (WABA) onboarding and Meta templates.
- Payments handling, payment webhooks, or refunds.
- Courier app changes or multi-attempt courier routing.
- Core TMS changes or spreadsheet backfills.

## 5. Risks and Mitigations

- **Double reschedule from retries:** Log `${ndrId}:${actionType}` in `tms_writes`, reuse `Idempotency-Key` on retries, and verify via `GET /v1/shipments/{awb}` after lost responses before marking `unknown`.
- **TMS flakiness and 30 req/min limit:** Throttle at 28 req/min per key, honor `Retry-After` on `429`, retry `5xx`/timeouts up to 6 times with backoff, and never retry `4xx`.
- **Webhook drops:** Poll open NDRs (`50`/page) anyway and deduplicate by `(awb, tmsApiKey)`.
- **Wrong reschedule:** Validate IST dates, Sunday bans, and 6-digit pincodes in code, confirm read-back with explicit `yes` before writing, log `timeline_events`, and allow human takeover.
- **PII to third-party AI:** Mask phones and identifiers via `maskPII` before LLM calls, omit names/phones from logs, and encrypt TMS keys (AES-256-GCM).
- **STOP/opt-out compliance:** Detect `STOP` globally, call TMS `opt-out`, send one confirmation, and block further outreach.
- **Abusive customers:** Detect abuse globally and close politely without arguing or writing unconfirmed actions.
- **Language detection errors:** Seed `preferredLanguage`, re-detect script per turn (and via Sarvam STT), switch dynamically, and re-ask once on unclear replies before handoff.
- **LLM outage:** Fail over from Gemini to Groq, then to keyword rules (`STOP`, yes/no, slots like `shaam`, pincodes).
- **Cost overrun:** Cap follow-up at one reminder and one voice call, log `cost_inr` in `llm_usage`, and track `costPerRescueInr`.
- **False promises:** Hard-code refusal of refunds, discounts, or free delivery.

## 6. Open Questions for Dellivery

1. **Pilot link delivery:** Without WABA in week 1, will Dellivery send `/c/{token}` links via SMS, or run WABA onboarding in parallel?
2. **Timers and quiet hours:** What delays (`REMINDER_AFTER_MINUTES`, `VOICE_AFTER_MINUTES`) and quiet hours does the Ops head want for reminders and calls?
3. **Production TMS throughput:** Can the TMS engineer raise the 30 req/min limit or issue per-brand keys for peak loads?
4. **Brand rules and Kannada data:** Which pilot brands block prepaid switches, and can the NDR desk lead share Kannada chats for evals?
