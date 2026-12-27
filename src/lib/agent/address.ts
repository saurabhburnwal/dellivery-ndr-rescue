import {
  addressChange, affirmative, building, change, correctAddress, hasNegation, hedge, landmarkAfter, landmarkBefore,
  negative, normalize, numberedStreet, openingYes, originalAddress, question, streetEnd,
} from "./lexicon";
import { containsMaskedToken, houseNumber, unmaskHouseSequence } from "./pii";
import type { AgentState } from "./types";

type AddressParts = AgentState["collected"];
const bareUnit = /^(?:[\p{L}\p{M}]{1,3} )?[a-z]?-?\p{Nd}{1,5}[a-z]?(?:[/-][a-z\p{Nd}]+)*(?=[,\s]|$)/iu;

// A sector or a numbered street cannot identify the customer's door.
function hasDestination(line: string) {
  // In "7 Main Road" the number belongs to the house. An ordinal such
  // as "7th Main Road" belongs to the street and fails the bare-unit test.
  const first = bareUnit.exec(line);
  if (first && /^\s+(?:main|cross|मेन|மெயின்|ಮೇನ್)\s+(?:road|street|rd|रोड|சாலை|தெரு|ರಸ್ತೆ)/iu.test(line.slice(first[0].length))) return true;
  const rest = line.replace(numberedStreet, " ").trim();
  // The delivery desk needs a house number. A building name alone is not enough.
  return houseNumber.test(rest) || bareUnit.test(rest);
}

export function missingFields(parts: AddressParts) {
  const missing: ("line1" | "house" | "landmark" | "pincode")[] = [];
  if (!parts.line1) missing.push("line1");
  else if (!hasDestination(parts.line1)) missing.push("house");
  if (!parts.landmark) missing.push("landmark");
  if (!parts.pincode) missing.push("pincode");
  return missing;
}

// Towers and blocks can have their own numbers, separate from the door.
function door(line: string) {
  const labels = line.matchAll(new RegExp(houseNumber, "giu"));
  for (const match of labels) {
    if (!/^(?:tower|block)\b/i.test(match[0])) return match[0];
  }
  return bareUnit.exec(line)?.[0];
}

const doorId = /(?<![\p{L}\p{M}\p{Nd}])[a-z]?-?\p{Nd}{1,5}[a-z]?(?:[/-][a-z\p{Nd}]+)*(?![\p{L}\p{M}\p{Nd}])/iu;

// A read-back can be confirmed by repeating just one part of the street.
export function streetParts(line: string) {
  const unit = door(line) ?? "";
  const number = doorId.exec(unit)?.[0] ?? "";
  const parts = [line, ...line.split(","), unit, number];
  for (const section of line.replace(unit, "").split(",")) {
    const end = building.exec(section);
    if (end) {
      const boundary = end.index + end[0].length;
      parts.push(section.slice(0, boundary), section.slice(boundary));
    }
    parts.push(section);
  }
  return [...new Set(parts.map(normalize).filter(Boolean))].sort((a, b) => b.length - a.length);
}

// In either "12, not 13" or "13 was wrong, use 12", compare with the
// old door instead of guessing that the last number is the right one.
export function doorReply(raw: string, line: string, incoming: AddressParts) {
  const old = doorId.exec(door(line) ?? "")?.[0];
  if (!old || incoming.landmark || incoming.city || incoming.pincode || streetEnd.test(raw.replace(houseNumber, ""))
      || landmarkBefore.test(raw) || landmarkAfter.test(raw) || pinLabel.test(raw)) return;
  const ids = raw.match(new RegExp(doorId, "giu")) ?? [];
  if (!ids.length || ids.length > 2) return;
  const different = ids.filter(id => normalize(id) !== normalize(old));
  if (!different.length) return line;
  if (different.length !== 1 || /[?？]|\b(?:or|maybe|perhaps|hours?|minutes?|rupees|rs)\b/iu.test(raw)) return line;
  if (ids.length === 2 && /\bnot\s+/iu.test(raw)) {
    const rejected = doorId.exec(raw.split(/\bnot\s+/iu)[1])?.[0];
    if (rejected === different[0]) return line;
  }
  return different[0];
}

// A unit-only correction replaces the old unit, not the street following it.
export function mergeStreet(previous: string | undefined, incoming: string) {
  const line = incoming.replace(/\s+(?:is|hai|should be)\s+(?=[a-z]?-?\p{Nd})/iu, " ");
  if (!previous) return line;
  const unit = door(line);
  const old = door(previous);
  // Replacing a single named building or road keeps the other components.
  if (!unit && old && !line.includes(",") && streetEnd.test(line)) {
    const parts = previous.split(",");
    const index = parts.findIndex(part => streetEnd.test(part) && building.test(part) === building.test(line));
    if (index >= 0) {
      const label = door(parts[index].trim());
      parts[index] = label ? label + " " + line : line;
      return parts.map(clean).join(", ");
    }
  }
  // A building and a unit can arrive in separate turns, in either order.
  if (!unit && old === previous && streetEnd.test(line)) return previous + " " + line;
  if (!unit) return line;
  if (unit !== line) {
    if (!old && building.test(previous) && !building.test(line)) return previous + ", " + line;
    return line;
  }
  if (!old || !hasDestination(previous)) return line + " " + previous;
  const number = unit.replace(/^.*?\s+(?=[a-z]?-?\p{Nd})/iu, "");
  const replacement = old.replace(/[a-z]?-?\p{Nd}.*$/iu, number);
  return previous.replace(old, replacement);
}

// During collection "the address is correct" refers to the saved address.
// Once a replacement is read back it can instead confirm that replacement.
export function keepsOriginalAddress(raw: string, collecting: boolean) {
  const text = normalize(raw);
  if (!originalAddress.test(text) && !(collecting && correctAddress.test(text))) return false;
  return !hasNegation(text) && !addressChange.test(text) && !change.test(text)
    && !hedge.test(text.replace(/\binstead$/, "")) && !/[?？]/.test(raw);
}

const unit = /\[HOUSE(?:_\d+)?\]|\b(?:flat|house|door|plot|office|room|kiosk|shop|unit|no\.?)\s*#?\s*[a-z]?\d/iu;
const lateDoor = new RegExp("^(?:\\[HOUSE(?:_\\d+)?\\]|" + houseNumber.source + ")$", "iu");
const pinLabel = /(?:\bpin(?:\s*code)?|पिन(?:\s*(?:कोड|नंबर))?|பின்(?:கோடு)?|ಪಿನ್(?:‌?\s*ಕೋಡ್)?)\s*(?:is|hai|है)?[\s:=-]*$/iu;

export function pinDigits(value: string) {
  return value.replace(/[०-९௦-௯೦-೯]/gu, digit => {
    const zero = digit >= "೦" ? "೦" : digit >= "௦" ? "௦" : "०";
    return String(digit.charCodeAt(0) - zero.charCodeAt(0));
  });
}

export function normalizedPins(text: string) {
  return pinDigits(text).replace(/\b(\d{3})[ -](\d{3})\b/g, "$1$2");
}

function clean(value: string) {
  return value.replace(/^[\s,.:;।-]+|[\s,.:;।-]+$/g, "").replace(/\s+/g, " ");
}

const oldCityNames: Record<string, string> = {
  bangalore: "bengaluru", bombay: "mumbai", madras: "chennai", calcutta: "kolkata", poona: "pune", gurgaon: "gurugram",
};
function modernCity(name: string) {
  const city = normalize(name);
  return oldCityNames[city] ?? city;
}

// A city may be a separate field or part of a name like "Hotel Pune".
export function withoutCitySuffix(value: string, city: string) {
  const comma = value.lastIndexOf(",");
  return comma >= 0 && modernCity(value.slice(comma + 1)) === modernCity(city)
    ? clean(value.slice(0, comma)) : value;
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

function withoutIntroduction(value: string) {
  let body = clean(value);
  // Delivery history can itself mention a street. Start at the explicit
  // introduction to the new address, before looking for position markers.
  body = body.replace(/^.*?[,;.!।]\s*(?=(?:(?:please|kindly|pls)\s+)?(?:update|change|use|new address|my address|address is|building is|it is|it's|नया पता|सही पता|புதிய முகவரி|ಹೊಸ ವಿಳಾಸ)\s)/iu, "");
  while (openingYes.test(body)) body = clean(body.replace(openingYes, ""));
  body = body.replace(/^(?:(?:no|sorry|my bad|actually|wait|oops|forgot to add|maaf karna|माफ़ करना|सॉरी|மன்னிக்கவும்|ಕ್ಷಮಿಸಿ)[,.\s]+)+/iu, "")
    .replace(/^(?:(?:the|my) )?building(?: name)? is\s+/i, "")
    .replace(/^(?:please |pls |kindly )?(?:use|make it|change (?:it )?to|update|change|note|deliver to|it is|it's)\s+/i, "")
    .replace(hindiAddressLead, "")
    .replace(/^(?:(?:my|mera|என்|ನನ್ನ)\s+)?(?:(?:new|full|correct|naya|nayaa|புது|புதிய|ಹೊಸ)\s+)?(?:address|pata|முகவரி|அட்ரஸ்|ವಿಳಾಸ|ಅಡ್ರೆಸ್)(?:\s+(?:is|hai|to|note k(?:a)?ro|likh lo|update k(?:a)?ro))?(?=[\s:.,-]|$)/iu, "");
  return clean(body);
}

function street(value: string, source: "message" | "field") {
  let body = withoutPosition(withoutIntroduction(value));

  // A message can contain a long explanation before the street. In an
  // isolated model field the words before a number can be the unit label.
  const anchor = body.search(/\[HOUSE(?:_\d+)?\]|\b(?:kiosk|room|shop|office|unit)\s+\d|(?:^|\s)[a-z]?\d{1,4}[a-z]?(?=[,\s]|$)/i);
  const streetStart = body.search(streetEnd);
  if (source === "message" && anchor > 0 && !bareUnit.test(body) && !body.slice(0, anchor).includes(",")
      && (streetStart < 0 || streetStart >= anchor)) {
    body = body.slice(anchor).trim();
  }
  return clean(body.replace(/\s+(?:please|pls|instead|hai|है|कर दो|kar do|karna|வந்துட்டோம்)(?:\s+address)?$/iu, ""));
}

// Fill omissions while fields are still masked.
export function reconcileAddress(model: AddressParts, local: AddressParts, masked: string, originals: string[]) {
  // A PIN-only reply cannot replace street, landmark or city with a model guess.
  if (local.pincode && clean(normalizedPins(masked)) === local.pincode) return { pincode: local.pincode };
  const usable = (value?: string) => value && !containsMaskedToken(value.replace(/\[HOUSE(?:_\d+)?\]/g, "")) ? value.trim() : "";
  // When a position marker already separates street and landmark, keep
  // both complete fields. The model can still split an unlabelled list.
  const complete = local.line1 && local.landmark;
  const suggestedLine = street(usable(model.line1), "field");
  const shortened = local.line1 && (unit.test(local.line1) && !unit.test(suggestedLine)
    || building.test(local.line1) && !building.test(suggestedLine));
  let line1 = complete || shortened ? local.line1 : suggestedLine || local.line1;
  let landmark = complete ? local.landmark : cleanLandmark(usable(model.landmark)) || local.landmark;
  const city = clean(usable(model.city));
  const inMessage = city && masked.normalize("NFKC").toLowerCase().includes(city.normalize("NFKC").toLowerCase());
  const pin = normalizedPins(model.pincode?.trim() ?? "");
  // Preserve the model's selection among multiple PINs if it actually
  // occurs in this turn. Otherwise use the parser's last correction.
  const suppliedPin = /^\d{6}$/.test(pin) && normalizedPins(masked).match(/\b\d{6}\b/g)?.includes(pin);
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
  if (end && streetEnd.test(value.slice(0, end)) && !unit.test(value.slice(end))) {
    return [value.slice(0, end), value.slice(end)];
  }
  if (unit.test(value) || building.test(value) || /\p{Nd}/u.test(value)
      || /\b(?:road|street|rd|lane|gali|marg)\b|रोड|मार्ग|गली|தெரு|சாலை|ರಸ್ತೆ/iu.test(value)
      || /^(?:पहला|पहली|दूसरी|முதல்|இரண்டாவது|ಮೊದಲ|ಎರಡನೇ)\s/u.test(value)) {
    // Keep a numbered lane/sector and any following locality together.
    // A comma after the house alone need not mark the end of the street.
    for (const match of value.matchAll(new RegExp(unit, "giu"))) {
      end = Math.max(end, match.index + match[0].length);
    }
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
  const exact = [...digits.matchAll(/\b\d{3}[ -]?\d{3}\b/g)].at(-1);
  if (exact) return exact;
  if (addressPhase) {
    // A mistyped PIN should never become a replacement street.
    // Only infer these formats for a PIN label or a standalone reply.
    const reply = clean(digits);
    for (const match of digits.matchAll(/\b[a-z\d]{1,9}\b/gi)) {
      const token = match[0];
      if (!/^\d+$/.test(token) && token.replace(/\D/g, "").length < 4) continue;
      if ((token === reply && token.length >= 4) || pinLabel.test(digits.slice(0, match.index))) return match;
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
    const code = normalizedPins(pin[0]);
    if (code.length === 6 || labelled || addressPhase || /,\s*$/.test(before)) {
      parts.pincode = code;
      // Ignore PIN corrections and accompanying apologies as street candidates.
      body = clean(before.replace(pinLabel, ""));
      const after = clean(text.slice(pin.index + pin[0].length)).replace(/^(?:है |और )+/u, "");
      if (unit.test(after) || landmarkBefore.test(after) || landmarkAfter.test(after) || streetEnd.test(after)) {
        body = clean(body + " " + after);
      } else if (!cityForPincode(code) && /^,\s*[\p{L}\p{M} ]+$/u.test(text.slice(pin.index + pin[0].length))) {
        parts.city = after;
      }
    }
  }
  // An unlabelled city can follow the landmark as a separate comma field.
  const city = /(?:\bcity|शहर|நகரம்|ನಗರ)\s*(?:is\b|है|:|=)\s*([^,;.!?।]+)/iu.exec(body);
  if (city) {
    parts.city = clean(city[1]);
    body = clean(body.replace(city[0], ""));
  } else if (pin && body.includes(",")) {
    const split = body.lastIndexOf(",");
    const start = body.slice(0, split);
    const tail = clean(body.slice(split + 1));
    if (!cityForPincode(parts.pincode) && (landmarkBefore.test(start) || landmarkAfter.test(start)) && /^[\p{L}\p{M} ]+$/u.test(tail)
        && !streetEnd.test(tail) && !landmarkAfter.test(tail)) {
      parts.city = tail;
      body = start;
    }
  }
  // Contact details can precede a bare house number, or follow a landmark.
  body = clean(body.replace(/^(?:(?:hi|hello|i am|my name is|this is)[ ,]+)*\[NAME\](?:\s+(?:here|speaking))?[.,\s]*/iu, "")
    .replace(/[,;]\s*(?:call|phone|email|mobile)?\s*\[(?:EMAIL|PHONE)\].*$/iu, ""));
  if (!body || (containsMaskedToken(body) && !unit.test(body))) return parts;

  body = withoutIntroduction(body);
  const prefix = landmarkBefore.exec(body);
  const suffix = landmarkAfter.exec(body);
  let line = body;
  let landmark = "";
  if (prefix && (!suffix || prefix.index < suffix.index)) {
    line = body.slice(0, prefix.index);
    landmark = body.slice(prefix.index + prefix[0].length).replace(/^[\s:.,]*(?:is\s+)?/i, "");
    // "Behind the mall, next to the chemist on Lake Road, Flat 4".
    // Keep consecutive directions together and move the road into line1.
    let boundary = landmark.indexOf(",");
    while (boundary >= 0 && positionStart.test(clean(landmark.slice(boundary + 1)))) {
      boundary = landmark.indexOf(",", boundary + 1);
    }
    const road = /\s+on\s+(?=[^,]+\b(?:road|rd|lane|street|marg)\b)/iu.exec(landmark);
    if (road && (boundary < 0 || road.index < boundary)) boundary = road.index;
    if (boundary < 0) boundary = landmark.search(unit);
    if (!street(line, "message") && boundary > 0) {
      line = clean(landmark.slice(boundary)).replace(/^on\s+/i, "");
      landmark = landmark.slice(0, boundary);
    }
  } else if (suffix) {
    const before = body.slice(0, suffix.index);
    const after = clean(body.slice(suffix.index + suffix[0].length));
    if (unit.test(after) || streetEnd.test(after) || bareUnit.test(after)) {
      line = after;
      landmark = before;
    } else {
      [line, landmark] = splitBeforeLandmark(before);
    }
  } else {
    // An unlabelled final landmark, e.g. "Rose Towers, Park Rd, Metro Station".
    const last = body.lastIndexOf(",");
    if (last > 0 && streetEnd.test(body.slice(0, last))
        && /(?:\bstation|\bbus stop|स्टेशन|बस स्टॉप|நிலையம்|பேருந்து நிறுத்தம்|ನಿಲ್ದಾಣ|ಬಸ್ ಸ್ಟಾಪ್)$/iu.test(body)) {
      line = body.slice(0, last);
      landmark = body.slice(last + 1);
    }
  }
  // "Kaveri Nest, near the school, flat 4" gives the door after the landmark.
  const late = /^(.*\p{L}.*?),\s*([^,]*\p{Nd}[^,]*|\[HOUSE[^,]*)(,[\p{L}\p{M} ]+)?$/iu.exec(clean(landmark));
  if (late && lateDoor.test(late[2]) && clean(line) && !unit.test(line) && !hasDestination(clean(line))) {
    line = late[2] + " " + clean(withoutIntroduction(line));
    landmark = late[1] + (late[3] ?? "");
  }
  if (landmark) {
    parts.landmark = cleanLandmark(landmark);
  }

  const candidate = street(line, "message");
  if (!candidate || containsMaskedToken(candidate.replace(/\[HOUSE(?:_\d+)?\]/g, ""))) return parts;
  const remaining = missing?.filter(field => field !== "pincode" || !parts.pincode);
  const freeForm = addressPhase && !scheduled && !parts.landmark && !addressChange.test(body)
    && remaining?.length === 1 && (!parts.pincode || missing?.length === 2);
  // A reply to "which landmark?" can itself have a street suffix (e.g. a
  // park). An explicit unit, street number or address edit still takes priority.
  const field = freeForm ? remaining[0] : undefined;
  if (unit.test(candidate) || (!scheduled && bareUnit.test(candidate)) || (field !== "landmark" && streetEnd.test(candidate))) {
    parts.line1 = candidate;
  } else if (field === "line1" || field === "landmark") {
    const words = normalize(candidate);
    if (words.length >= 3 && !affirmative.test(words) && !negative.test(words) && !question.test(words)) {
      parts[field] = candidate;
    }
  }
  return parts;
}

// Prefixes can span several cities. Keep only known individual PINs.
const pilotCities: Record<string, string> = {
  "110001": "Delhi", "110016": "Delhi", "110019": "Delhi", "226010": "Lucknow", "302001": "Jaipur",
  "400001": "Mumbai", "400013": "Mumbai", "400021": "Mumbai", "400601": "Thane",
  "411001": "Pune", "411021": "Pune", "500021": "Hyderabad", "500032": "Hyderabad",
  "560001": "Bengaluru", "560034": "Bengaluru", "560038": "Bengaluru", "560071": "Bengaluru",
  "600001": "Chennai", "600020": "Chennai", "600040": "Chennai", "641012": "Coimbatore", "800012": "Patna",
};

export function cityForPincode(pincode?: string): string | undefined {
  return pincode ? pilotCities[pincode] : undefined;
}
