import type { NextRequest } from "next/server";
import { z } from "zod";
import { getEnv } from "@/lib/env";
import { startDemoNdr } from "@/lib/orchestrator";
import { requestDeadline } from "@/lib/tms/client";
import { languageSchema, reasonCodeSchema } from "@/lib/tms/types";
import { ops, readBody } from "../../_route";

export const runtime = "nodejs";
export const maxDuration = 120;

const demo = z.object({ reason_code: reasonCodeSchema, language: languageSchema });

export async function POST(request: NextRequest) {
  const deadline = requestDeadline();
  return ops(request, async () => {
    const { conversationId, token } = await startDemoNdr(await readBody(request, demo), deadline);
    const chatUrl = new URL(`/c/${token}`, getEnv().PUBLIC_BASE_URL ?? request.url).href;
    return { conversationId, chatUrl };
  });
}
