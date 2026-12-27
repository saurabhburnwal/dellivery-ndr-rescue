import type { NextRequest } from "next/server";
import { computeMetrics } from "@/lib/orchestrator";
import { ops } from "../../_route";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  return ops(request, computeMetrics);
}
