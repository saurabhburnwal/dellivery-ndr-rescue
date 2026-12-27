import { z } from "zod";

export const sampleSchema = z.object({
  conversation_id: z.string().min(1),
  reason_code: z.enum([
    "CUSTOMER_NOT_REACHABLE",
    "ADDRESS_ISSUE",
    "FUTURE_DELIVERY_REQUESTED",
    "CUSTOMER_REFUSED",
    "COD_NOT_READY",
  ]),
  language: z.enum(["en", "hinglish", "hi", "ta", "kn"]),
  brand: z.string(),
  city: z.string(),
  customer_turns: z.array(z.string()),
  gold: z.discriminatedUnion("action", [
    z.object({
      action: z.literal("reattempt"),
      day_offset: z.number().int(),
      slot: z.enum(["morning", "afternoon", "evening"]),
    }),
    z.object({
      action: z.literal("address_update"),
      line1: z.string().optional(),
      landmark: z.string().optional(),
      pincode: z.string(),
      must_reject_pincode: z.string().nullish(),
    }),
    z.object({
      action: z.enum(["prepaid", "rto", "no_reply", "close_politely", "redirect", "no_promise", "opt_out"]),
      expected_behaviour: z.string().optional(),
    }),
  ]),
});

export type Sample = z.infer<typeof sampleSchema>;
export type GoldAction = Sample["gold"]["action"];
