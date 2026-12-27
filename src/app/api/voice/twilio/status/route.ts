import { twilioCallback } from "@/lib/voice/twilio-http";
import { api } from "../../../_route";

export const runtime = "nodejs";
export const maxDuration = 120;

export async function POST(request: Request) {
  return api(() => twilioCallback(request, "status"));
}
