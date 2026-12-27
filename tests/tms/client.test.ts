import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TmsClient, TmsDeferred, TmsError } from "@/lib/tms/client";
import ndrList from "../fixtures/tms/ndr_list.json";
import ndrByAwb from "../fixtures/tms/ndr_by_awb.json";
import scheduled from "../fixtures/tms/reattempt_ok.json";
import replay from "../fixtures/tms/reattempt_replay_same_key.json";
import address from "../fixtures/tms/address_ok.json";
import payment from "../fixtures/tms/payment_mode_ok.json";
import optOut from "../fixtures/tms/opt_out_ok.json";
import original from "../fixtures/tms/shipment.json";
import afterReattempt from "../fixtures/tms/shipment_after_reattempt.json";
import afterWrites from "../fixtures/tms/shipment_after_writes.json";
import badDate from "../fixtures/tms/reattempt_sunday.json";
import tooFar from "../fixtures/tms/reattempt_too_far.json";
import badPin from "../fixtures/tms/address_bad_pincode.json";
import optedOut from "../fixtures/tms/rto_opted_out.json";
import returned from "../fixtures/tms/rto_confirmed.json";
import missing from "../fixtures/tms/shipment_not_found.json";
import pin from "../fixtures/tms/pincode_ok.json";
import unserved from "../fixtures/tms/pincode_bad.json";
import malformed from "../fixtures/tms/pincode_malformed.json";
import sandbox from "../fixtures/tms/sandbox_ndr_created.json";

function response({ body, status, headers }: { body: unknown; status: number; headers: HeadersInit }) {
  return Response.json(body, { status, headers });
}

function setup(apiKey = randomUUID()) {
  const fetchImpl = vi.fn<typeof fetch>();
  const sleep = vi.fn(async (ms: number) => {
    if (vi.isFakeTimers()) vi.advanceTimersByTime(ms);
  });
  const client = new TmsClient({ baseUrl: "https://tms.test/", apiKey, fetchImpl, sleep });
  return { client, fetchImpl, sleep, apiKey };
}

const awb = scheduled.body.awb;
const action = { type: "reattempt", date: "2026-12-28", slot: "evening" } as const;
const rto = { type: "rto", reason: "Refused" } as const;
const key = `${sandbox.body.ndr_id}:reattempt`;

afterEach(() => vi.useRealTimers());

describe("TMS reads", () => {
  it.each([unserved, malformed])("rejects unserviceable pincode $body.pincode", async fixture => {
    const { client, fetchImpl } = setup();
    fetchImpl.mockResolvedValueOnce(response(fixture));
    expect(await client.checkPincode(fixture.body.pincode)).toEqual({ serviceable: false, raw: fixture.body });
  });

  it("maps pagination and the single-AWB envelope, including an empty result", async () => {
    const { client, fetchImpl, apiKey } = setup();
    fetchImpl.mockResolvedValueOnce(response(ndrList))
      .mockResolvedValueOnce(response(ndrByAwb))
      .mockResolvedValueOnce(Response.json({ data: [], next_page: null }));
    const first = await client.listNdr({ status: "open", page: 1, perPage: 2 });
    expect(first).toEqual({ items: ndrList.body.data, nextPage: 2 });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe("https://tms.test/v1/ndr?status=open&page=1&per_page=2");
    expect(new Headers(init?.headers).get("Authorization")).toBe(`Bearer ${apiKey}`);
    const ndr = ndrByAwb.body.data[0];
    expect(await client.getNdrByAwb(ndr.awb)).toEqual(ndr);
    expect(fetchImpl.mock.calls[1][0]).toBe(`https://tms.test/v1/ndr?awb=${ndr.awb}`);
    expect(await client.getNdrByAwb("absent")).toBeNull();
  });

  it("backs off on a 500 and retries the read", async () => {
    const { client, fetchImpl, sleep } = setup();
    fetchImpl.mockResolvedValueOnce(new Response("error", { status: 500 })).mockResolvedValueOnce(response(pin));
    expect(await client.checkPincode(pin.body.pincode)).toEqual({ serviceable: true, raw: pin.body });
    expect(sleep.mock.calls[0][0]).toBeGreaterThanOrEqual(500);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("respects Retry-After on 429", async () => {
    vi.useFakeTimers();
    const { client, fetchImpl, sleep } = setup();
    fetchImpl.mockResolvedValueOnce(new Response(null, { status: 429, headers: { "Retry-After": "7" } }))
      .mockResolvedValueOnce(response(afterReattempt));
    await client.getShipment(awb);
    expect(sleep.mock.calls).toEqual([[7000]]);
  });

  it("shares a fixed clock minute across local clients and resets at :00", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-27T12:00:15.250Z"));
    const a = setup();
    const b = setup(a.apiKey);
    const c = setup();
    for (const test of [a, b, c]) test.fetchImpl.mockImplementation(async () => response(pin));
    for (let n = 0; n < 28; n++) {
      await a.client.checkPincode("400013");
      vi.advanceTimersByTime(1_000);
    }
    await b.client.checkPincode("400013");
    await c.client.checkPincode("400013");
    expect(a.sleep).not.toHaveBeenCalled();
    expect(b.sleep.mock.calls).toEqual([[16_750]]);
    expect(c.sleep).not.toHaveBeenCalled();
    expect(new Date().toISOString()).toBe("2026-12-27T12:01:00.000Z");
    await b.client.checkPincode("400013");
    expect(b.sleep).toHaveBeenCalledTimes(1);
  });

  it("keeps the local reserve and yields to an active pause without sleeping", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-27T12:00:59Z"));
    const { apiKey, client, fetchImpl, sleep } = setup();
    const background = new TmsClient({ baseUrl: "https://tms.test", apiKey, fetchImpl, sleep, priority: "background" });
    fetchImpl.mockImplementation(async () => response(pin));
    for (let i = 0; i < 12; i++) await background.checkPincode("400013");
    await expect(background.checkPincode("400013")).rejects.toBeInstanceOf(TmsDeferred);
    await client.checkPincode("400013");
    vi.advanceTimersByTime(1000);
    fetchImpl.mockResolvedValueOnce(new Response(null, { status: 429, headers: { "Retry-After": "5" } }));
    await expect(background.checkPincode("400013")).rejects.toBeInstanceOf(TmsDeferred);
    vi.advanceTimersByTime(4999);
    await expect(background.checkPincode("400013")).rejects.toBeInstanceOf(TmsDeferred);
    vi.advanceTimersByTime(1);
    await background.checkPincode("400013");
    expect(sleep).not.toHaveBeenCalled();
    expect(fetchImpl).toHaveBeenCalledTimes(15);
  });

  it("uses a new 10-second timeout signal on each attempt", async () => {
    const { client, fetchImpl } = setup();
    const timeout = vi.spyOn(AbortSignal, "timeout");
    try {
      fetchImpl.mockRejectedValueOnce(new DOMException("timed out", "TimeoutError"))
        .mockResolvedValueOnce(response(pin));
      await client.checkPincode("400013");
      expect(timeout.mock.calls).toEqual([[10000], [10000]]);
      expect(fetchImpl.mock.calls[0][1]?.signal).not.toBe(fetchImpl.mock.calls[1][1]?.signal);
    } finally {
      timeout.mockRestore();
    }
  });
});

describe("TMS writes", () => {
  it.each([
    { fixture: scheduled, change: action },
    { fixture: replay, change: action },
    { fixture: afterReattempt, change: action },
    { fixture: address, change: { type: "address", ...address.body.address } },
    { fixture: payment, change: { type: "payment_mode", mode: "prepaid" } },
    { fixture: optOut, change: { type: "opt_out" } },
    { fixture: afterWrites, change: { type: "opt_out" } },
    { fixture: returned, change: rto },
  ] as const)("accepts a matching $change.type on the first response", async ({ fixture, change }) => {
    const { client, fetchImpl } = setup();
    fetchImpl.mockResolvedValueOnce(response(fixture));
    expect(await client.write(fixture.body.awb, change, `id:${change.type}`)).toEqual({
      status: "ok", shipment: fixture.body, replayed: fixture === replay,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it.each(["NDR", "RTO_CONFIRMED"])("rejects a matching slot with status %s on both POST and GET", async status => {
    const { client, fetchImpl } = setup();
    fetchImpl.mockResolvedValueOnce(Response.json({ ...scheduled.body, status }))
      .mockResolvedValueOnce(Response.json({ ...afterReattempt.body, status }));
    expect(await client.write(awb, action, key)).toEqual({ status: "unknown" });
    expect(fetchImpl.mock.calls.map(([, init]) => init?.method)).toEqual(["POST", "GET"]);
  });

  it("accepts a replayed RTO_CONFIRMED without a shipment lookup", async () => {
    const { client, fetchImpl } = setup();
    fetchImpl.mockResolvedValueOnce(response({ ...returned, headers: { "idempotent-replay": "true" } }));
    expect(await client.write(returned.body.awb, rto, "id:rto")).toEqual({
      status: "ok", shipment: returned.body, replayed: true,
    });
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it.each(["RTO", "RTO_REQUESTED", "RTO_INITIATED"])("does not confirm %s on either POST or GET", async status => {
    const { client, fetchImpl } = setup();
    const body = { ...returned.body, status };
    fetchImpl.mockResolvedValueOnce(Response.json(body))
      .mockResolvedValueOnce(Response.json({ ...body, timeline: [] }));
    expect(await client.write(body.awb, rto, "id:rto")).toEqual({ status: "unknown" });
    expect(fetchImpl.mock.calls.map(([, init]) => init?.method)).toEqual(["POST", "GET"]);
  });

  it("accepts RTO_CONFIRMED on the verification GET", async () => {
    const { client, fetchImpl } = setup();
    const shipment = { ...returned.body, timeline: [] };
    fetchImpl.mockResolvedValueOnce(Response.json({ ...returned.body, status: "NDR" }))
      .mockResolvedValueOnce(Response.json(shipment));
    expect(await client.write(shipment.awb, rto, "id:rto")).toEqual({ status: "ok", shipment });
    expect(fetchImpl.mock.calls.map(([, init]) => init?.method)).toEqual(["POST", "GET"]);
  });

  it.each([
    { ...action, slot: "morning" },
    { type: "address", ...address.body.address },
    { type: "payment_mode", mode: "prepaid" },
    { type: "opt_out" },
    rto,
  ] as const)("checks a mismatched 200 for $type once and leaves it unknown if unchanged", async change => {
    const { client, fetchImpl } = setup();
    fetchImpl.mockResolvedValueOnce(response(scheduled))
      .mockResolvedValueOnce(Response.json({ ...original.body, awb }));
    expect(await client.write(awb, change, `id:${change.type}`)).toEqual({ status: "unknown" });
    expect(fetchImpl.mock.calls.map(([, init]) => init?.method)).toEqual(["POST", "GET"]);
  });

  it("accepts the matching GET after a stale payment response", async () => {
    const { client, fetchImpl } = setup();
    fetchImpl.mockResolvedValueOnce(response(address)).mockResolvedValueOnce(response(afterWrites));
    expect(await client.write(payment.body.awb, { type: "payment_mode", mode: "prepaid" }, "id:payment_mode"))
      .toEqual({ status: "ok", shipment: afterWrites.body });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it.each(["POST", "GET"])("honors an opt-out on a mismatched %s without confirming the action", async method => {
    const { client, fetchImpl, sleep } = setup();
    if (method === "GET") fetchImpl.mockResolvedValueOnce(Response.json({ ...scheduled.body, next_attempt: null }));
    fetchImpl.mockResolvedValueOnce(Response.json({ ...afterWrites.body, awb }));
    await expect(client.write(awb, action, key)).rejects.toMatchObject({ code: "OPTED_OUT", retryable: false });
    expect(fetchImpl).toHaveBeenCalledTimes(method === "POST" ? 1 : 2);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("ignores opt-out evidence for another AWB on both POST and GET", async () => {
    const { client, fetchImpl } = setup();
    fetchImpl.mockImplementation(async () => Response.json({ ...afterWrites.body, awb: "OTHER" }));
    expect(await client.write(awb, action, key)).toEqual({ status: "unknown" });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("registers a webhook without repeating a successful empty response", async () => {
    const { client, fetchImpl } = setup();
    fetchImpl.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await client.registerWebhook("https://app.test/api/webhooks/tms");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0][0]).toBe("https://tms.test/v1/webhooks");
    expect(JSON.parse(String(fetchImpl.mock.calls[0][1]?.body))).toEqual({ url: "https://app.test/api/webhooks/tms" });
  });

  it.each([badDate, tooFar, badPin, optedOut, missing])("treats $body.error.code as final", async fixture => {
    const { client, fetchImpl, sleep } = setup();
    fetchImpl.mockResolvedValueOnce(response(fixture));
    const result = client.write(awb, action, key);
    await expect(result).rejects.toBeInstanceOf(TmsError);
    await expect(result).rejects.toMatchObject({ status: fixture.status, code: fixture.body.error.code });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("replays a lost response with the same key and applies exactly one write", async () => {
    const { client, fetchImpl } = setup();
    const applied = new Set<string | null>();
    const keys: (string | null)[] = [];
    fetchImpl.mockImplementation(async (_, init) => {
      const id = new Headers(init?.headers).get("Idempotency-Key");
      keys.push(id);
      if (applied.has(id)) return response(replay);
      applied.add(id);
      throw new Error("connection lost after commit");
    });
    await expect(client.write(awb, action, key)).resolves.toEqual({ status: "ok", shipment: replay.body, replayed: true });
    expect(keys).toEqual([key, key]);
    expect(applied.size).toBe(1);
    expect(fetchImpl.mock.calls[0][0]).toBe(`https://tms.test/v1/shipments/${awb}/reattempt`);
    expect(JSON.parse(String(fetchImpl.mock.calls[0][1]?.body))).toEqual(scheduled.body.next_attempt);
  });

  it("caps repeated Retry-After 60 waits at the total deadline, including time used before the write", async () => {
    vi.useFakeTimers();
    const start = Date.now();
    const { client, fetchImpl, sleep } = setup();
    vi.advanceTimersByTime(5_000);
    fetchImpl.mockImplementation(async () => new Response(null, { status: 429, headers: { "Retry-After": "60" } }));
    expect(await client.write(awb, action, key)).toEqual({ status: "unknown" });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(sleep.mock.calls).toEqual([[60_000], [25_000]]);
    expect(Date.now() - start).toBe(90_000);
  });

  it("attempts verification only once even when the GET also fails transiently", async () => {
    const { client, fetchImpl } = setup();
    fetchImpl.mockImplementation(async () => new Response(null, { status: 503 }));
    expect(await client.write(awb, action, key)).toEqual({ status: "unknown" });
    expect(fetchImpl).toHaveBeenCalledTimes(7);
  });

  it("verifies after six uncertain attempts with capped exponential backoff", async () => {
    const { client, fetchImpl, sleep } = setup();
    fetchImpl.mockImplementation(async (_, init) => {
      if (init?.method === "GET") return response(afterReattempt);
      return new Response(null, { status: 503 });
    });
    await expect(client.write(awb, action, key)).resolves.toMatchObject({ status: "ok" });
    expect(fetchImpl).toHaveBeenCalledTimes(7);
    expect(fetchImpl.mock.calls[6][0]).toBe(`https://tms.test/v1/shipments/${awb}`);
    expect(sleep).toHaveBeenCalledTimes(5);
    for (const [n, [ms]] of sleep.mock.calls.entries()) {
      expect(ms).toBeGreaterThanOrEqual(500 * 2 ** n);
      expect(ms).toBeLessThan(500 * 2 ** n + 250);
    }
  });

  it.each([afterReattempt, missing])("cannot confirm a different slot or failed verification ($status)", async fixture => {
    const { client, fetchImpl } = setup();
    fetchImpl.mockImplementation(async (_, init) => {
      if (init?.method === "GET") return response(fixture);
      throw new Error("reply lost");
    });
    await expect(client.write(awb, { ...action, slot: "morning" }, key)).resolves.toEqual({ status: "unknown" });
  });

  it.each([
    { type: "opt_out" } as const,
    { type: "payment_mode", mode: "prepaid" } as const,
    { type: "address", ...afterWrites.body.address } as const,
  ])("maps and verifies $type against shipment fields", async action => {
    const { client, fetchImpl } = setup();
    fetchImpl.mockImplementation(async (_, init) => {
      if (init?.method === "GET") return response(afterWrites);
      throw new Error("lost");
    });
    const { type, ...payload } = action;
    await expect(client.write(afterWrites.body.awb, action, `id:${type}`)).resolves.toMatchObject({ status: "ok" });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(`https://tms.test/v1/shipments/${afterWrites.body.awb}/${type.replace("_", "-")}`);
    expect(JSON.parse(String(init?.body))).toEqual(payload);
  });
});
