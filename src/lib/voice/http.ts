import { z } from "zod";
import { checkBudget, recordSpeechCost, voiceAvailable } from "./budget";
import { createSarvamClient, VoiceUnavailableError } from "./sarvam";

export const conversationIdSchema = z.string().regex(/\S/);
class BudgetExceededError extends Error {}

export async function serveVoice(
  conversationId: string,
  kind: "stt" | "tts",
  amount: number,
  run: (client: ReturnType<typeof createSarvamClient>) => Promise<Response>,
): Promise<Response> {
  const client = createSarvamClient(async () => {
    if (!await checkBudget(conversationId, kind, amount)) throw new BudgetExceededError();
  });
  try {
    if (!await voiceAvailable(conversationId)) {
      return Response.json({ error: "Conversation unavailable" }, { status: 404 });
    }
    const response = await run(client);
    await recordSpeechCost(conversationId, kind, amount);
    return response;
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
