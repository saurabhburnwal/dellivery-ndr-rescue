import type { NextRequest } from "next/server";
import { z } from "zod";
import { brandTone } from "@/lib/db/schema";
import { listBrands, listShipmentBrands, saveBrand } from "@/lib/orchestrator";
import { languageSchema } from "@/lib/tms/types";
import { ops, readBody } from "../../_route";

export const runtime = "nodejs";

const brandConfig = z.object({
  brand: z.string().trim().min(1),
  tone: z.enum(brandTone.enumValues),
  allowedActions: z.array(z.enum(["reattempt", "address", "payment_mode", "rto", "opt_out"])),
  languages: z.array(languageSchema),
});

export async function GET(request: NextRequest) {
  return ops(request, async () => {
    const [brands, shipmentBrands] = await Promise.all([listBrands(), listShipmentBrands()]);
    return { brands, shipmentBrands };
  });
}

export async function PUT(request: NextRequest) {
  return ops(request, async () => ({ brand: await saveBrand(await readBody(request, brandConfig)) }));
}
