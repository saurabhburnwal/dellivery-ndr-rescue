import type { NextRequest } from "next/server";
import { closeChat } from "@/lib/orchestrator";
import { errorResponse, ops, type IdContext } from "../../../../_route";

export async function POST(request: NextRequest, { params }: IdContext) {
  return ops(request, async () => {
    const result = await closeChat((await params).id);
    return result ?? errorResponse(409, "Take over an open chat and wait for any current turn to finish.");
  });
}
