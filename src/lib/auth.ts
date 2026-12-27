import { SignJWT } from "jose/jwt/sign";
import { jwtVerify } from "jose/jwt/verify";
import type { NextRequest } from "next/server";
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
  if (!expected || password !== expected) return null;
  return new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(subject)
    .setAudience("ndr-ops")
    .setIssuedAt()
    .setExpirationTime(`${cookieOptions.maxAge}s`)
    .sign(signingKey());
}

export async function isOpsUser(request: NextRequest): Promise<boolean> {
  const token = request.cookies.get(sessionCookie)?.value;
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
