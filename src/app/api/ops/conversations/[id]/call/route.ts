import type { NextRequest } from "next/server";
import { z } from "zod";
import { browserCall } from "@/lib/voice/calls";
import { dialDemo } from "@/lib/voice/twilio-http";
import { errorResponse, ops, readBody, type IdContext } from "../../../../_route";

export const runtime = "nodejs";
export const maxDuration = 120;

export async function POST(request: NextRequest, { params }: IdContext) {
  return ops(request, async () => {
    const { kind } = await readBody(request, z.object({ kind: z.enum(["browser", "twilio"]) }));
    const { id } = await params;
    if (kind === "twilio") return dialDemo(request, id);
    const result = await browserCall(id, "ring");
    return result.incomingCall ? result : errorResponse(409, "Conversation unavailable for a browser call.");
  });
}
