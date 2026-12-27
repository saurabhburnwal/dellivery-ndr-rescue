import { getEnv } from "@/lib/env";
import { runTick } from "@/lib/orchestrator";
import { api, errorResponse } from "../../_route";

export const runtime = "nodejs";
export const maxDuration = 120;

export async function GET(request: Request) {
  const secret = getEnv().CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return errorResponse(401, "Unauthorized");
  }
  return api(() => runTick());
}
