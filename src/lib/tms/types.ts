import { z } from "zod";
import type { TmsAction } from "@/lib/agent/types";

export const reasonCodeSchema = z.enum([
  "CUSTOMER_NOT_REACHABLE", "ADDRESS_ISSUE", "FUTURE_DELIVERY_REQUESTED",
  "CUSTOMER_REFUSED", "COD_NOT_READY",
]);
export const languageSchema = z.enum(["en", "hinglish", "hi", "ta", "kn"]);

const address = z.looseObject({
  line1: z.string(),
  landmark: z.string().nullish(),
  city: z.string(),
  pincode: z.string(),
});

// Keep the complete NDR snapshot, including fields the agent doesn't consume.
export const ndrSchema = z.looseObject({
  ndr_id: z.string().min(1),
  awb: z.string().min(1),
  brand: z.string(),
  reason_code: reasonCodeSchema,
  courier_remark: z.string().nullish(),
  attempt_no: z.number(),
  attempted_at: z.string(),
  payment_mode: z.string(),
  cod_amount: z.number(),
  customer: z.looseObject({
    name: z.string(),
    phone: z.string(),
    preferred_language: languageSchema.nullish().catch(null),
  }),
  address,
  items: z.array(z.looseObject({ sku: z.string(), name: z.string(), qty: z.number() })).optional(),
  status: z.string().optional(),
});
export type NdrEvent = z.infer<typeof ndrSchema>;

export const writeResponseSchema = z.looseObject({
  awb: z.string(),
  status: z.string(),
  next_attempt: z.looseObject({ date: z.string(), slot: z.string() }).nullable(),
  address,
  payment_mode: z.string(),
  payment_link: z.string().nullish(),
  opted_out: z.boolean(),
});
export const shipmentSchema = writeResponseSchema.extend({
  timeline: z.array(z.looseObject({ event: z.string(), at: z.string(), detail: z.unknown() })),
});
export type Shipment = z.infer<typeof shipmentSchema>;
export type WriteAction = TmsAction;
export type WriteResult =
  | { status: "ok"; replayed?: boolean; shipment: z.infer<typeof writeResponseSchema> }
  | { status: "unknown" };
