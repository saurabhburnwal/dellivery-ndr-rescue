import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import {
  ndrSchema, shipmentSchema, writeResponseSchema,
  type NdrEvent, type Shipment, type WriteAction, type WriteResult,
} from "./types";

const maxAttempts = 6;
const capacity = 28;
const refillMs = 60_000 / capacity;
const buckets = new Map<string, { tokens: number; at: number }>();
let lastCleanup = 0;

type Sleep = (ms: number) => Promise<void>;
type OnAttempt = (attempt: number, previousError?: string) => Promise<void>;
type Options = { baseUrl: string; apiKey: string; fetchImpl?: typeof fetch; sleep?: Sleep };

// Reserve a token synchronously so concurrent callers don't wake up for the
// same token. Negative balances represent requests already waiting in line.
async function takeToken(key: string, sleep: Sleep) {
  const now = Date.now();
  if (now - lastCleanup >= 60_000) {
    for (const [id, bucket] of buckets) {
      if (bucket.tokens + (now - bucket.at) / refillMs >= capacity) buckets.delete(id);
    }
    lastCleanup = now;
  }
  const bucket = buckets.get(key) ?? { tokens: capacity, at: now };
  bucket.tokens = Math.min(capacity, bucket.tokens + (now - bucket.at) / refillMs) - 1;
  bucket.at = now;
  buckets.set(key, bucket);
  if (bucket.tokens < 0) await sleep(Math.ceil(-bucket.tokens * refillMs));
}

export class TmsError extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(`TMS error: ${code}`);
    this.name = "TmsError";
  }

  get retryable() {
    return this.status === 0 || this.status === 429 || this.status >= 500;
  }
}

function retryAfterMs(header: string | null) {
  if (!header) return 0;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return seconds * 1000;
  return Date.parse(header) - Date.now() || 0;
}

const errorSchema = z.object({
  error: z.object({ code: z.string().regex(/^[A-Z][A-Z0-9_]*$/) }),
});
const pageSchema = z.object({ data: z.array(ndrSchema), next_page: z.number().int().positive().nullable() });
const pinSchema = z.looseObject({ serviceable: z.boolean() });

function matches(shipment: Shipment, action: WriteAction) {
  switch (action.type) {
    case "reattempt":
      return shipment.next_attempt?.date === action.date && shipment.next_attempt.slot === action.slot;
    case "address":
      return shipment.address.line1 === action.line1 && shipment.address.city === action.city
        && shipment.address.pincode === action.pincode && shipment.address.landmark === action.landmark;
    case "payment_mode":
      return ["PREPAID", "PREPAID_PENDING"].includes(shipment.payment_mode);
    case "opt_out":
      return shipment.opted_out;
    case "rto":
      return ["RTO", "RTO_INITIATED", "RTO_REQUESTED"].includes(shipment.status);
  }
}

export class TmsClient {
  private readonly base: string;
  private readonly bucket: string;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: Sleep;
  readonly #apiKey: string;

  constructor({ baseUrl, apiKey, fetchImpl = fetch, sleep }: Options) {
    this.base = baseUrl.replace(/\/+$/, "") + "/v1";
    this.#apiKey = apiKey;
    this.bucket = createHash("sha256").update(apiKey).digest("hex");
    this.fetchImpl = fetchImpl;
    this.sleep = sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));
  }

  private async request<T>(
    path: string,
    schema: z.ZodType<T>,
    post?: { body: object; key: string; onAttempt?: OnAttempt },
  ): Promise<T> {
    const headers: Record<string, string> = { Authorization: `Bearer ${this.#apiKey}` };
    if (post) {
      headers["Content-Type"] = "application/json";
      headers["Idempotency-Key"] = post.key;
    }
    const body = post && JSON.stringify(post.body);
    let previousError: string | undefined;

    for (let attempt = 1; ; attempt++) {
      await takeToken(this.bucket, this.sleep);
      await post?.onAttempt?.(attempt, previousError);
      let retryAfter = 0;
      const signal = AbortSignal.timeout(10_000);
      try {
        const response = await this.fetchImpl(this.base + path, {
          method: post ? "POST" : "GET", headers, body, signal, cache: "no-store", redirect: "error",
        });
        if (!response.ok) {
          retryAfter = retryAfterMs(response.headers.get("retry-after"));
          const error = errorSchema.safeParse(await response.json().catch(() => null));
          throw new TmsError(response.status, error.data?.error.code ?? `HTTP_${response.status}`);
        }
        const result = schema.safeParse(response.status === 204 ? undefined : await response.json());
        if (!result.success) throw new TmsError(0, "INVALID_RESPONSE");
        return result.data;
      } catch (cause) {
        const error = cause instanceof TmsError ? cause
          : new TmsError(0, signal.aborted ? "TIMEOUT" : "NETWORK");
        if (!error.retryable || attempt >= maxAttempts) throw error;
        previousError = error.code;
        const backoff = Math.min(8000, 500 * 2 ** (attempt - 1)) + Math.floor(Math.random() * 250);
        await this.sleep(Math.max(retryAfter, backoff));
      }
    }
  }

  async listNdr(q: { status?: "open" | "closed"; page?: number; perPage?: number; awb?: string }) {
    const query = new URLSearchParams();
    if (q.status) query.set("status", q.status);
    if (q.page !== undefined) query.set("page", String(q.page));
    if (q.perPage !== undefined) query.set("per_page", String(q.perPage));
    if (q.awb !== undefined) query.set("awb", q.awb);
    const page = await this.request(`/ndr?${query}`, pageSchema);
    return { items: page.data, nextPage: page.next_page };
  }

  async getNdrByAwb(awb: string): Promise<NdrEvent | null> {
    const { items } = await this.listNdr({ awb });
    return items.find(item => item.awb === awb) ?? null;
  }

  getShipment(awb: string): Promise<Shipment> {
    return this.request(`/shipments/${encodeURIComponent(awb)}`, shipmentSchema);
  }

  async checkPincode(pincode: string) {
    const raw = await this.request(`/pincodes/${encodeURIComponent(pincode)}`, pinSchema);
    return { serviceable: raw.serviceable, raw };
  }

  async write(awb: string, action: WriteAction, idempotencyKey: string, onAttempt?: OnAttempt): Promise<WriteResult> {
    const { type, ...body } = action;
    const path = `/shipments/${encodeURIComponent(awb)}/${type.replace("_", "-")}`;
    try {
      const shipment = await this.request(path, writeResponseSchema, { body, key: idempotencyKey, onAttempt });
      if (shipment.awb === awb) return { status: "ok", shipment };
    } catch (error) {
      if (!(error instanceof TmsError) || !error.retryable) throw error;
    }

    // A lost reply does not mean the write failed. Require evidence of the
    // requested change on this shipment before confirming it to the customer.
    const shipment = await this.getShipment(awb).catch(() => null);
    if (shipment?.awb === awb && matches(shipment, action)) return { status: "ok", shipment };
    return { status: "unknown" };
  }

  registerWebhook(url: string): Promise<unknown> {
    return this.request("/webhooks", z.unknown(), { body: { url }, key: randomUUID() });
  }

  createSandboxNdr(body: { reason_code: string; language: string; customer_name: string }): Promise<NdrEvent> {
    return this.request("/sandbox/ndr", ndrSchema, { body, key: randomUUID() });
  }
}
