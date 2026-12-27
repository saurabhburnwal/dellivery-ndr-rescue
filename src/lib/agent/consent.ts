import { normalizedPins, streetParts } from "./address";
import * as words from "./lexicon";
import { hasSchedule, resolveReattemptDate, scheduleMentions } from "./policy";
import type { Extraction, Phase, TmsAction } from "./types";

export type ConsentBlockReason =
  | "empty" | "question" | "new_request" | "not_affirmative";

export interface ConsentCheckResult {
  allowed: boolean;
  reason?: ConsentBlockReason;
}

// A request to use a different channel is not a request to end contact.
// Exclude negated verbs before looking for an affirmative alternative.
function alternateContact(text: string) {
  const rest = text
    // Checking an app or email independently doesn't ask us to send anything.
    .replace(/\b(?:i |ill |i will )(?:check|track|see|follow|get|read)\b[^,]*?\b(?:app|email)\b(?: instead)?/g, "")
    .replace(/\b(?:whatsapp (?:pe|par) )?(?:messages?|texts?|sms|whatsapp|call|phone) band karo\b/g, "")
    .replace(/\b(?:dont|do not|never|stop|or) (?:send|message|msg|text|call|phone|email|whatsapp)\b/g, "");
  return /\b(?:call|phone|ring|text|message|email|whatsapp) (?:me|us|instead|please|ka?r(?:o|na| ?do| ?dena)|kijiye|kariye)\b/.test(rest)
    || /\b(?:just|instead|please) (?:call|text|phone|whatsapp)\b/.test(rest)
    || /\b(?:send|use) (?:me )?(?:a |an )?(?:text|sms|email|message|whatsapp)\b/.test(rest)
    || /\b(?:just|only|instead|sirf) (?:sms|message|email|whatsapp)|\b(?:call|text|sms|whatsapp|email) (?:only|instead)\b/.test(rest)
    || /\b(?:call|phone|kare) (?:maadi|madi|pannunga|panunga|kijiye|kro|krdo)\b|என்னை அழை(?:க்கவும்|யுங்கள்)/u.test(rest)
    || /(?:कॉल|फोन|मैसेज|टेक्स्ट) (?:कर दो|कर देना|करो|कीजि|करना(?! बं| बन्)|भेजना(?! बं| बन्)|भेज दो)|(?:கால்|போன்|மெசேஜ்|செய்தி) (?:பண்ணுங்க|அனுப்புங்க)|(?:ಕರೆ|ಕಾಲ್|ಸಂದೇಶ|ಮೆಸೇಜ್) (?:ಮಾಡಿ|ಕಳುಹಿಸಿ|ಕಳಿಸಿ)/u.test(rest);
}

// A customer may decline messages while explicitly asking for a call.
export function requestsCallback(text: string) {
  if (!words.callbackRequest.test(text)) return false;
  if (!words.hasNegation(text)) return true;
  return alternateContact(text) && /(?:messages?|msgs?|texts?|sms|whatsapp|मैसेज|संदेश|மெசேஜ்|செய்தி|ಸಂದೇಶ|ಮೆಸೇಜ್)/iu.test(text)
    && !/\b(?:dont|do not|never|stop) (?:call|phone)\b|(?:कॉल|फोन) मत|(?:கால்|போன்) வேண்டாம்|ಕರೆ ಬೇಡ/u.test(text);
}

function contactText(raw: string) {
  return words.normalize(raw)
    .replace(words.romanMessage, word => word.endsWith("s") ? "messages" : "message")
    .replace(words.romanBandCommand, "band karo");
}

function keepContact(text: string) {
  if (/\b(?:dont|do not|never|not|no need to) (?:want to )?(?:stop|end|unsubscribe|opt ?out|remove|put me on dnd)\b/.test(text)) return true;
  if (/\bba?ndh? (?:mat|mt|nahi|nhi|na)\b|बंद मत|நிறுத்தாத|ನಿಲ್ಲಿಸಬೇಡ/u.test(text) || alternateContact(text)) return true;
  return /\b(?:today|tonight|tomorrow|for now|aaj|kal)\b|(?:आज|कल|இன்று|நாளை|ಇಂದು|ನಾಳೆ)(?: |$)/u.test(text)
    && !/\b(?:anymore|ever again|forever|permanently|for good|from today|aaj se|hamesha)\b|आज से|हमेशा/u.test(text);
}

// A model can recognize an unfamiliar way of ending contact. Check for
// competing instructions in the original turn, independent of its label.
export function canAcceptModelStop(raw: string, local: Extraction) {
  const text = contactText(raw);
  if (!text || keepContact(text) || isQuestion(raw) || words.wait.test(text)) return false;
  if (words.plainNo.test(text) || words.affirmative.test(text) || words.consentFor.rto(text) || words.notOrdered.test(text)) return false;
  if (local.intent === "provide_address" || local.intent === "provide_slot" || hasSchedule(local)) return false;
  if (words.addressWords.test(text) || words.unitWords.test(text) || words.streetEnd.test(text) || words.landmarkBefore.test(text)
      || words.landmarkAfter.test(text) || /\p{Nd}/u.test(text)) return false;
  if (words.parcel.test(text) || words.deliveryWords.test(text) || words.scheduleWords.test(text)
      || words.returnDirection.test(text) || words.refuse.test(text) || isCancelWithdrawal(raw) || wantsDelivery(text)
      || words.prepaid.test(text) || words.link.test(text) || words.otherRequest.test(text)) return false;
  if (/\b(?:stop (?:at|by|near|outside|in|here|there|sending it)|bus stop|non stop|park|parking|gate|shop|ruk jao)\b|गेट|बस स्टॉप|रुक|வாசல|வண்டி|பேருந்து|ಗೇಟ್|ಬಸ್|ವಾಹನ/u.test(text)) return false;
  // Reporting an earlier message is not an instruction to end contact.
  return !/\b(?:messages?|texts?) (?:say|said|says|came)|नहीं भेजा|आया था/u.test(text);
}

function leavesList(text: string) {
  return words.contactList.test(text) && words.removeFromList.test(text)
    && (words.contact.test(text) || /chat|notification|mailing|चैट|சாட்|ಚಾಟ್/u.test(text))
    && !words.hasNegation(text) && !words.addressWords.test(text);
}

export function isExplicitStop(raw: string): boolean {
  const text = contactText(raw);
  // "Take me off the list" stands on its own, whatever another clause says.
  if (/^\s*(?:stop|unsubscribe|opt ?out)\s*[.!\n]/i.test(raw)) return true;
  if (!words.callbackRequest.test(text) && raw.split(/[.,!;।\n]+/).map(contactText).some(leavesList)) return true;
  if (keepContact(text)) return false;
  // "Stop messaging me, why are you still doing this?" The complaint does not weaken the request.
  const [first, ...others] = raw.split(/[.,!?;।\n]+/).filter(clause => clause.trim());
  const complaint = /^\s*(?:why (?:are|do|did|would) you|what(?:'s| is) wrong with you|how many times|i am (?:tired|fed up|sick)|i'm (?:tired|fed up|sick)|enough\b)/i;
  if (others.length && others.every(clause => complaint.test(clause)) && !words.parcel.test(text)
      && !words.deliveryWords.test(text) && !words.scheduleWords.test(text) && isExplicitStop(first)) return true;
  if (/\b(?:how|what|if|why|can i|could i)\b/.test(text)) return false;
  const command = text.replace(/^(?:please|pls|plz|kindly|कृपया|दया करके|தயவுசெய்து|ದಯವಿಟ್ಟು) /u, "")
    .replace(/ (?:please|pls|plz|now)$/u, "");
  if (words.standaloneStop.has(command) || (command.startsWith("stop ") && words.endContact.test(command))) return true;
  if (/\b(?:unsubscribe|opt ?out|opt me out)\b/.test(text) && !words.prepaid.test(text)) return true;
  if (/^(?:dnd|do not disturb(?: me)?)$|\b(?:put|add|place|set) (?:me|my number) (?:on|to|in) (?:the )?dnd\b|\b(?:activate|enable|turn on) dnd\b/.test(command)) return true;
  // These verbs include the negative ending in the same word.
  if (/ಸಂಪರ್ಕಿಸಬೇಡ|ಕರೆಮಾಡಬೇಡ|அழைக்காத|தொடர்புகொள்ளாத/u.test(text)) return true;
  if (/\b(?:stop|end|quit|cease|discontinue) (?:all |any |further )?(?:messaging|texting|calling|contacting|notifying|pinging|emailing|reaching out|communication|communications)\b/.test(text)) return true;
  if (/\b(?:no more|no further|dont want any|do not want any) (?:communication|communications|outreach)\b/.test(text)) return true;
  if (/\b(?:dont|do not|never) (?:want to hear from you|get in touch|reach me)\b/.test(text)) return true;
  if (leavesList(text)) return true;
  if (/அன்சப்ஸ்கிரைப்|अनसब्सक्राइब|ಅನ್ ?ಸಬ್ ?ಸ್ಕ್ರೈಬ್/u.test(text)) return true;
  if (/\b(?:turn|switch) off (?:the |all |these |my |your )?(?:chat |whatsapp )?(?:messages|notifications|alerts|updates)\b|(?:நோட்டிபிகேஷன்|மெசேஜ்).*ஆஃப் (?:பண்ண|செய்)|(?:ನೋಟಿಫಿಕೇಶನ್|ಮೆಸೇಜ್).*ಆಫ್ ಮಾಡ/u.test(text)) return true;
  if (words.removeContact.test(text) && !words.addressWords.test(text)) return true;
  const stopEnglish = /\b(?:stop|end|cease|no more|no further|do not|dont|never) (?:ever )?(?:(?:want|need)(?: to (?:get|receive))? |send(?:ing)? (?:me )?)?(?:any (?:more |further )?|of these |all |another |a )?(?:messages?|msgs?|texts?|contact|sms|whatsapp|calls?|alerts?|notifications?|updates?|emails?|phone(?: calls?)?|reach out|ping)\b/;
  if (stopEnglish.test(text.replace(/\b(?:automated|automatic|auto generated|promotional|bot|whatsapp|chat|notification) (?=(?:\w+ )?(?:messages?|texts?|alerts?|updates?|notifications?)\b)/g, ""))) return true;
  // The negative command must refer to contact, not another verb elsewhere
  // in the message (for example "call me, cancel mat karna").
  for (const target of text.matchAll(new RegExp(words.contact.source, "giu"))) {
    const rest = text.slice(target.index + target[0].length).trim();
    const end = words.endContact.exec(rest);
    if (!end) continue;
    const between = rest.slice(0, end.index).trim();
    if (/^(?:bhejna|bhejne|karna|krna|karne|ab|aur|भेजना|भेजने|करना|करने|अब|फिर|दोबारा|அனுப்ப|அனுப்புவதை|கொள்வதை|கொள்ள|பண்ண|anuppa|anupa|anuppuradhu|panna|ini|inime|ಕಳುಹಿಸಲು|ಕಳುಹಿಸುವುದು|ಕಳುಹಿಸುವುದನ್ನು|ಮಾಡುವುದನ್ನು|kaluhisodu|kalisodu|madodu|innu)?$/u.test(between)) return true;
  }
  return false;
}

export function isCancelWithdrawal(raw: string, phase?: Phase): boolean {
  const text = words.normalize(raw);
  if (words.undoReturn.test(text)) return true;
  if (phase === "confirm_rto" && (wantsDelivery(text) || words.plainNo.test(text)
      || (words.isNegative(text) && words.wait.test(text)))) return true;
  if (phase === "clarify_refusal" && words.deniedRefusal.test(text)) return true;
  // "Keep it" can retain a proposed day or address. For a payment
  // change the customer must also name the new mode.
  const keepPlan = words.openingYes.test(text) && !words.cash.test(text)
    && (phase === "confirm_slot" || phase === "confirm_address"
      || (phase === "confirm_prepaid" && words.prepaid.test(text)));
  // The Change button at the return read-back sends "No, I want to change it".
  if (phase === "confirm_rto" && /^(?:no|nope|nahi|nahin|nhi|नहीं|நா|இல்லை|illa|ಇಲ್ಲ) /u.test(text)
      && /\bchange\b|\bbadal|बदल|மாற்ற|ಬದಲಾ|ಬದಲಿ/u.test(text)) return true;
  const acceptingSlot = phase === "confirm_slot" && /\bill take it\b/.test(text);
  return (!keepPlan && /\bkeep it\b/.test(text)) || (!acceptingSlot && words.keepOrder.test(text)) || /\bno\s+(?:cancel|return)\b/i.test(raw)
    || /\b(?:dont|do not|never|not|no longer) (?:(?:want|need) to (?:be )?)?(?:cancel(?:led|ed)?|return(?:ed)?|sen[dt] (?:it )?back)\b/.test(text)
    // "I don't want it returned" keeps the parcel. "I don't want it, return it" does not.
    || /\b(?:dont|do not|never|not|no longer) (?:want|need) (?:(?:it|this|that|the|my) )?(?:(?:order|parcel|package) )?(?:to be )?(?:cancell?ed|returned|sent back)\b/.test(text)
    || /\b(?:dont|do not|no longer) (?:want|need) (?:the|a|any) (?:return|cancellation)\b/.test(text)
    || /\b(?:forget|skip|drop|scrap|undo|ignore|stop|leave|abandon) (?:about )?(?:the |my |this |that )?(?:return|returning|cancellation|rto)\b/.test(text)
    || /\b(?:cancel|cancellation|return|wapas) (?:rehne|chhod|chod|chhodo|chodo|bhool) ?(?:do|de|dijiye|jao|jaiye)?\b/.test(text)
    || /\b(?:cancel|return|wapas) (?:karna |bhejna )?(?:mat|nahi|nahin|nhi|venam|vendam|beda)\b/.test(text)
    || /\b(?:mat|nahi|nahin|nhi) (?:bhejna |bhejo )?(?:cancel|return|wapas)\b/.test(text)
    || /(?:रद्द|कैंसल|कैंसिल|वापस|रिटर्न) (?:करना |भेजना )?(?:मत|नहीं|नही)/u.test(text)
    || /(?:मत|नहीं|नही) (?:भेजना |भेजो )?(?:रद्द|कैंसल|कैंसिल|वापस|रिटर्न)/u.test(text)
    || /(?:ரத்து|ரிட்டர்ன்|கேன்சல்|திருப்பி|திரும்ப|வாபஸ்|return|cancel) (?:செய்ய |பண்ண |அனுப்ப )?(?:வேண்டாம்|வேணாம்)/u.test(text)
    || /(?:ರದ್ದು|ವಾಪಸ್|ಹಿಂತಿರುಗಿಸುವುದು|ಕ್ಯಾನ್ಸಲ್|ರಿಟರ್ನ್|return|cancel) (?:ಮಾಡುವುದು |ಕಳುಹಿಸುವುದು )?ಬೇಡ/u.test(text);
}

// In an explicit conversion the old mode is a source, not a request for cash.
function paymentChoice(text: string) {
  // "Remove cash on delivery" names the old method. Only remove that
  // phrase when the customer also names the online alternative.
  if (words.prepaid.test(text)) {
    text = text
      .replace(/\b(?:remove|drop|disable|take off) (?:the )?(?:cod|cash on delivery)\b/u, "")
      .replace(/(?:^| )(?:cod|cash on delivery|कैश ऑन डिलीवरी|सीओडी|சிஓடி|கேஷ் ஆன் டெலிவரி|ಸಿಒಡಿ|ಕ್ಯಾಶ್ ಆನ್ ಡೆಲಿವರಿ) (?:ko |को )?(?:hata(?:o| do| ke|kar)?|nikal do|हटा(?:ओ|कर| दो| दीजिए)?|remove (?:pannunga|panni|maadi|madi)|நீக்கி|நீக்குங்க|எடுத்து|ತೆಗೆದು|ತೆಗೆದುಹಾಕಿ|ತೆಗೆದು ಹಾಕಿ)(?= |$)/u, " ");
  }
  return text.replace(/\b(?:cod|cash(?: on delivery)?) (?:to|se|ko|से|को|இருந்து|ಇಂದ) (?=prepaid|online|upi|प्रीपेड|ऑनलाइन|ஆன்லை|ப்ரீபெய்டு|ಆನ್ಲೈನ್|ಪ್ರೀಪೇಯ್ಡ್)/u, "");
}

export function isDeclinePrepaid(raw: string): boolean {
  const text = paymentChoice(words.normalize(raw));
  return words.cashOnly.test(text)
    || /\b(?:no|not|dont want|do not want|wont|avoid) (?:to )?(?:pay )?(?:prepaid|online|upi|payment link)\b/.test(text)
    || /\b(?:online|prepaid|upi) (?:nahi|nahin|nhi|mat|venam|beda)\b/.test(text)
    || /(?:ऑनलाइन|प्रीपेड|यूपीआई) (?:नहीं|मत)|(?:ஆன்லைன்|ப்ரீபெய்டு|யுபிஐ) (?:வேண்டாம்|இல்லை)|(?:ಆನ್ಲೈನ್|ಪ್ರೀಪೇಯ್ಡ್|ಯುಪಿಐ) (?:ಬೇಡ|ಇಲ್ಲ)/u.test(text);
}

// A negation of wanting the parcel is part of a refusal. Match the object
// explicitly so that "don't want to return it" remains a withdrawal.
const unwanted = /\b(?:(?:dont|do not|no longer) (?:want|need) (?:it|this|that|(?:the|my) (?:order|parcel|package|delivery)|delivery|to (?:accept|receive))(?: delivered)?|wont accept|not wanted)\b/u;
const unwantedLocal = /(?:^| )(?:(?:nahi|nahin|nhi) (?:chahiye|chaiye|chahye|chahie|lena)|नहीं (?:चाहिए|चाहिये|लेना)|வேண்டாம்|வேணாம்|ಬೇಡ|vendam|venam|beda)(?= |$)/u;
const parcelSubject = new Set([
  "order", "parcel", "package", "mujhe", "hume", "ye", "yeh", "isko", "ऑर्डर", "पार्सल", "मुझे", "हमें", "ये", "यह",
  "ஆர்டர்", "பார்சல்", "பொருள்", "இது", "எனக்கு", "ಆರ್ಡರ್", "ಪಾರ್ಸೆಲ್", "ಇದು", "ನನಗೆ",
]);

function withoutParcelRefusal(text: string) {
  // In postposed negatives the preceding word identifies what is unwanted.
  // Leave a negated verb or an unrelated noun (e.g. confirmation) intact.
  const match = unwantedLocal.exec(text);
  const before = match ? text.slice(0, match.index).trim() : "";
  const subject = before.replace(/(?:^| )(?:ab|abhi|अब|अभी|இப்போ|இப்போது|இனி|ippo|ಈಗ|ಇನ್ನು|iga)$/u, "").split(" ").at(-1);
  // "Return it, don't need it now" completes the command before the
  // negative. An infinitive ("don't want to return") is still a withdrawal.
  const completed = words.returnVerb.test(before) && words.completedCommand.test(subject ?? "");
  if (match && (!subject || completed || words.openingYes.test(subject) || parcelSubject.has(subject))) {
    text = text.replace(unwantedLocal, " ");
  }
  return text.replace(unwanted, " ").trim();
}

const returnWish = /\b(?:want|need|would like|id like) (?:(?:it|(?:the|this|my) (?:order|parcel|package)) )?(?:to )?(?:be )?(?:cancel(?:led|ed)?|return(?:ed)?|sen[dt] (?:it )?back)\b/;
const parcelWish = /\b(?:want|need|would like|id like) (?:it|(?:my|this|the|that) (?:order|parcel|package|shipment|item))\b/;

// Look at the direction of the request before any proposed intent. Remove
// negations of wanting the parcel and wishes whose object is the return.
function wantsDelivery(text: string) {
  if (words.deniedRefusal.test(text)) return true;
  const request = withoutParcelRefusal(paymentChoice(text))
    .replace(/\b(?:dont|do not|never|not|no need to) (?:please )?(?:deliver|bring|give|send|accept|take|receive)\b/g, "")
    .replace(returnWish, "")
    .replace(/\b(?:take it back|decline delivery|cancel (?:the )?delivery|wapas de do)\b|वापस दे दो/gu, "")
    .replace(/(?:\b(?:mat|nahi|nahin|nhi) |मत |नहीं )(?:de do|le aao|दे दो|ले आओ|चाहिए|चाहिये)/gu, "");
  // A conflicting clause about cancellation must never erase a separate
  // positive request to receive the parcel.
  if (parcelWish.test(request) || (words.wish.test(request) && words.parcel.test(request))) return true;
  if (words.link.test(request)) return false;
  if (words.receive.test(request) || words.redelivery.test(request)) return true;
  if (words.dispatch.test(request) && !words.returnDirection.test(request)
      && (words.recipient.test(request) || words.parcel.test(request))) return true;
  if (!words.wish.test(request)) return false;
  // "I want to cancel" and "payment link chahiye" have explicit objects.
  return !words.refuse.test(request) && !words.prepaid.test(request) && !words.cash.test(request) && !words.addressWords.test(request)
    && !words.otherRequest.test(request) && !words.bargain.test(request) && !words.contact.test(request);
}

// An explicit object must be the order. "Cancel" by itself can refer
// to the proposal, but "cancel my appointment" cannot.
function cancelsSomethingElse(text: string) {
  const object = /\bcancel (?:the|my|our|this|that|a) ([a-z]+)/.exec(text)?.[1];
  return Boolean(object && !words.parcel.test(object) && object !== "delivery");
}

export function isExplicitRefusal(raw: string): boolean {
  if (isCancelWithdrawal(raw) || isDeclinePrepaid(raw)) return false;
  // Rejecting cash while asking for prepaid rejects the mode, not the parcel.
  const normalized = words.normalize(raw);
  const text = words.prepaid.test(normalized)
    ? normalized.replace(/(?:\b(?:cod|cash)|பணம்|சிஓடி|ನಗದು|ಸಿಒಡಿ) (?:venam|vendam|beda|nahi chahiye|வேண்டாம்|வேணாம்|ಬೇಡ)(?= |$)/u, "")
    : normalized;
  if (words.deniedRefusal.test(text) || cancelsSomethingElse(text)) return false;
  // A cancellation with another object cannot authorize returning the parcel.
  const target = /\bcancel (?:the |my |our |this |that )?(\w+)/.exec(text)?.[1];
  if (target && !/^(?:order|parcel|package|shipment|delivery|it|this|that|now|please|pls|and|kar|karo|kardo|karke|krke|karna|kijiye|pannunga|maadi)$/.test(target)) return false;
  if (words.returnVerb.test(text) && words.dispatch.test(text) && !words.hasNegation(text)) return true;
  return words.refuse.test(text) || returnWish.test(text) || unwanted.test(text) || unwantedLocal.test(text)
    || /^(?:please |pls )?return(?: please| pls)?$/.test(text)
    || /\b(?:return (?:the |my |this )?(?:order|parcel|package)|(?:send|take|ship) (?:the |my |this )?(?:order|parcel|package) back)\b/.test(text);
}

export function isQuestion(raw: string) {
  return /[?？]/.test(raw) || words.question.test(words.normalize(raw).replace(/என்னை/gu, ""));
}

export function isBargaining(raw: string) {
  return words.bargain.test(raw) || /(?:\d+\s*%|\bknock\b.*\boff\b|\d+\s*(?:rs|rupees)?\s*off\b)/i.test(raw);
}

/** An operator may refuse, ask or point to support, but may not offer money back or a lower price. */
export function promisesMoney(raw: string) {
  return raw.split(/[.!;।\n]+|(?<=\?)|\bbut\b/i).some(clause => {
    const text = words.normalize(clause);
    return isBargaining(clause) && !/[?？]/.test(clause) && !words.negation.test(text)
      && !/\b(?:contact|ask|call|reach|write to|speak to|talk to|check with) .*\b(?:support|seller|brand)\b/.test(text)
      && !/\b(?:no|nahi|nahin|illa|illai|unable)\b|नहीं|இல்லை|முடியாது|ಇಲ್ಲ|ಆಗಲ್ಲ/u.test(text);
  });
}

function withoutRepeatedParts(text: string, parts: string[]) {
  for (const part of parts) {
    text = (" " + text + " ").replace(" " + part + " ", " ").trim();
  }
  return text;
}

// Subtract only the details of this proposal. A model may veto consent
// by finding an edit, but can never supply the customer's agreement.
export function checkExplicitConsent(
  raw: string, pending?: TmsAction, now?: Date, details: Partial<Extraction> = {},
): ConsentCheckResult {
  let text = words.normalize(raw);
  if (!text) return { allowed: false, reason: "empty" };
  if (!pending || isQuestion(raw)) return { allowed: false, reason: "question" };
  const edit = { allowed: false, reason: "new_request" } as const;

  // A customer may repeat just the flat or a comma-separated street part.
  const street = pending.type === "address" ? streetParts(pending.line1) : [];
  for (const field of ["line1", "landmark", "city", "pincode"] as const) {
    const value = details[field];
    if (!value) continue;
    if (pending.type !== "address") return edit;
    const choices = field === "line1" ? street : [words.normalize(pending[field])];
    const part = words.normalize(value);
    // A parser can include "is correct" in the repeated street or landmark.
    const rest = withoutRepeatedParts(part, choices);
    if (rest && (rest === part || !words.consentFor.address(rest))) return edit;
  }
  if (pending.type === "reattempt") {
    const { days, slots, remainder } = scheduleMentions(raw);
    if (details.slot) slots.push(details.slot);
    if (details.date) days.push({ date: details.date });
    if (details.dayOffset !== undefined) days.push({ dayOffset: details.dayOffset });
    if (details.weekday) days.push({ weekday: details.weekday });
    if (slots.some(slot => slot !== pending.slot)) return edit;
    for (const day of days) {
      const date = now ? resolveReattemptDate(day, now)?.date : day.date;
      if (date !== pending.date) return edit;
    }
    text = words.normalize(remainder);
  } else if (hasSchedule(details)) {
    return edit;
  } else if (pending.type === "address") {
    text = words.normalize(normalizedPins(raw));
    text = withoutRepeatedParts(text, [...street, pending.landmark, pending.city, pending.pincode].map(words.normalize));
  } else if (pending.type === "payment_mode") {
    text = words.normalize(paymentChoice(text));
  } else if (pending.type === "rto" && (isCancelWithdrawal(raw, "confirm_rto") || cancelsSomethingElse(text))) {
    return edit;
  }

  // "Confirm my order" and "yes, this is my order" claim the parcel. They do not return it.
  if (pending.type === "rto" && words.parcel.test(text) && !words.hasNegation(text) && !words.notOrdered.test(text)
      && !words.returnVerb.test(text) && !/\b(?:return|cancel|refus|reject|back\b)/.test(text)) return edit;
  if (pending.type === "opt_out") return edit;
  if (pending.type !== "reattempt") {
    const { days, slots } = scheduleMentions(text);
    if (days.length || slots.length) return edit;
  }
  // A refusal of the parcel supports a return. Keep any other negation,
  // including one directed at the return itself.
  const context = pending.type === "rto"
    ? withoutParcelRefusal(text.replace(words.notOrdered, " ")).replace(/\bby mistake\b/, "")
    : text;
  // "I will wait" is availability, not an instruction to delay.
  const guard = context.replace(words.harmlessContext, "");
  if (words.hasNegation(guard) || words.wait.test(guard) || words.hedge.test(guard)
      || words.slotConflict.test(guard) || words.competingRequest(pending.type, guard)
      || words.qualification.test(guard)
      || /\p{Nd}/u.test(guard)) return edit;

  return words.consentFor[pending.type](text)
    ? { allowed: true } : { allowed: false, reason: "not_affirmative" };
}

export function isClosedBookingChangeRequest(raw: string): boolean {
  const text = words.normalize(raw);
  const { days, slots } = scheduleMentions(raw);
  return Boolean(days.length || slots.length || words.change.test(text) || words.redelivery.test(text)
    || words.prepaid.test(text) || words.addressWords.test(text) || words.unitWords.test(text)
    || isExplicitRefusal(raw) || words.notOrdered.test(text) || words.callbackRequest.test(text)
    || /\b(?:update|wrong|mistake|instead|actually|cash|galat|galti|wapas)\b|गलत|தவறு|ತಪ್ಪು/u.test(text));
}
