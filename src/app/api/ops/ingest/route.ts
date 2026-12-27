import type { NextRequest } from "next/server";
import { ingestOpenNdrs } from "@/lib/orchestrator";
import { requestDeadline } from "@/lib/tms/client";
import { ops } from "../../_route";

export const runtime = "nodejs";
export const maxDuration = 120;

export async function POST(request: NextRequest) {
  const deadline = requestDeadline();
  return ops(request, () => ingestOpenNdrs(undefined, deadline, "interactive"));
}
