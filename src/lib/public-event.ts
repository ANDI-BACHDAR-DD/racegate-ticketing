import "server-only";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { asServer } from "./db/client";
import { categories, events, registrations } from "./db/schema";
import { TIMEZONE_LABEL } from "./events";
import { readQuotas } from "./quota";

/** A published or closed event as runners see it. Drafts do not exist for the public. */
export async function getPublicEvent(slug: string) {
  const data = await asServer(async (tx) => {
    const [event] = await tx.select().from(events).where(and(eq(events.slug, slug), inArray(events.status, ["PUBLISHED", "CLOSED"])));
    if (!event) return null;
    const rows = await tx.select().from(categories).where(eq(categories.eventId, event.id)).orderBy(asc(categories.distanceKm));
    const earlyHolds = await tx.select({ categoryId: registrations.categoryId, n: sql<number>`count(*)::int` }).from(registrations)
      .where(sql`${registrations.eventId} = ${event.id} and ${registrations.status} = 'PENDING_PAYMENT' and ${registrations.expiresAt} > now() and ${registrations.earlyBird}`)
      .groupBy(registrations.categoryId);
    return { event, rows, earlyHolds: new Map(earlyHolds.map((h) => [h.categoryId, Number(h.n)])) };
  });
  if (!data) return null;
  const live = await readQuotas(data.rows.map((c) => c.id));
  return {
    event: { ...data.event, timezoneLabel: TIMEZONE_LABEL[data.event.timezone as keyof typeof TIMEZONE_LABEL] ?? "WIB" },
    categories: data.rows.map((c) => {
      // The same rule as the lock: early bird while confirmed runners plus running early-bird holds are under quota.
      const earlyTaken = c.confirmedCount + (data.earlyHolds.get(c.id) ?? 0);
      const earlyBird = earlyTaken < c.earlyBirdQuota;
      return {
        id: c.id, name: c.name, bibPrefix: c.bibPrefix, distanceKm: c.distanceKm, elevationGainM: c.elevationGainM, cutOffHours: c.cutOffHours,
        totalQuota: c.totalQuota, requiresQualifier: c.requiresQualifier, regularPriceIdr: c.regularPriceIdr,
        earlyBird, priceIdr: earlyBird ? c.earlyBirdPriceIdr : c.regularPriceIdr, earlyBirdLeft: Math.max(0, c.earlyBirdQuota - earlyTaken),
        available: live.get(c.id) ?? null,
      };
    }),
  };
}
export type PublicEvent = NonNullable<Awaited<ReturnType<typeof getPublicEvent>>>;

/** "Kamis, 15 April 2027, 05.00 WITA" in the event's own time zone. */
export function formatRaceStart(date: Date, timezone: string, label: string): string {
  const day = new Intl.DateTimeFormat("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: timezone }).format(date);
  const time = new Intl.DateTimeFormat("id-ID", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: timezone }).format(date).replace(":", ".");
  return `${day}, ${time} ${label}`;
}
