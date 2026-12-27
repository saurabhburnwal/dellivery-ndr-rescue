import { eq } from "drizzle-orm";
import type { BrandConfig, NdrContext } from "../agent";
import { getDb, type Database } from "../db";
import { brandConfigs, messages, type Channel, type Conversation } from "../db/schema";
import { requireEnv } from "../env";
import { appendTimeline } from "../timeline";
import { requestDeadline, TmsClient } from "../tms/client";
import type { NdrEvent } from "../tms/types";

type Reference = Pick<Conversation, "id" | "awb">;

export function clientFor(apiKey: string, deadline = requestDeadline()) {
  return new TmsClient({ baseUrl: requireEnv("TMS_BASE_URL"), apiKey, deadline });
}

export function context(ndr: NdrEvent): NdrContext {
  const fullName = ndr.customer.name.trim();
  return {
    awb: ndr.awb,
    ndrId: ndr.ndr_id,
    reasonCode: ndr.reason_code,
    brand: ndr.brand,
    preferredLanguage: ndr.customer.preferred_language ?? null,
    codAmount: ndr.cod_amount,
    city: ndr.address.city,
    attemptNo: ndr.attempt_no,
    firstName: fullName.split(/\s+/)[0] || undefined,
    fullName: fullName || undefined,
  };
}

export function eventRef({ id, awb }: Reference) {
  return { conversationId: id, awb };
}

export async function recordMessages(
  db: Database, conversation: Reference, channel: Channel,
  role: "agent" | "ops", texts: string[], createdAt = new Date(), replyToId?: number,
) {
  if (!texts.length) return [];
  const rows = await db.insert(messages).values(texts.map(text => ({
    conversationId: conversation.id, role, text, channel, createdAt, replyToId,
  }))).returning({ id: messages.id });
  await Promise.all(rows.map(({ id }) => appendTimeline({
    ...eventRef(conversation),
    createdAt,
    type: "message_sent",
    data: { role, channel, messageId: id },
  }, db)));
  return texts.map(text => ({ text }));
}

export async function brandFor(brand: string): Promise<BrandConfig | undefined> {
  const [config] = await getDb().select().from(brandConfigs).where(eq(brandConfigs.brand, brand));
  return config;
}
