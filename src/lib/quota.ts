import "server-only";
import { inArray, sql } from "drizzle-orm";
import { asServer, type Tx } from "./db/client";
import { categories, events } from "./db/schema";
import { log } from "./log";
import { availableKey, redis } from "./redis";
import { keys } from "./slots/scripts";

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
 * Rebuilds the Redis state of whole events from PostgreSQL: the place counters and the hold sets of published events,
 * and the use counters of their active promo codes. Draft and closed events get no counters, so nothing can be locked.
 *
 * It overwrites the counters, so it only runs when nothing is on sale yet or after the demo reset. During a sale only
 * the Lua scripts change them.
 */
export async function syncEvents(eventIds: string[]): Promise<SyncResult> {
  if (eventIds.length === 0) return { synced: false, counts: {} };
  const state = await asServer(async (tx) => {
    const rows = await tx.select({ id: categories.id, eventId: categories.eventId, status: events.status })
      .from(categories).innerJoin(events, sql`${events.id} = ${categories.eventId}`).where(inArray(categories.eventId, eventIds));
    const open = rows.filter((r) => r.status === "PUBLISHED");
    const available = await availableInDb(tx, open.map((r) => r.id));
    const holds = await tx.execute<{ id: string; category_id: string; expires_ms: string; event_id: string; code: string | null }>(sql`
      select r.id, r.category_id, r.event_id, (extract(epoch from r.expires_at) * 1000)::bigint::text as expires_ms, p.code
      from racegate.registrations r left join racegate.promo_codes p on p.id = r.promo_code_id
      where ${inArray(sql`r.event_id`, eventIds)} and r.status = 'PENDING_PAYMENT' and r.expires_at > now()`);
    const promos = await tx.execute<{ event_id: string; code: string; remaining: number; open: boolean }>(sql`
      select p.event_id, p.code, (p.max_uses - p.used_count)::int as remaining, (p.is_active and e.status = 'PUBLISHED') as open
      from racegate.promo_codes p join racegate.events e on e.id = p.event_id
      where ${inArray(sql`p.event_id`, eventIds)}`);
    return { rows, available, holds, promos };
  });
  const counts = Object.fromEntries(state.available);
  const client = redis();
  if (!client) {
    log("warn", "quota.sync_skipped", { reason: "redis_not_configured", events: eventIds.length });
    return { synced: false, counts };
  }
  const pipeline = client.pipeline();
  for (const row of state.rows) {
    pipeline.del(keys.available(row.id), keys.holds(row.id));
    if (state.available.has(row.id)) pipeline.set(keys.available(row.id), state.available.get(row.id)!);
  }
  for (const h of state.holds) {
    const promoKey = h.code ? keys.promo(h.event_id, h.code) : "";
    pipeline.zadd(keys.holds(h.category_id), { score: Number(h.expires_ms), member: keys.member(h.id, promoKey) });
  }
  for (const p of state.promos) {
    const key = keys.promo(p.event_id, p.code);
    if (p.open) pipeline.set(key, Math.max(0, Number(p.remaining)));
    else pipeline.del(key);
  }
  await pipeline.exec();
  return { synced: true, counts };
}

/** The live counters, for the dashboard. Null where Redis has no counter, or when Redis is not configured. */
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
