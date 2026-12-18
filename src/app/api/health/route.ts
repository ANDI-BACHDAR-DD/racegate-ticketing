import { sql } from "drizzle-orm";
import { asServer } from "@/lib/db/client";
import { log } from "@/lib/log";
import { qstashTokenShape } from "@/lib/qstash";
import { redis } from "@/lib/redis";

export const dynamic = "force-dynamic";

/** For checks after a deploy: can the server reach PostgreSQL and Redis, and is the QStash token well formed? No secrets. */
export async function GET() {
  const checks = { database: false, redis: false };
  try {
    await asServer((tx) => tx.execute(sql`select 1`));
    checks.database = true;
  } catch (error) {
    log("error", "health.database_failed", { error });
  }
  try {
    checks.redis = (await redis()?.ping()) === "PONG";
  } catch (error) {
    log("error", "health.redis_failed", { error });
  }
  return Response.json({ ...checks, qstashToken: qstashTokenShape() }, { status: checks.database ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
