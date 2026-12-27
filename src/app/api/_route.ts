import type { NextRequest } from "next/server";
import { z } from "zod";
import { isOpsUser } from "@/lib/auth";
import { ConversationBusyError, NotFoundError, PromiseError, TakeoverRequiredError } from "@/lib/db/lease";
import { TmsError } from "@/lib/tms/client";

export type IdContext = { params: Promise<{ id: string }> };
export const messageBody = z.object({ text: z.string().trim().min(1) });
export const awb = z.string().trim().min(1);
class InvalidRequest extends Error {}

export function parse<T>(schema: z.ZodType<T>, input: unknown) {
  const result = schema.safeParse(input);
  if (!result.success) throw new InvalidRequest();
  return result.data;
}

export async function readBody<T>(request: Request, schema: z.ZodType<T>) {
  return parse(schema, await request.json().catch(() => undefined));
}

export function errorResponse(status: number, error: string) {
  return Response.json({ error }, { status });
}

export async function api(work: () => Promise<unknown>) {
  try {
    const result = await work();
    if (result instanceof Response) return result;
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof InvalidRequest) return errorResponse(400, "Invalid request");
    if (error instanceof NotFoundError) return errorResponse(404, "Not found");
    if (error instanceof ConversationBusyError) {
      if (error.channel === "eval") return errorResponse(503, error.message);
      return Response.json({ error: error.message, retryable: true }, { status: 409 });
    }
    if (error instanceof PromiseError) {
      return errorResponse(422, "Not sent. We can’t promise a refund, discount or free delivery in this chat.");
    }
    if (error instanceof TakeoverRequiredError) return errorResponse(409, "Take over before replying.");
    if (error instanceof TmsError) return errorResponse(error.retryable ? 502 : error.status, error.code);
    // Database and provider errors can contain query parameters or customer data.
    return errorResponse(500, "Internal server error");
  }
}

export async function ops(request: NextRequest, work: () => Promise<unknown>) {
  if (!await isOpsUser(request)) return errorResponse(401, "Unauthorized");
  return api(work);
}
