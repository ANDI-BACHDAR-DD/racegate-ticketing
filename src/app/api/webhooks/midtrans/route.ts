import { AppError } from "@/lib/errors";
import { toFailure } from "@/lib/http";
import { log } from "@/lib/log";
import { handleNotification } from "@/lib/payments";

export const dynamic = "force-dynamic";

/**
 * F-09. Midtrans retries until it gets a 2xx, so a duplicate or an unknown order is answered 200. A bad signature or
 * amount is answered 4xx, and anything unexpected 500, so Midtrans tries again later.
 */
export async function POST(request: Request) {
  const text = await request.text();
  if (text.length > 64 * 1024) return Response.json({ ok: false }, { status: 413 });
  try {
    return Response.json({ ok: true, ...(await handleNotification(text)) });
  } catch (error) {
    const { status, body } = toFailure(error);
    if (!(error instanceof AppError)) log("error", "webhook.failed", { error });
    return Response.json(body, { status });
  }
}
