import type { NextRequest } from "next/server";
import { sendOpsMessage } from "@/lib/orchestrator";
import { messageBody, ops, readBody, type IdContext } from "../../../../_route";

export const runtime = "nodejs";

export async function POST(request: NextRequest, { params }: IdContext) {
  return ops(request, async () => {
    const { text } = await readBody(request, messageBody);
    return sendOpsMessage((await params).id, text);
  });
}
