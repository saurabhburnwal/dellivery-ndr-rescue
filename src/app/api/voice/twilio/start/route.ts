import type { NextRequest } from "next/server";
import { z } from "zod";
import { conversationIdSchema } from "@/lib/voice/http";
import { dialDemo } from "@/lib/voice/twilio-http";
import { ops, readBody } from "../../../_route";

export const runtime = "nodejs";
export const maxDuration = 120;

export async function POST(request: NextRequest) {
  return ops(request, async () => {
    const { conversationId } = await readBody(request, z.object({ conversationId: conversationIdSchema }));
    return dialDemo(request, conversationId);
  });
}
