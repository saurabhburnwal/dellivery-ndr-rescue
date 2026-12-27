import { NextRequest } from "next/server";
import { SignJWT } from "jose";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { isValidSession, sessionCookie } from "@/lib/auth";
import { middleware } from "@/middleware";

const secret = "a-test-secret-that-is-long-enough";
const sign = (key: string, expires: string) => new SignJWT({}).setProtectedHeader({ alg: "HS256" })
  .setSubject("ops@example.test").setAudience("ndr-ops").setExpirationTime(expires).sign(new TextEncoder().encode(key));

beforeEach(() => {
  vi.stubEnv("SESSION_SECRET", secret);
  vi.stubEnv("OPS_USERS", "ops@example.test:example");
});
afterEach(() => { vi.unstubAllEnvs(); });

it("accepts only a current session signed by this app", async () => {
  expect(await isValidSession(await sign(secret, "1h"))).toBe(true);
  expect(await isValidSession(await sign(secret, "-1h"))).toBe(false);
  expect(await isValidSession(await sign("another-secret-that-is-long-enough", "1h"))).toBe(false);
  expect(await isValidSession("garbage")).toBe(false);
  expect(await isValidSession()).toBe(false);
});

it("keeps the demo as the destination when a session is missing or invalid", async () => {
  const visit = async (path: string) => (await middleware(new NextRequest("http://localhost" + path, {
    headers: { cookie: sessionCookie + "=garbage" },
  }))).headers.get("location");
  expect(await visit("/console/demo?reason=CUSTOMER_REFUSED&language=ta")).toBe("http://localhost/login?next=demo");
  expect(await visit("/console")).toBe("http://localhost/login");
  expect(await visit("/console/metrics")).toBe("http://localhost/login");
});
