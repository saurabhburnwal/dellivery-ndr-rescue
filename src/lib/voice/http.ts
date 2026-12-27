import { z } from "zod";
import { checkBudget } from "./budget";
import { createSarvamClient, VoiceUnavailableError } from "./sarvam";

export const conversationIdSchema = z.string().regex(/\S/);
class BudgetExceededError extends Error {}

export async function serveVoice(
  conversationId: string,
  kind: "stt" | "tts",
  amount: number,
  run: (client: ReturnType<typeof createSarvamClient>) => Promise<Response>,
): Promise<Response> {
  const client = createSarvamClient(() => {
    if (!checkBudget(conversationId, kind, amount)) throw new BudgetExceededError();
  });
  try {
    return await run(client);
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
