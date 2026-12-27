import { serveVoice } from "@/lib/voice/http";
import { readTtsToken, ttsInput, type TtsInput } from "@/lib/voice/tts-url";

export const runtime = "nodejs";
export const maxDuration = 120;

function speak({ text, lang, conversationId }: TtsInput): Promise<Response> {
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
  return speak(input);
}

export async function POST(req: Request): Promise<Response> {
  const input = ttsInput.safeParse(await req.json().catch(() => null));
  if (!input.success) return Response.json({ error: "Invalid TTS request" }, { status: 400 });
  return speak(input.data);
}
