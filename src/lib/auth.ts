import { SignJWT } from "jose/jwt/sign";
import { jwtVerify } from "jose/jwt/verify";
import type { NextRequest } from "next/server";
import { createHash } from "node:crypto";
import { and, eq, gte, sql } from "drizzle-orm";
import { secretMatches } from "./crypto";
import { getDb } from "./db";
import { loginFailures } from "./db/schema";
import { getEnv, requireEnv } from "./env";

export const sessionCookie = "ndr_ops";
export const cookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax",
  path: "/",
  maxAge: 12 * 60 * 60,
} as const;

function signingKey() {
  return new TextEncoder().encode(requireEnv("SESSION_SECRET"));
}

function configuredPassword(email: string) {
  for (const user of getEnv().OPS_USERS?.split(",") ?? []) {
    const separator = user.indexOf(":");
    if (separator > 0 && user.slice(0, separator).trim().toLowerCase() === email) {
      return user.slice(separator + 1);
    }
  }
}

export async function login(email: string, password: string) {
  const subject = email.trim().toLowerCase();
  const expected = configuredPassword(subject);
  const emailHash = createHash("sha256").update(subject).digest("hex");
  const db = getDb();
  const expired = sql`${loginFailures.windowStart} <= now() - interval '10 minutes'`;
  if (!secretMatches(password, expected ?? "") || !expected) {
    await db.insert(loginFailures).values({ emailHash, failures: 1 }).onConflictDoUpdate({
      target: loginFailures.emailHash,
      set: {
        failures: sql`case when ${expired} then 1 else least(5, ${loginFailures.failures} + 1) end`,
        windowStart: sql`case when ${expired} then now() else ${loginFailures.windowStart} end`,
      },
    });
    return null;
  }
  const [blocked] = await db.select().from(loginFailures).where(and(
    eq(loginFailures.emailHash, emailHash), gte(loginFailures.failures, 5), sql`not (${expired})`,
  ));
  if (blocked) return null;
  return new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(subject)
    .setAudience("ndr-ops")
    .setIssuedAt()
    .setExpirationTime(`${cookieOptions.maxAge}s`)
    .sign(signingKey());
}

export async function isValidSession(token?: string): Promise<boolean> {
  if (!token) return false;
  try {
    const { payload } = await jwtVerify(token, signingKey(), {
      algorithms: ["HS256"], audience: "ndr-ops", requiredClaims: ["sub", "exp"],
    });
    return !!payload.sub && !!configuredPassword(payload.sub);
  } catch {
    return false;
  }
}

export function isOpsUser(request: NextRequest) {
  return isValidSession(request.cookies.get(sessionCookie)?.value);
}
