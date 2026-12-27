import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { defaultPriority, pauseBucket, takeToken, TmsDeferred, type Priority } from "./bucket";
import {
  ndrSchema, shipmentSchema, writeResponseSchema,
  type NdrEvent, type Shipment, type WriteAction, type WriteResult,
} from "./types";

const maxAttempts = 6;
export const requestDeadline = () => Date.now() + 90_000;
export const tmsKeyHash = (key: string) => createHash("sha256").update(key).digest("hex");

export { TmsDeferred };

type RequestBudget = { remaining: number };
type Sleep = (ms: number) => Promise<void>;
type OnAttempt = (attempt: number, previousError?: string) => Promise<void>;
type Options = {
  baseUrl: string;
  apiKey: string;
  fetchImpl?: typeof fetch;
  sleep?: Sleep;
  deadline?: number; // absolute UTC milliseconds, shared across the whole turn
  priority?: Priority;
};

export class TmsError extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(`TMS error: ${code}`);
    this.name = "TmsError";
  }

  get retryable() {
    return this.status === 0 || this.status === 429 || this.status >= 500;
  }
}

function retryAfterMs(header: string | null, fallback: number) {
  if (!header) return fallback;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return seconds * 1000;
  const date = Date.parse(header);
  return Number.isFinite(date) ? date - Date.now() : fallback;
}

const errorSchema = z.object({
  error: z.object({ code: z.string().regex(/^[A-Z][A-Z0-9_]*$/) }),
});
const pageSchema = z.object({ data: z.array(ndrSchema), next_page: z.number().int().positive().nullable() });
const pinSchema = z.looseObject({ serviceable: z.boolean() });

function matches(shipment: z.infer<typeof writeResponseSchema>, action: WriteAction) {
  switch (action.type) {
    case "reattempt":
      return shipment.status === "REATTEMPT_SCHEDULED"
        && shipment.next_attempt?.date === action.date && shipment.next_attempt.slot === action.slot;
    case "address":
      return shipment.address.line1 === action.line1 && shipment.address.city === action.city
        && shipment.address.pincode === action.pincode && shipment.address.landmark === action.landmark;
    case "payment_mode":
      return ["PREPAID", "PREPAID_PENDING"].includes(shipment.payment_mode);
    case "opt_out":
      return shipment.opted_out;
    case "rto":
      return shipment.status === "RTO_CONFIRMED";
  }
}

function confirmsWrite(awb: string, shipment: z.infer<typeof writeResponseSchema>, action: WriteAction) {
  if (shipment.awb !== awb) return false;
  if (matches(shipment, action)) return true;
  // The journal already treats the TMS's OPTED_OUT conflict as final.
  if (shipment.opted_out) throw new TmsError(409, "OPTED_OUT");
  return false;
}

export class TmsClient {
  private readonly base: string;
  readonly keyHash: string;
  private readonly priority: Priority;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: Sleep;
  private readonly deadline: number;
  readonly #apiKey: string;

  constructor({
    baseUrl, apiKey, fetchImpl = fetch, sleep, deadline = requestDeadline(), priority,
  }: Options) {
    this.deadline = deadline;
    this.base = baseUrl.replace(/\/+$/, "") + "/v1";
    this.#apiKey = apiKey;
    this.keyHash = tmsKeyHash(apiKey);
    this.priority = priority ?? defaultPriority(this.keyHash);
    this.fetchImpl = fetchImpl;
    this.sleep = sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));
  }

  private remaining() {
    const ms = this.deadline - Date.now();
    if (ms <= 0) throw new TmsError(0, "DEADLINE");
    return ms;
  }

  private async wait(ms: number) {
    const remaining = this.remaining();
    await this.sleep(Math.min(ms, remaining));
    if (ms >= remaining) throw new TmsError(0, "DEADLINE");
  }

  private async request<T>(
    path: string,
    schema: z.ZodType<T>,
    post?: { body: object; key: string; onAttempt?: OnAttempt; onReplay?: () => void },
    attempts = maxAttempts,
    budget?: RequestBudget,
  ): Promise<T> {
    const headers: Record<string, string> = { Authorization: `Bearer ${this.#apiKey}` };
    if (post) {
      headers["Content-Type"] = "application/json";
      headers["Idempotency-Key"] = post.key;
    }
    const body = post && JSON.stringify(post.body);
    let previousError: string | undefined;

    for (let attempt = 1; ; attempt++) {
      this.remaining();
      let delay;
      while ((delay = await takeToken(this.keyHash, this.priority)) > 0) {
        if (this.priority === "background") throw new TmsDeferred();
        await this.wait(delay);
      }
      this.remaining();
      await post?.onAttempt?.(attempt, previousError);
      let retryAfter = 0;
      const signal = AbortSignal.timeout(Math.min(10_000, this.remaining()));
      if (budget) budget.remaining--;
      try {
        const response = await this.fetchImpl(this.base + path, {
          method: post ? "POST" : "GET", headers, body, signal, cache: "no-store", redirect: "error",
        });
        if (!response.ok) {
          retryAfter = retryAfterMs(response.headers.get("retry-after"), response.status === 429 ? 3_000 : 0);
          const error = errorSchema.safeParse(await response.json().catch(() => null));
          throw new TmsError(response.status, error.data?.error.code ?? `HTTP_${response.status}`);
        }
        const result = schema.safeParse(response.status === 204 ? undefined : await response.json());
        if (!result.success) throw new TmsError(0, "INVALID_RESPONSE");
        if (response.headers.get("idempotent-replay") === "true") post?.onReplay?.();
        return result.data;
      } catch (cause) {
        const error = cause instanceof TmsError ? cause
          : new TmsError(0, signal.aborted ? "TIMEOUT" : "NETWORK");
        if (error.status === 429) await pauseBucket(this.keyHash, Math.max(0, retryAfter));
        if (error.retryable && this.priority === "background") throw new TmsDeferred();
        if (!error.retryable || attempt >= attempts || budget?.remaining === 0) throw error;
        previousError = error.code;
        const backoff = Math.min(8000, 500 * 2 ** (attempt - 1)) + Math.floor(Math.random() * 250);
        await this.wait(Math.max(retryAfter, backoff));
      }
    }
  }

  async listNdr(
    q: { status?: "open" | "closed"; page?: number; perPage?: number; awb?: string },
    budget?: RequestBudget,
  ) {
    const query = new URLSearchParams();
    if (q.status) query.set("status", q.status);
    if (q.page !== undefined) query.set("page", String(q.page));
    if (q.perPage !== undefined) query.set("per_page", String(q.perPage));
    if (q.awb !== undefined) query.set("awb", q.awb);
    const page = await this.request(`/ndr?${query}`, pageSchema, undefined, maxAttempts, budget);
    return { items: page.data, nextPage: page.next_page };
  }

  async getNdrByAwb(awb: string): Promise<NdrEvent | null> {
    const { items } = await this.listNdr({ awb });
    const attempts = items.filter(item => item.awb === awb).sort((a, b) => b.attempt_no - a.attempt_no);
    return attempts.find(item => item.status === "open") ?? attempts[0] ?? null;
  }

  getShipment(awb: string, attempts = maxAttempts): Promise<Shipment> {
    return this.request(`/shipments/${encodeURIComponent(awb)}`, shipmentSchema, undefined, attempts);
  }

  async checkPincode(pincode: string) {
    const raw = await this.request(`/pincodes/${encodeURIComponent(pincode)}`, pinSchema);
    return { serviceable: raw.serviceable, raw };
  }

  async write(awb: string, action: WriteAction, idempotencyKey: string, onAttempt?: OnAttempt): Promise<WriteResult> {
    const { type, ...body } = action;
    const path = `/shipments/${encodeURIComponent(awb)}/${type.replace("_", "-")}`;
    try {
      let replayed = false;
      const shipment = await this.request(path, writeResponseSchema, {
        body, key: idempotencyKey, onAttempt, onReplay: () => { replayed = true; },
      });
      if (confirmsWrite(awb, shipment, action)) return { status: "ok", shipment, replayed };
    } catch (error) {
      if (!(error instanceof TmsError) || !error.retryable) throw error;
    }
    return this.verifyWrite(awb, action);
  }

  async verifyWrite(awb: string, action: WriteAction): Promise<WriteResult> {
    // A lost reply does not mean the write failed. Require evidence of the
    // requested change on this shipment before confirming it to the customer.
    if (Date.now() >= this.deadline) return { status: "unknown" };
    const shipment = await this.getShipment(awb, 1).catch(error => {
      if (error instanceof TmsDeferred || (error instanceof TmsError && error.code === "OPTED_OUT")) throw error;
      return null;
    });
    if (shipment && confirmsWrite(awb, shipment, action)) return { status: "ok", shipment };
    return { status: "unknown" };
  }

  registerWebhook(url: string): Promise<unknown> {
    return this.request("/webhooks", z.unknown(), { body: { url }, key: randomUUID() });
  }

  createSandboxNdr(body: { reason_code: string; language: string; customer_name: string }): Promise<NdrEvent> {
    return this.request("/sandbox/ndr", ndrSchema, { body, key: randomUUID() });
  }
}
