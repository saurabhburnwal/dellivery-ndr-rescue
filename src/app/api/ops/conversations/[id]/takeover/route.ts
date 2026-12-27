import type { NextRequest } from "next/server";
import { z } from "zod";
import { setTakeover } from "@/lib/orchestrator";
import { ops, readBody, type IdContext } from "../../../../_route";

export const runtime = "nodejs";

export async function POST(request: NextRequest, { params }: IdContext) {
  return ops(request, async () => {
    const { on } = await readBody(request, z.object({ on: z.boolean() }));
    return setTakeover((await params).id, on);
  });
}
