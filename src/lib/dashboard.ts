import "server-only";
import { asc, eq, inArray, sql } from "drizzle-orm";
import { asUser } from "./db/client";
import { categories, events, promoCodes, registrations } from "./db/schema";
import { currentPrice } from "./pricing";
import { readQuotas } from "./quota";

/** The organizer's events, each with its categories' numbers and its promo codes. Runs under row-level security. */
export async function organizerOverview(userId: string) {
  const { eventRows, categoryRows, promoRows, counts } = await asUser(userId, async (tx) => {
    const eventRows = await tx.select().from(events).where(eq(events.organizerId, userId))
      // Open registration first, then drafts, then finished events.
      .orderBy(sql`case ${events.status} when 'PUBLISHED' then 0 when 'DRAFT' then 1 else 2 end`, asc(events.eventDate));
    const ids = eventRows.map((e) => e.id);
    if (ids.length === 0) return { eventRows, categoryRows: [], promoRows: [], counts: [] };
    return {
      eventRows,
      categoryRows: await tx.select().from(categories).where(inArray(categories.eventId, ids)).orderBy(asc(categories.distanceKm)),
      promoRows: await tx.select().from(promoCodes).where(inArray(promoCodes.eventId, ids)).orderBy(asc(promoCodes.code)),
      counts: await tx.select({
        categoryId: registrations.categoryId,
        holds: sql<number>`(count(*) filter (where ${registrations.status} = 'PENDING_PAYMENT' and ${registrations.expiresAt} > now()))::int`,
        checkedIn: sql<number>`(count(*) filter (where ${registrations.checkedInAt} is not null))::int`,
      }).from(registrations).where(inArray(registrations.eventId, ids)).groupBy(registrations.categoryId),
    };
  });
  const live = await readQuotas(categoryRows.map((c) => c.id));
  const countsBy = new Map(counts.map((c) => [c.categoryId, c]));

  return eventRows.map((event) => ({
    ...event,
    promos: promoRows.filter((p) => p.eventId === event.id),
    categories: categoryRows.filter((c) => c.eventId === event.id).map((c) => {
      const holds = Number(countsBy.get(c.id)?.holds ?? 0);
      return {
        ...c, ...currentPrice(c), holds, checkedIn: Number(countsBy.get(c.id)?.checkedIn ?? 0),
        availableInDb: c.totalQuota - c.confirmedCount - holds, availableInRedis: live.get(c.id) ?? null,
      };
    }),
  }));
}

export type OverviewEvent = Awaited<ReturnType<typeof organizerOverview>>[number];
