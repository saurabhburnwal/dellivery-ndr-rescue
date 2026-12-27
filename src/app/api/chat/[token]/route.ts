import { after } from "next/server";
import { z } from "zod";
import { getChat, handleChatMessage, tickIfDue } from "@/lib/orchestrator";
import { requestDeadline } from "@/lib/tms/client";
import { api, messageBody, readBody } from "../../_route";

export const runtime = "nodejs";
export const maxDuration = 120;

type Context = { params: Promise<{ token: string }> };
const body = messageBody.extend({
  channel: z.enum(["web", "voice"]).optional(),
  pendingId: z.string().min(1).optional(),
  clientId: z.uuid().optional(),
});

export async function GET(_request: Request, { params }: Context) {
  const deadline = requestDeadline();
  return api(async () => {
    const chat = await getChat((await params).token);
    after(() => tickIfDue(deadline));
    return chat;
  });
}

export async function POST(request: Request, { params }: Context) {
  const deadline = requestDeadline();
  return api(async () => {
    const { text, channel, pendingId, clientId } = await readBody(request, body);
    return handleChatMessage((await params).token, text, channel, deadline, { pendingId, clientId });
  });
}
