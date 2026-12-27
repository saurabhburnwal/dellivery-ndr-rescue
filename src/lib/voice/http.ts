import { z } from "zod";
import { checkBudget, recordSpeechCost, voiceConversation } from "./budget";
import { beforeDeadline, requestTimeoutMs, type SpeechClient } from "./provider";
import { createSpeechClient, VoiceUnavailableError } from "./speech";

export const conversationIdSchema = z.string().regex(/\S/);
class BudgetExceededError extends Error {}

export async function serveVoice(
  conversationId: string,
  kind: "stt" | "tts",
  amount: number,
  run: (client: SpeechClient) => Promise<Response>,
): Promise<Response> {
  try {
    const deadline = Date.now() + requestTimeoutMs;
    const conversation = await beforeDeadline(deadline, () => voiceConversation(conversationId));
    if (!conversation) {
      return Response.json({ error: "Conversation unavailable" }, { status: 404 });
    }
    return await run(createSpeechClient({
      deadline,
      // Let the provider detect the language, since a customer may answer in
      // another one. Hinglish needs the hint to stay in Latin letters.
      lang: conversation.lang === "hinglish" ? "hinglish" : undefined,
      async reserve() {
        if (!await checkBudget(conversationId, kind, amount)) throw new BudgetExceededError();
      },
      record: provider => recordSpeechCost(conversationId, kind, amount, provider),
    }));
  } catch (error) {
    if (error instanceof BudgetExceededError) {
      return Response.json({ error: "Voice budget exhausted", fallback: "browser" }, { status: 429 });
    }
    if (error instanceof VoiceUnavailableError) {
      return Response.json({ fallback: "browser" }, { status: 503 });
    }
    return Response.json({ error: "Voice request failed" }, { status: 502 });
  }
}
