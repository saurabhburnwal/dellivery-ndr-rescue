import {
  addressChange, affirmative, change, correctAddress, hasNegation, hedge, landmarkAfter, landmarkBefore,
  negative, normalize, openingYes, originalAddress, question, streetEnd,
} from "./lexicon";
import { containsMaskedToken, unmaskHouseSequence } from "./pii";
import type { AgentState } from "./types";

type AddressParts = AgentState["collected"];
const required = ["line1", "landmark", "pincode"] as const;

export function missingFields(parts: AddressParts) {
  return required.filter(field => !parts[field]);
}

// During collection "the address is correct" refers to the saved address.
// Once a replacement is read back it can instead confirm that replacement.
export function keepsOriginalAddress(raw: string, collecting: boolean) {
  const text = normalize(raw);
  if (!originalAddress.test(text) && !(collecting && correctAddress.test(text))) return false;
  return !hasNegation(text) && !addressChange.test(text) && !change.test(text)
    && !hedge.test(text.replace(/\binstead$/, "")) && !/[?？]/.test(raw);
}

const unit = /\[HOUSE\]|\b(?:flat|house|door|plot|office|room|kiosk|shop|unit|no\.?)\s*#?\s*[a-z]?\d/iu;
const pinLabel = /(?:\bpin(?:\s*code)?|पिन(?:\s*(?:कोड|नंबर))?|பின்(?:கோடு)?|ಪಿನ್(?:‌?\s*ಕೋಡ್)?)\s*(?:is|hai|है)?[\s:=-]*$/iu;
const numberAtStart = /^(?:[\p{L}\p{M}]{1,3}\s*)?\d{1,4}[a-z]?\s+/iu;

export function pinDigits(value: string) {
  return value.replace(/[०-९௦-௯೦-೯]/gu, digit => {
    const zero = digit >= "೦" ? "೦" : digit >= "௦" ? "௦" : "०";
    return String(digit.charCodeAt(0) - zero.charCodeAt(0));
  });
}

function clean(value: string) {
  return value.replace(/^[\s,.:;।-]+|[\s,.:;।-]+$/g, "").replace(/\s+/g, " ");
}

const positionStart = new RegExp("^(?:" + landmarkBefore.source + ")(?:[\\s:.,-]+(?:(?:is|hai|है)\\s+)?|$)", "iu");
const positionEnd = new RegExp("(?:" + landmarkAfter.source + "|" + landmarkBefore.source + ")$", "iu");

function withoutPosition(value: string) {
  let body = clean(value);
  while (positionStart.test(body)) body = body.replace(positionStart, "");
  return clean(body.replace(positionEnd, ""));
}

function cleanLandmark(value: string) {
  return withoutPosition(clean(value).replace(/^(?:और |वहाँ |वहां |है )+/u, "")
    .replace(/\s+(?:hai|है|இருக்கு|ಇದೆ|please)$/iu, ""));
}

const hindiAddressLead = /^(?:(?:मेरा|हमारा|मेरे|हमारे)\s+)?(?:घर का\s+)?(?:(?:सही|नया|पूरा|बदला हुआ)\s+)?(?:पता|एड्रेस|अड्रेस)(?:\s+(?:ये|यह|अब))?(?:\s+है)?(?:\s+(?:लिख|नोट कर)\s+(?:लो|लीजिए|लीजिये|लें))?[\s:,.-]*/u;

function street(value: string, source: "message" | "field") {
  let body = clean(value);
  while (openingYes.test(body)) body = clean(body.replace(openingYes, ""));
  body = body.replace(/^(?:no|sorry|actually|wait)[,\s]+/iu, "")
    .replace(/^(?:please |pls )?(?:use|make it|change (?:it )?to|it is|it's)\s+/i, "")
    .replace(hindiAddressLead, "")
    .replace(/^(?:(?:my|mera|என்|ನನ್ನ)\s+)?(?:(?:new|full|correct|naya|nayaa|புது|புதிய|ಹೊಸ)\s+)?(?:address|pata|முகவரி|அட்ரஸ்|ವಿಳಾಸ|ಅಡ್ರೆಸ್)(?:\s+(?:is|hai))?(?=[\s:.,-]|$)/iu, "");
  body = withoutPosition(body);

  // A message can contain a long explanation before the street. In an
  // isolated model field the words before a number can be the unit label.
  const anchor = body.search(/\[HOUSE\]|\b(?:kiosk|room|shop|office|unit)\s+\d|(?:^|\s)[a-z]?\d{1,4}[a-z]?(?=[,\s])/i);
  const streetStart = body.search(streetEnd);
  if (source === "message" && anchor > 0 && !numberAtStart.test(body) && (streetStart < 0 || streetStart >= anchor)) {
    body = body.slice(anchor).trim();
  }
  return clean(body.replace(/\s+(?:please|pls|hai|है|कर दो|kar do|karna|வந்துட்டோம்)(?:\s+address)?$/iu, ""));
}

// Fill omissions while fields are still masked. A single cursor must restore
// house numbers in street/landmark order even if they came from different parsers.
export function reconcileAddress(model: AddressParts, local: AddressParts, masked: string, originals: string[]) {
  // A PIN-only reply cannot replace street, landmark or city with a model guess.
  if (local.pincode && clean(pinDigits(masked)) === local.pincode) return { pincode: local.pincode };
  const usable = (value?: string) => value && !containsMaskedToken(value.replaceAll("[HOUSE]", "")) ? value.trim() : "";
  let line1 = street(usable(model.line1), "field") || local.line1;
  let landmark = cleanLandmark(usable(model.landmark)) || local.landmark;
  // Prefer the explicit boundary in the message when a field swallowed
  // the other one or the model dropped a masked unit.
  if (local.line1 && local.landmark && (normalize(line1 ?? "").includes(normalize(local.landmark))
      || normalize(landmark ?? "").includes(normalize(local.line1))
      || (local.line1.includes("[HOUSE]") && !line1?.includes("[HOUSE]")))) {
    ({ line1, landmark } = local);
  }
  const city = clean(usable(model.city));
  const inMessage = city && masked.normalize("NFKC").toLowerCase().includes(city.normalize("NFKC").toLowerCase());
  const pin = pinDigits(model.pincode?.trim() ?? "");
  // Preserve the model's selection among multiple PINs if it actually
  // occurs in this turn. Otherwise use the parser's last correction.
  const suppliedPin = /^\d{6}$/.test(pin) && pinDigits(masked).match(/\b\d{6}\b/g)?.includes(pin);
  const pincode = suppliedPin ? pin : local.pincode;
  // Do not put an old field from the dialogue or a PIN correction into a
  // different field. Keep model-only details that the customer did supply.
  if (local.line1 || local.landmark || local.pincode) {
    const message = normalize(masked);
    const supplied = (value: string, other?: string) => !pinLabel.test(value)
      && message.includes(normalize(value)) && normalize(value) !== normalize(other ?? "");
    if (line1 && !local.line1 && !supplied(line1, local.landmark)) line1 = undefined;
    if (landmark && !local.landmark && !supplied(landmark, local.line1)) landmark = undefined;
  }
  const fields = {
    ...unmaskHouseSequence({ line1, landmark }, originals),
    city: inMessage ? city : local.city,
    pincode,
  };
  const parts: AddressParts = {};
  for (const key of ["line1", "landmark", "city", "pincode"] as const) {
    const value = fields[key];
    if (value && !containsMaskedToken(value)) parts[key] = value;
  }
  return parts;
}

// With a postposition ("school ke paas"), the landmark ends at the marker.
// A comma or street suffix separates it from the house and street.
function splitBeforeLandmark(value: string) {
  value = clean(value);
  let end = value.lastIndexOf(",") + 1;
  // Once a comma follows a complete street, a word like "Park" or
  // "Garden" in the landmark should not move that boundary.
  if (end && streetEnd.test(value.slice(0, end))) return [value.slice(0, end), value.slice(end)];
  if (unit.test(value) || /\p{Nd}/u.test(value) || /^(?:पहला|पहली|दूसरी|முதல்|இரண்டாவது|ಮೊದಲ|ಎರಡನೇ)\s/u.test(value)) {
    // Keep a numbered lane/sector and any following locality together.
    // A comma after the house alone need not mark the end of the street.
    const unitEnd = value.indexOf("[HOUSE]");
    if (unitEnd >= 0 && !end) end = unitEnd + "[HOUSE]".length;
    for (const match of value.matchAll(new RegExp(streetEnd.source, "giu"))) {
      const boundary = match.index + match[0].length;
      if (boundary > end && clean(value.slice(boundary))) end = boundary;
    }
  }
  return [value.slice(0, end), value.slice(end).replace(/^\s*(?:hai|है|வந்துட்டோம்)\s+/iu, "")];
}

interface AddressOptions {
  addressPhase: boolean;
  missing?: string[];
  scheduled: boolean;
}

function findPincode(digits: string, addressPhase: boolean) {
  const exact = [...digits.matchAll(/\b\d{6}\b/g)].at(-1);
  if (exact) return exact;
  if (addressPhase) {
    // A mistyped or spaced PIN should never become a replacement street.
    // Only infer these formats for a PIN label or a standalone reply.
    const reply = clean(digits);
    for (const match of digits.matchAll(/\b(?:\d{3}[ -]\d{3}|[a-z\d]{1,9})\b/gi)) {
      const token = match[0];
      if (!/^\d+$/.test(token) && token.replace(/\D/g, "").length < 4) continue;
      if (token === reply || pinLabel.test(digits.slice(0, match.index))) return match;
    }
  }
  return /\b\d{4,7}\b(?!-\d)/.exec(digits);
}

export function parseAddress(text: string, { addressPhase, missing, scheduled }: AddressOptions): AddressParts {
  const parts: AddressParts = {};
  const pin = findPincode(pinDigits(text), addressPhase);
  let body = text;
  if (pin) {
    const before = text.slice(0, pin.index);
    const labelled = pinLabel.test(before);
    if (pin[0].length === 6 || labelled || addressPhase || /,\s*$/.test(before)) {
      parts.pincode = pin[0];
      // Ignore PIN corrections and accompanying apologies as street candidates.
      body = clean(before.replace(pinLabel, ""));
      const after = clean(text.slice(pin.index + pin[0].length)).replace(/^(?:है |और )+/u, "");
      if (unit.test(after) || landmarkBefore.test(after) || landmarkAfter.test(after) || streetEnd.test(after)) {
        body = clean(body + " " + after);
      }
    }
  }
  // Require a label so names such as "City Hospital" remain landmarks.
  const city = /(?:\bcity|शहर|நகரம்|ನಗರ)\s*(?:is\b|है|:|=)\s*([^,;.!?।]+)/iu.exec(body);
  if (city) {
    parts.city = clean(city[1]);
    body = clean(body.replace(city[0], ""));
  }
  if (!body || (containsMaskedToken(body) && !unit.test(body))) return parts;

  const prefix = landmarkBefore.exec(body);
  const suffix = landmarkAfter.exec(body);
  let line = body;
  let landmark = "";
  if (prefix && (!suffix || prefix.index < suffix.index)) {
    line = body.slice(0, prefix.index);
    landmark = body.slice(prefix.index + prefix[0].length).replace(/^[\s:.,]*(?:is\s+)?/i, "");
  } else if (suffix) {
    [line, landmark] = splitBeforeLandmark(body.slice(0, suffix.index));
  }
  if (landmark) {
    parts.landmark = cleanLandmark(landmark);
  }

  const candidate = street(line, "message");
  if (!candidate || containsMaskedToken(candidate.replaceAll("[HOUSE]", ""))) return parts;
  const remaining = missing?.filter(field => field !== "pincode" || !parts.pincode);
  const freeForm = addressPhase && !scheduled && !parts.landmark && !addressChange.test(body)
    && remaining?.length === 1 && (!parts.pincode || missing?.length === 2);
  // A reply to "which landmark?" can itself have a street suffix (e.g. a
  // park). An explicit unit, street number or address edit still takes priority.
  const field = freeForm ? remaining[0] : undefined;
  if (unit.test(candidate) || (!scheduled && numberAtStart.test(candidate)) || (field !== "landmark" && streetEnd.test(candidate))) {
    parts.line1 = candidate;
  } else if (field === "line1" || field === "landmark") {
    const words = normalize(candidate);
    if (words.length >= 3 && !affirmative.test(words) && !negative.test(words) && !question.test(words)) {
      parts[field] = candidate;
    }
  }
  return parts;
}

// The ten pilot cities. In the pilot data each prefix belongs to one city.
const pilotCities: Record<string, string> = {
  "110": "Delhi", "226": "Lucknow", "302": "Jaipur", "400": "Mumbai", "411": "Pune",
  "500": "Hyderabad", "560": "Bengaluru", "600": "Chennai", "641": "Coimbatore", "800": "Patna",
};

export function cityForPincode(pincode?: string): string | undefined {
  return pincode ? pilotCities[pincode.slice(0, 3)] : undefined;
}
