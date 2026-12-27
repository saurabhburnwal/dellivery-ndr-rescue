import { z } from "zod";
import { conversationIdSchema, serveVoice } from "@/lib/voice/http";
import { verifyTtsSignature, type TtsInput } from "@/lib/voice/tts-url";

export const runtime = "nodejs";
export const maxDuration = 120;

const inputSchema = z.object({
  text: z.string().regex(/\S/),
  lang: z.enum(["en", "hinglish", "hi", "ta", "kn"]),
  conversationId: conversationIdSchema,
});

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
  const input = inputSchema.safeParse({
    text: query.get("text"),
    lang: query.get("lang"),
    conversationId: query.get("c"),
  });
  if (!input.success) return Response.json({ error: "Invalid TTS request" }, { status: 400 });
  if (!verifyTtsSignature(input.data, query.get("sig"))) {
    return Response.json({ error: "Invalid signature" }, { status: 403 });
  }
  return speak(input.data);
}

export async function POST(req: Request): Promise<Response> {
  const input = inputSchema.safeParse(await req.json().catch(() => null));
  if (!input.success) return Response.json({ error: "Invalid TTS request" }, { status: 400 });
  return speak(input.data);
}
