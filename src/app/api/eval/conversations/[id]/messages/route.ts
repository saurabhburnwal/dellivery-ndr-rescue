import { requestDeadline } from "@/lib/tms/client";
import { getEnv } from "@/lib/env";
import { handleCustomerMessage } from "@/lib/orchestrator";
import { api, errorResponse, messageBody, readBody, type IdContext } from "../../../../_route";

export const runtime = "nodejs";
export const maxDuration = 120;

export async function POST(request: Request, { params }: IdContext) {
  if (!getEnv().EVAL_HOOKS_ENABLED) return errorResponse(404, "Not found");
  const deadline = requestDeadline();
  return api(async () => {
    const { id } = await params;
    const { text } = await readBody(request, messageBody);
    const { messages } = await handleCustomerMessage({ conversationId: id, text, channel: "eval" }, deadline);
    return { messages };
  });
}
