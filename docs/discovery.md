# Dellivery NDR Rescue pilot discovery

## The problem today

About 18% of cash-on-delivery shipments fail on the first attempt. Each failure is a non-delivery report (NDR). This is what happens next, from the client brief and the kickoff call.

1. The courier marks the attempt as failed and gives a reason. The NDR reaches a 40-person desk in a spreadsheet.
2. Agents call customers one by one. They reach about 35%, usually after the courier has already marked the parcel for return.
3. If the customer does answer, the agent types the new slot or address into the transport management system (TMS). Pincodes are often wrong, and the TMS is slow and sometimes fails. A vendor's retry once booked the same parcel twice, and couriers are penalised for that.
4. An unreached parcel goes back to the seller. This return to origin (RTO) costs the brand ₹150–₹200 in freight, and brands are leaving over it.

The delay causes the loss: most failures could be fixed by a new slot, a better address or online payment, but the desk arrives too late.

## Who uses it

- **Customers** choose a time, correct an address, switch to prepaid, return the parcel or opt out, in their own language. In the north many write Hinglish. In Tamil Nadu most write Tamil.
- **Desk agents** need one queue, the transcript, the shipment history and a way to take over.
- **The desk lead and the operations head** need to see how many parcels were rescued and what each rescue cost.
- **Brands** control tone and allowed changes. Nobody may promise a refund, a discount or free delivery.
- **Couriers** need a usable address and one confirmed slot.

## In scope

- A chat starts from a TMS webhook, polling for open NDRs, the demo page or the judge API. Polling recovers events that the webhook drops.
- The agent handles English, Hinglish, Hindi, Tamil and Kannada. It reads every change back and writes it only after a clear yes. If a return stays unconfirmed after one more read-back, a person takes over.
- Slots run from today to three days ahead, without Sundays. An address needs a house number or named building, a landmark and a pincode that the TMS serves.
- A customer who does not reply gets one reminder and one ring in the browser. Then the case goes to the desk. A request to stop ends all contact at once.
- The desk can filter, read, take over and reply. The [feature status table](../README.md#feature-status) says how each part was checked.

## Out of scope

- Sending the chat link by SMS or WhatsApp. The demo shares it as a link and QR code.
- Phone calls to customers. The Twilio flow can only dial one demo number and is off on the public site.
- Collecting payments, refunds and proof of final delivery.
- Changing a completed booking. A person at the desk does that.

## Success in four weeks

| Client target | How to measure it |
| --- | --- |
| RTO on pilot brands from 31% to below 24% | Final returns divided by all pilot-brand shipments |
| More than 70% of re-attempts delivered | Delivered re-attempts divided by scheduled re-attempts |
| First contact within 30 minutes | `first_contact_at` minus `attempted_at`, plus the time to deliver the link |
| Median time to resolve under two hours | Console figure for the pilot brands only |
| At most ₹10 per rescue | Model, speech, telephony and message costs divided by rescues |
| Better reach than 35% | Customers who replied divided by customers contacted |

The demo cannot prove these. It has no final delivery results and no real customers. The 18% and 31% have different bases, so they must not be compared.

## What the console shows now

| Figure | Definition |
| --- | --- |
| Contacted | Conversations with an opening message, even if the customer never saw it |
| Replied | Conversations with at least one customer message |
| Rescued | A confirmed new slot, corrected address or switch to prepaid. It is shown as a share of contacted and of replied |
| Median time to resolve | First contact to confirmed change |
| Cost per rescue | Estimated model and server speech cost divided by rescues. Twilio is not included |

Contacted is much larger than replied because the pilot creates chats for sandbox shipments but sends no links. The figures are also split into live feed, demo and judge API.

## Risks and open questions

| Risk | What we do | Question for Dellivery |
| --- | --- | --- |
| A retry books twice | One saved key per change. An uncertain write goes to the desk | How many requests a minute can the pilot use? |
| The agent misreads a customer | Code checks the customer's own words before each write | Can the desk share more real chats per brand, including Kannada? |
| Personal data reaches an AI provider | Names, phone numbers and addresses are masked first | Who may read stored chats, and for how long? |
| Contact annoys customers | One reminder, opt-out at once, scheduled follow-up only from 9 am to 9 pm | Who sends the links, and what are the legal quiet hours? |
