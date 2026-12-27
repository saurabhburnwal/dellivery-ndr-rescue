import { pinDigits } from "@/lib/agent/address";
import { maskPIIWithMap } from "@/lib/agent/pii";
import { hasAddressDetails } from "@/lib/privacy";
import { serveVoice } from "@/lib/voice/http";
import { readTtsToken, ttsInput, type TtsInput } from "@/lib/voice/tts-url";

export const runtime = "nodejs";
export const maxDuration = 120;

const checkChat = {
  en: "Please check the details in your chat.",
  hinglish: "Please chat mein details check karein.",
  hi: "कृपया चैट में जानकारी देखें।",
  ta: "விவரங்களை அரட்டையில் சரிபார்க்கவும்.",
  kn: "ದಯವಿಟ್ಟು ಚಾಟ್‌ನಲ್ಲಿ ವಿವರಗಳನ್ನು ಪರಿಶೀಲಿಸಿ.",
};

async function speak({ text, lang, conversationId }: TtsInput, twilio: boolean): Promise<Response> {
  const { found, houseOriginals } = maskPIIWithMap(pinDigits(text));
  // A prompt asking for a street or landmark contains no customer details.
  const address = houseOriginals.some(unit => /\p{L}/u.test(unit))
    || (hasAddressDetails(text) && /\p{Nd}{2}/u.test(text));
  if (address || found.includes("phone") || found.includes("email")) {
    if (!twilio) return Response.json({ fallback: "browser" }, { status: 503 });
    text = checkChat[lang];
  }
  return serveVoice(conversationId, "tts", [...text].length, async ({ synthesize }) => {
    const { audio, mime } = await synthesize(text, lang);
    return new Response(new Uint8Array(audio), {
      headers: { "Content-Type": mime, "Cache-Control": "private, no-store" },
    });
  });
}

export async function GET(req: Request): Promise<Response> {
  const query = new URL(req.url).searchParams;
  const input = query.size === 1 && readTtsToken(query.get("t"));
  if (!input) return Response.json({ error: "Invalid signature" }, { status: 403 });
  return speak(input, true);
}

export async function POST(req: Request): Promise<Response> {
  const input = ttsInput.safeParse(await req.json().catch(() => null));
  if (!input.success) return Response.json({ error: "Invalid TTS request" }, { status: 400 });
  return speak(input.data, false);
}
