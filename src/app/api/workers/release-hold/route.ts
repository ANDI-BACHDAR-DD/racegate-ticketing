import { z } from "zod";
import { log } from "@/lib/log";
import { verifyQStash } from "@/lib/qstash";
import { releaseHold, sweepExpired } from "@/lib/registration";

export const dynamic = "force-dynamic";

const body = z.object({ registrationId: z.uuid() });

/**
 * F-07, called by QStash 10 minutes after a hold was taken. Releasing is idempotent, so QStash retries are harmless.
 * It also sweeps a few other expired holds, so PostgreSQL catches up even for holds whose message was lost.
 */
export async function POST(request: Request) {
  const text = await request.text();
  if (!(await verifyQStash(request.headers.get("upstash-signature"), text))) return Response.json({ ok: false }, { status: 401 });
  const parsed = body.safeParse(JSON.parse(text || "null"));
  if (!parsed.success) return Response.json({ ok: false }, { status: 400 });
  const result = await releaseHold(parsed.data.registrationId, "EXPIRED");
  // Early by a few seconds of clock difference: a 503 makes QStash try again shortly.
  if (result.reason === "NOT_EXPIRED") return Response.json({ ok: false, retry: true }, { status: 503 });
  const swept = await sweepExpired(20).catch((error: unknown) => {
    log("error", "release.sweep_failed", { error });
    return 0;
  });
  return Response.json({ ok: true, released: result.released, swept });
}
