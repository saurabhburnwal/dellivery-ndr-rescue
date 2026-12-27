# Dellivery NDR Rescue pilot discovery

## Current desk workflow

The client brief and kickoff call put first-attempt failures at about 18% of cash-on-delivery shipments. Each failure creates a non-delivery report (NDR).

1. The courier records the reason. The NDR reaches a 40-person desk in a spreadsheet.
2. Agents call customers one by one. They reach about 35%, often too late to stop a return.
3. When a customer answers, the agent types a slot or address into the transport management system (TMS). Incorrect pincodes and slow writes cause delays. A vendor retry once booked a parcel twice, incurring courier penalties.
4. Unreached parcels go back to the seller. Each return to origin (RTO) costs the brand ₹150–₹200 in freight.

The pilot tests whether asking earlier for a slot, address correction or prepaid switch can prevent those returns.

## Who uses it

- **Customers** need to answer in their own language, including Hinglish in the north and Tamil in Tamil Nadu.
- **Desk agents** need a queue, transcripts, shipment history and a way to take over.
- **Operations leads** track rescues and cost. **Brands** set tone and allowed changes.
- **Couriers** need a usable address and one confirmed slot.

## In scope

- Webhooks, open NDR polling, the demo page and the judge API can start chats.
- The agent uses English, Hinglish, Hindi, Tamil and Kannada. It reads back proposed changes and waits for consent. An unclear return goes to the desk after one repeat.
- Slots cover today through three days ahead, excluding Sundays. An address needs a house number, a landmark and a pincode the TMS serves.
- Outside evaluation, an unanswered opening can trigger one reminder and a browser ring. A chat that goes quiet after a reply can receive a reminder without a call. STOP blocks outreach.
- Desk agents can filter, take over, reply and close a chat. [Feature checks](../README.md#feature-status) describe the evidence.

## Exclusions

- Courier-app integration and proof of final delivery.
- SMS or WhatsApp delivery of the link. The demo shares a link and QR code.
- Calls to customer phone numbers. Twilio can dial only one demo number.
- Payment collection, refunds, discounts and free delivery promises.
- Manual shipment changes in the console. Operators resolve booking disputes in the TMS. Closing a chat leaves the shipment unchanged.

## Success in four weeks

| Client target | How to measure it |
| --- | --- |
| Pilot-brand RTO from 31% to below 24% | Final returns divided by pilot-brand shipments |
| More than 70% of re-attempts delivered | Delivered re-attempts divided by scheduled re-attempts |
| First contact within 30 minutes | Time from failed attempt to receipt of the link |
| Median time to resolve under two hours | Median time to a confirmed change for pilot brands |
| At most ₹10 per rescue | Model, speech, telephony and message costs divided by rescues |
| Better reach than 35% | Customers who replied divided by customers contacted |

The demo has no real customers or final delivery results. The 18% first-attempt failure rate and 31% pilot-brand return rate use different populations.

## What the console shows now

| Figure | Definition |
| --- | --- |
| Contacted | Chats opened, even if the customer never saw the message |
| Replied | Chats with at least one customer message |
| Handed off | Chats currently marked `handed_off` for desk attention |
| No reply | Chats marked `no_reply` after follow-up, including those that went quiet mid-chat |
| Rescued | Confirmed new slot, address correction or prepaid switch, as a share of contacted and of replied |
| Median time to resolve | First contact to confirmed rescue |
| Cost per rescue | Estimated model and server speech costs divided by rescues, excluding Twilio |

Live feed, demo and judge API each show contacted, replied and rescued counts. The sandbox creates chats without sending links, so many remain unanswered.

## Risks and open questions

| Risk | Current safeguard or limit | Question for Dellivery |
| --- | --- | --- |
| Duplicate booking | Retries reuse one key per change | What request rate can the pilot use? |
| Misunderstood request | Consent checks use the customer's words | Can the desk share more real chats, including Kannada? |
| Personal data exposure | Recognised addresses stay out of live model prompts and server speech. Missed details can reach models. Voice providers may receive greetings and customer audio | Which providers may process personal data, and for how long? |
| Missed or late failures: lost webhooks, TMS errors and 30 requests a minute | Polling every 15 minutes finds missed NDRs. Unsent work waits and retries. A large backlog can take longer than 30 minutes | How many NDRs arrive in the busiest hour? |
| Unauthorised promises or disputed returns | Replies use fixed text. The desk cannot send a discount promise the filter recognises. A return needs a clear yes and TMS confirmation | Who approves refunds and settles disputes? |
| Unwanted contact | Scheduled reminders and calls run only from 09:00 to 21:00 IST, but page activity can trigger them at any hour | Who sends the links and what quiet hours apply? |
