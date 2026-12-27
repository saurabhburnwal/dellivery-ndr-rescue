import { getChat, handleChatMessage } from "@/lib/orchestrator";
import { api, messageBody, readBody } from "../../_route";

export const runtime = "nodejs";
export const maxDuration = 120;

type Context = { params: Promise<{ token: string }> };

export async function GET(_request: Request, { params }: Context) {
  return api(async () => getChat((await params).token));
}

export async function POST(request: Request, { params }: Context) {
  return api(async () => {
    const { text } = await readBody(request, messageBody);
    return handleChatMessage((await params).token, text);
  });
}
