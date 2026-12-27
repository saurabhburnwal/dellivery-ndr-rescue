import type { NextRequest } from "next/server";
import { z } from "zod";
import { conversationStatus } from "@/lib/db/schema";
import { listConversations } from "@/lib/orchestrator";
import { languageSchema, reasonCodeSchema } from "@/lib/tms/types";
import { ops, parse } from "../../_route";

export const runtime = "nodejs";

const filters = z.object({
  status: z.enum(conversationStatus.enumValues).optional(),
  reason: reasonCodeSchema.optional(),
  brand: z.string().optional(),
  lang: languageSchema.optional(),
  q: z.string().trim().optional(),
});

export async function GET(request: NextRequest) {
  return ops(request, async () => {
    const query = Object.fromEntries([...request.nextUrl.searchParams].filter(([, value]) => value));
    return { conversations: await listConversations(parse(filters, query)) };
  });
}
