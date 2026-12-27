import { requestDeadline } from "@/lib/tms/client";
import { z } from "zod";
import { getEnv } from "@/lib/env";
import { startConversation } from "@/lib/orchestrator";
import { api, awb, errorResponse, readBody } from "../../_route";

export const runtime = "nodejs";
export const maxDuration = 120;

const body = z.object({ awb, tms_api_key: z.string().trim().min(1) });

export async function POST(request: Request) {
  if (!getEnv().EVAL_HOOKS_ENABLED) return errorResponse(404, "Not found");
  const deadline = requestDeadline();
  return api(async () => {
    const { awb, tms_api_key } = await readBody(request, body);
    const { conversationId, messages } = await startConversation({ awb, tmsApiKey: tms_api_key, channel: "eval" }, deadline);
    return { conversation_id: conversationId, messages };
  });
}
