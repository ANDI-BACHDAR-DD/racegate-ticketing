import "server-only";
import { inArray, sql } from "drizzle-orm";
import { asServer, type Tx } from "./db/client";
import { categories } from "./db/schema";
import { log } from "./log";
import { availableKey, redis } from "./redis";

/**
 * What PostgreSQL says is still free in each category: places minus confirmed runners minus holds that have not
 * expired yet. This is the number the Redis counter must start from.
 */
export async function availableInDb(tx: Tx, categoryIds: string[]): Promise<Map<string, number>> {
  if (categoryIds.length === 0) return new Map();
  const rows = await tx.execute<{ id: string; available: number }>(sql`
    select c.id, (c.total_quota - c.confirmed_count - count(r.id))::int as available
    from ${categories} c
    left join racegate.registrations r
      on r.category_id = c.id and r.status = 'PENDING_PAYMENT' and r.expires_at > now()
    where ${inArray(sql`c.id`, categoryIds)}
    group by c.id`);
  return new Map(rows.map((r) => [r.id, Math.max(0, Number(r.available))]));
}

export type SyncResult = { synced: boolean; counts: Record<string, number> };

/**
 * Writes the database's numbers into the Redis counters. Run when a category is created or its quota changes, and
 * after the demo reset. It overwrites the counter, so it is not run while a sale is under way: during a sale only the
 * atomic lock script and the release worker change the counter.
 */
export async function syncQuotas(categoryIds: string[]): Promise<SyncResult> {
  const counts = Object.fromEntries(await asServer((tx) => availableInDb(tx, categoryIds)));
  const client = redis();
  if (!client) {
    log("warn", "quota.sync_skipped", { reason: "redis_not_configured", categories: categoryIds.length });
    return { synced: false, counts };
  }
  const pipeline = client.pipeline();
  for (const [id, available] of Object.entries(counts)) pipeline.set(availableKey(id), available);
  if (Object.keys(counts).length > 0) await pipeline.exec();
  return { synced: true, counts };
}

/** The live counters, for the dashboard. Null where Redis has no counter yet, or when Redis is not configured. */
export async function readQuotas(categoryIds: string[]): Promise<Map<string, number | null>> {
  const client = redis();
  if (!client || categoryIds.length === 0) return new Map(categoryIds.map((id) => [id, null]));
  try {
    const values = await client.mget<(string | null)[]>(...categoryIds.map(availableKey));
    return new Map(categoryIds.map((id, i) => [id, values[i] == null ? null : Number(values[i])]));
  } catch (error) {
    log("error", "quota.read_failed", { error });
    return new Map(categoryIds.map((id) => [id, null]));
  }
}
