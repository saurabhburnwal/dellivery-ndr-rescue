import { NextResponse, type NextRequest } from "next/server";
import { isOpsUser } from "@/lib/auth";

export async function middleware(request: NextRequest) {
  if (await isOpsUser(request)) return NextResponse.next();
  if (request.nextUrl.pathname.startsWith("/api/ops")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const login = request.nextUrl.pathname === "/console/demo" ? "/login?next=demo" : "/login";
  return NextResponse.redirect(new URL(login, request.url));
}

export const config = { runtime: "nodejs", matcher: ["/console/:path*", "/api/ops/:path*"] };
