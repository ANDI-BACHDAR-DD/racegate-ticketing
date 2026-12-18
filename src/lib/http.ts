import { z } from "zod";
import { AppError } from "./errors";
import { log } from "./log";

export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string; fields?: Record<string, string> } };

const MAX_BODY = 64 * 1024;

export function fieldErrors(error: z.ZodError): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) fields[issue.path.join(".") || "form"] ??= issue.message;
  return fields;
}

export function toFailure(error: unknown): { status: number; body: Extract<ApiResult<never>, { ok: false }> } {
  if (error instanceof z.ZodError) {
    return { status: 422, body: { ok: false, error: { code: "INVALID_INPUT", message: "Periksa lagi isian yang ditandai.", fields: fieldErrors(error) } } };
  }
  if (error instanceof AppError) {
    return { status: error.status, body: { ok: false, error: { code: error.code, message: error.message, ...(error.fields && { fields: error.fields }) } } };
  }
  return { status: 500, body: { ok: false, error: { code: "INTERNAL", message: "Terjadi kesalahan di server. Coba lagi sebentar lagi." } } };
}

/** Wraps a route handler with one response shape, one error policy and one log line for failures. */
export function route<A extends unknown[]>(name: string, handler: (request: Request, ...args: A) => Promise<unknown>) {
  return async (request: Request, ...args: A): Promise<Response> => {
    const headers = { "Cache-Control": "private, no-store" };
    try {
      const data = await handler(request, ...args);
      return data instanceof Response ? data : Response.json({ ok: true, data } satisfies ApiResult<unknown>, { headers });
    } catch (error) {
      const { status, body } = toFailure(error);
      if (status >= 500) log("error", "route.failed", { route: name, requestId: request.headers.get("x-vercel-id"), error });
      return Response.json(body, { status, headers });
    }
  };
}

export async function readJson<T>(request: Request, schema: z.ZodType<T>): Promise<T> {
  const text = await request.text();
  if (text.length > MAX_BODY) throw new AppError(413, "TOO_LARGE", "Data yang dikirim terlalu besar.");
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new AppError(400, "INVALID_JSON", "Format data tidak valid.");
  }
  return schema.parse(body);
}
