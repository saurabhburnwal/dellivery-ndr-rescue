import { getEnv } from "@/lib/env";
import { handleCustomerMessage } from "@/lib/orchestrator";
import { api, errorResponse, messageBody, readBody, type IdContext } from "../../../../_route";

export const runtime = "nodejs";
export const maxDuration = 120;

export async function POST(request: Request, { params }: IdContext) {
  if (!getEnv().EVAL_HOOKS_ENABLED) return errorResponse(404, "Not found");
  return api(async () => {
    const { id } = await params;
    const { text } = await readBody(request, messageBody);
    return handleCustomerMessage({ conversationId: id, text, channel: "eval" });
  });
}
