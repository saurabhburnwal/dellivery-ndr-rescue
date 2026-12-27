import { z } from "zod";
import { maxAudioBytes, maxClipSeconds, sttSeconds } from "@/lib/voice/budget";
import { conversationIdSchema, serveVoice } from "@/lib/voice/http";

export const runtime = "nodejs";
export const maxDuration = 120;

const inputSchema = z.object({
  audio: z.instanceof(Blob).refine((file) => file.size > 0),
  conversationId: conversationIdSchema,
});

export async function POST(req: Request): Promise<Response> {
  // Reject a large multipart body before buffering it, allowing for form headers.
  if (Number(req.headers.get("content-length")) > maxAudioBytes + 16_384) {
    return Response.json({ error: "Audio exceeds 1.5 MB" }, { status: 413 });
  }
  const form = await req.formData().catch(() => null);
  const input = inputSchema.safeParse({
    audio: form?.get("audio"),
    conversationId: form?.get("conversationId"),
  });
  if (!input.success) return Response.json({ error: "Invalid STT request" }, { status: 400 });

  const { audio, conversationId } = input.data;
  if (audio.size > maxAudioBytes) return Response.json({ error: "Audio exceeds 1.5 MB" }, { status: 413 });
  const seconds = await sttSeconds(audio);
  if (seconds <= 0 || seconds > maxClipSeconds) {
    return Response.json({ error: "Expected up to 30 seconds of audio" }, { status: 400 });
  }
  return serveVoice(conversationId, "stt", seconds, async ({ transcribe }) => {
    const { text, lang } = await transcribe(audio);
    return Response.json({ text, lang }, { headers: { "Cache-Control": "no-store" } });
  });
}
