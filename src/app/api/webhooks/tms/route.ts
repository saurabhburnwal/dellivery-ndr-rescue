import { z } from "zod";
import { requireEnv } from "@/lib/env";
import { startConversation } from "@/lib/orchestrator";
import { api, awb, parse, readBody } from "../../_route";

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
  return api(async () => {
    const body = await readBody(request, webhook);
    if ((body.event ?? body.type) !== "ndr.created") return { ignored: true };
    const shipment = parse(awb, body.data?.awb ?? body.data?.ndr?.awb ?? body.ndr?.awb ?? body.awb);
    // Always retrieve the snapshot from the configured tenant.
    await startConversation({ awb: shipment, tmsApiKey: requireEnv("TMS_API_KEY"), channel: "web" });
    return { ok: true };
  });
}
