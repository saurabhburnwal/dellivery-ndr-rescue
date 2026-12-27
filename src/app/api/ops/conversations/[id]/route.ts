import type { NextRequest } from "next/server";
import { getConversationDetail } from "@/lib/orchestrator";
import { ops, type IdContext } from "../../../_route";

export const runtime = "nodejs";

export async function GET(request: NextRequest, { params }: IdContext) {
  return ops(request, async () => getConversationDetail((await params).id));
}
