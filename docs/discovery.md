# Dellivery NDR Rescue pilot discovery

## Problem and users

When a cash-on-delivery attempt fails, the desk has a short window to fix the problem before the parcel goes back to the seller. The pilot asks whether a customer chat and a browser call can help the desk reach people earlier.

The planning assumptions for the five-day build and four-week pilot are a 40-person desk using spreadsheets, about 35% reach by phone and ₹150–₹200 in freight per return. The estimated 18% first-attempt failure rate covers cash-on-delivery orders across the network. The 31% return-to-origin (RTO) baseline covers all shipments for the pilot brands. These figures need confirmation from the operations team.

- **Customers** need to choose a delivery time, correct an address, switch to prepaid, return a parcel or opt out in a language they understand.
- **Desk agents** need one queue, a transcript, a shipment timeline and a way to take over when a reply is unclear or a write is uncertain.
- **Brands and desk leads** need control over allowed changes and a record of what the customer agreed to. Agents must decline requests for discounts, refunds or free delivery.
- **Couriers** need a usable address and one confirmed slot. Duplicate bookings create extra work.

## What the demo covers

- The app starts a chat from a TMS webhook, an open NDR poll, a demo shipment or an eval request. The demo provides a link and QR code. The opening is stored in the web chat. Sending the link by SMS or WhatsApp is outside the demo.
- Customers can use English, Hinglish in Latin letters, Hindi, Tamil or Kannada. Browser calls try Sarvam, then Gnani, then Web Speech where available. A Twilio call can target only `DEMO_CALL_TO`. Twilio gathers speech and uses a wait step for slow replies. A real trial-account call remains unverified.
- Delivery slots cover today through three days ahead in IST, excluding Sundays. An address needs a street line, landmark and serviceable six-digit pincode. The app can request a switch to prepaid. Payment collection and refunds are outside the app.
- The agent reads back changes before writing. In `confirm_rto` only a plain yes or an explicit return, cancellation, refusal or “not my order” confirms the return. For any other answer, repeat the read-back once, then hand off to a person if still unconfirmed. `STOP` blocks further outreach immediately.
- An unanswered chat can receive one automatic reminder and one follow-up browser ring. The default thresholds are 2 and 4 minutes from first contact. An unanswered follow-up can end in `no_reply`. Automatic follow-up excludes eval conversations.
- Operators can filter `/console`, inspect the local timeline, take over and reply. Brand settings control tone, allowed actions and a fallback opening language. The [feature status table](../README.md#feature-status) separates live checks, local API calls and automated tests.

## What the console measures

`GET /api/ops/metrics` covers all conversations, including demo and eval. `src/lib/orchestrator.ts` computes these figures for `/console/metrics`.

| Metric | Definition |
| --- | --- |
| Contacted | Count of stored conversations. This counts an opening even if the customer never sees it. |
| Resolved | A conversation with `resolved_at`, status `resolved` or a saved `reattempt`, `address_update` or `prepaid` outcome. A later handoff or opt-out can retain a rescue. |
| Rescued % | 100 × resolved / contacted, or zero in the API if there are no conversations. A confirmed change does not establish final delivery. |
| Median time to resolve | Median of `resolved_at - first_contact_at` in minutes for qualifying rescues with both times. |
| Cost per rescue | Sum of `llm_usage.cost_inr` across all conversations divided by resolved count. Includes estimated extraction and server speech costs. Excludes Twilio charges. The API returns null when there are no rescues. |
| Handed off | Current `handed_off` and `no_reply` counts combined. |
| Repeated writes prevented | Sum of `tms_writes.replays`. This counts recognized replays, including local reuse of a successful write. |

The [sample evaluation](../README.md#evaluation) scores scripted outcomes and estimates model costs. Its simulated actions cannot establish customer reach, delivery success or pilot savings.

## Proposed pilot measures

Collect final shipment outcomes and isolate the pilot cohort before comparing these targets with the baseline.

| Target | Measurement needed |
| --- | --- |
| Lower pilot-brand RTO from 31% to below 24% over four weeks | Final returns divided by all pilot-brand shipments. |
| Deliver more than 70% of scheduled reattempts | Delivered reattempts divided by shipments scheduled for reattempt. |
| Open a chat within 30 minutes of failure | Compare `first_contact_at` with `attempted_at` in the stored NDR snapshot. Track link delivery separately. |
| Improve on the estimated 35% reach | Measure the share of contacted conversations with a customer reply. Agree on a comparable phone baseline. |
| Resolve in under two hours at the median | Recalculate the console duration for the pilot cohort. |
| Spend at most ₹10 per rescue | Include telephony and link delivery costs alongside model and speech usage. |

## Risks and open questions

- **Retries and missed events.** Polling can pick up missed webhooks. The journal reuses each shipment write key and payload. Unconfirmed writes go to the desk. What TMS throughput can the pilot use?
- **Coverage.** The default 300 chats contain no Kannada. The separate development set includes Kannada. Can the desk provide more representative examples for each brand?
- **Outreach.** Who will deliver chat links, set quiet hours and schedule background ticks when no one has the app open?
- **Data handling.** Extraction masks recognized personal details, but the stored NDR and chat can contain contact information. Who needs access and how long should those records be kept?
