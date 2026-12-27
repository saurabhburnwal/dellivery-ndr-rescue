import { requestDeadline } from "@/lib/tms/client";
import { z } from "zod";
import { getEnv, requireEnv } from "@/lib/env";
import { secretMatches, webhookSignature } from "@/lib/crypto";
import { startConversation } from "@/lib/orchestrator";
import { api, awb, errorResponse, parse, readBody } from "../../_route";

export const runtime = "nodejs";
export const maxDuration = 120;

const record = z.object({ awb });
const webhook = z.object({
  event: z.string().optional(),
  type: z.string().optional(),
  awb: awb.optional(),
  ndr: record.optional(),
  data: z.object({ awb: awb.optional(), ndr: record.optional() }).optional(),
}).refine(body => body.event || body.type);

export async function POST(request: Request) {
  const deadline = requestDeadline();
  return api(async () => {
    const signature = new URL(request.url).searchParams.get("sig");
    if (!getEnv().SESSION_SECRET || !secretMatches(signature, webhookSignature())) {
      return errorResponse(401, "Invalid webhook signature");
    }
    const body = await readBody(request, webhook);
    if ((body.event ?? body.type) !== "ndr.created") return { ignored: true };
    const shipment = parse(awb, body.data?.awb ?? body.data?.ndr?.awb ?? body.ndr?.awb ?? body.awb);
    // Always retrieve the snapshot from the configured tenant.
    await startConversation({ awb: shipment, tmsApiKey: requireEnv("TMS_API_KEY"), channel: "web" }, deadline);
    return { ok: true };
  });
}
