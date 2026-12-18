import "server-only";
import { eq, inArray } from "drizzle-orm";
import { asServer, type Tx } from "@/lib/db/client";
import { categories, events, profiles, promoCodes, registrations, webhookEvents } from "@/lib/db/schema";
import { syncQuotas, type SyncResult } from "@/lib/quota";
import { signRacePass } from "@/lib/race-pass";
import { buildDemo, DEMO_ORGANIZER, type RegistrationRow } from "./data";

/** Inserts in slices, so a large history never hits PostgreSQL's limit on parameters per statement. */
async function insertAll<T extends Record<string, unknown>>(tx: Tx, table: Parameters<Tx["insert"]>[0], rows: T[]) {
  for (let i = 0; i < rows.length; i += 300) await tx.insert(table).values(rows.slice(i, i + 300) as never);
}

/** Every confirmed runner gets a real signed pass, so the scanner can check the seeded runners too. */
async function withPasses(rows: RegistrationRow[]) {
  return Promise.all(rows.map(async ({ categoryName, ...row }) => ({
    ...row,
    qrToken: row.status === "CONFIRMED"
      ? await signRacePass({ regId: row.id!, eventId: row.eventId, bib: row.bibNumber!, name: row.runnerName!, cat: categoryName }, row.createdAt)
      : null,
  })));
}

export type ResetResult = { reset: boolean; redis: SyncResult | null };

/**
 * Rebuilds the demo organizer's events in one transaction, around the current date, then sets the Redis counters
 * from the result. With `olderThanHours` it only runs when the last reset is older than that, so visitors arriving
 * together share one reset.
 */
export async function resetDemo({ organizerId, olderThanHours }: { organizerId: string; olderThanHours?: number }): Promise<ResetResult> {
  const now = new Date();
  const data = buildDemo(now, organizerId);
  // Ids up front: each pass is signed over its registration id before the rows are written.
  for (const row of data.registrations) row.id = crypto.randomUUID();

  const categoryIds = await asServer(async (tx) => {
    const [profile] = await tx.select().from(profiles).where(eq(profiles.id, organizerId)).for("update");
    if (!profile) throw new Error("The demo profile does not exist yet");
    if (olderThanHours && profile.demoResetAt && now.getTime() - profile.demoResetAt.getTime() < olderThanHours * 3_600_000) return null;

    const demoEvents = tx.select({ id: events.id }).from(events).where(eq(events.isDemo, true));
    await tx.delete(webhookEvents).where(inArray(webhookEvents.orderId,
      tx.select({ code: registrations.ticketCode }).from(registrations).where(inArray(registrations.eventId, demoEvents))));
    // Categories, promo codes and registrations go with their event (on delete cascade).
    await tx.delete(events).where(eq(events.isDemo, true));

    await insertAll(tx, events, data.events);
    await insertAll(tx, categories, data.categories);
    await insertAll(tx, promoCodes, data.promos);
    await insertAll(tx, registrations, await withPasses(data.registrations));
    await tx.update(profiles).set({ demoResetAt: now, fullName: DEMO_ORGANIZER }).where(eq(profiles.id, organizerId));
    return data.categories.map((c) => c.id);
  });
  if (!categoryIds) return { reset: false, redis: null };
  return { reset: true, redis: await syncQuotas(categoryIds) };
}
