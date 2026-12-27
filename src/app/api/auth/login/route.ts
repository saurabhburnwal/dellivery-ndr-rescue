import { NextResponse } from "next/server";
import { z } from "zod";
import { cookieOptions, login, sessionCookie } from "@/lib/auth";
import { api, errorResponse, readBody } from "../../_route";

export const runtime = "nodejs";

const credentials = z.object({ email: z.string().trim().email(), password: z.string().min(1) });

export async function POST(request: Request) {
  return api(async () => {
    const { email, password } = await readBody(request, credentials);
    const token = await login(email, password);
    if (!token) return errorResponse(401, "Invalid credentials");
    const response = NextResponse.json({ ok: true });
    response.cookies.set(sessionCookie, token, cookieOptions);
    return response;
  });
}
