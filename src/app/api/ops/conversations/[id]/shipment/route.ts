import type { NextRequest } from "next/server";
import { getShipmentHistory } from "@/lib/orchestrator";
import { withBackgroundTms } from "@/lib/tms/bucket";
import { errorResponse, ops, type IdContext } from "../../../../_route";

export const runtime = "nodejs";

export async function GET(request: NextRequest, { params }: IdContext) {
  return ops(request, async () => {
    const { id } = await params;
    const history = await withBackgroundTms(() => getShipmentHistory(id));
    return history ?? errorResponse(502, "Could not load shipment history. Please try again.");
  });
}
