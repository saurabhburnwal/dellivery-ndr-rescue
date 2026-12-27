import type { NextRequest } from "next/server";
import { getShipmentHistory } from "@/lib/orchestrator";
import { withBackgroundTms } from "@/lib/tms/bucket";
import { errorResponse, ops, type IdContext } from "../../../../_route";

export const runtime = "nodejs";

export async function GET(request: NextRequest, { params }: IdContext) {
  return ops(request, async () => {
    const { id } = await params;
    // The TMS can fail at random. Retry a quick failure, but as background
    // work, so that an open console never uses up the customers' requests.
    const retryUntil = Date.now() + 4_000;
    for (let attempt = 1; ; attempt++) {
      const history = await withBackgroundTms(() => getShipmentHistory(id));
      if (history) return history;
      if (attempt === 3 || Date.now() > retryUntil) {
        return errorResponse(502, "Could not load shipment history. Please try again.");
      }
      await new Promise(resolve => setTimeout(resolve, 300 * attempt));
    }
  });
}
