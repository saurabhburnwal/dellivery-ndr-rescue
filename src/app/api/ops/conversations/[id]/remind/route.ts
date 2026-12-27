import type { NextRequest } from "next/server";
import { sendReminderIfDue } from "@/lib/orchestrator";
import { ops, type IdContext } from "../../../../_route";

export const runtime = "nodejs";

export async function POST(request: NextRequest, { params }: IdContext) {
  return ops(request, async () => ({
    sent: await sendReminderIfDue((await params).id, new Date(), true),
  }));
}
