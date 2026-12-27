import type { NextRequest } from "next/server";
import { ingestOpenNdrs } from "@/lib/orchestrator";
import { ops } from "../../_route";

export const runtime = "nodejs";
export const maxDuration = 120;

export async function POST(request: NextRequest) {
  return ops(request, () => ingestOpenNdrs());
}
