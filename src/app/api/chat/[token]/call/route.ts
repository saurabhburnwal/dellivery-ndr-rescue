import { z } from "zod";
import { handleChatCall } from "@/lib/orchestrator";
import { api, readBody } from "../../../_route";

export const runtime = "nodejs";
const body = z.object({ action: z.enum(["start", "accept", "decline", "end"]) });

export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  return api(async () => {
    const { action } = await readBody(request, body);
    return handleChatCall((await params).token, action);
  });
}
