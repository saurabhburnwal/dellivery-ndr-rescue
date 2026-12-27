import { after, type NextRequest } from "next/server";
import { z } from "zod";
import { conversationStatus } from "@/lib/db/schema";
import { requestDeadline } from "@/lib/tms/client";
import { listConversations, tickIfDue } from "@/lib/orchestrator";
import { languageSchema, reasonCodeSchema } from "@/lib/tms/types";
import { ops, parse } from "../../_route";

export const runtime = "nodejs";
export const maxDuration = 120;

const filters = z.object({
  status: z.enum(conversationStatus.enumValues).optional(),
  reason: reasonCodeSchema.optional(),
  brand: z.string().optional(),
  lang: languageSchema.optional(),
  q: z.string().trim().optional(),
  page: z.coerce.number().int().positive().optional(),
});

export async function GET(request: NextRequest) {
  const deadline = requestDeadline();
  return ops(request, async () => {
    const query = Object.fromEntries([...request.nextUrl.searchParams].filter(([, value]) => value));
    const result = await listConversations(parse(filters, query));
    after(() => tickIfDue(deadline));
    return result;
  });
}
