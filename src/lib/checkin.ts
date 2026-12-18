import "server-only";
import { and, asc, eq, sql } from "drizzle-orm";
import type { JWK } from "jose";
import { z } from "zod";
import { asUser } from "./db/client";
import { categories, events, registrations } from "./db/schema";
import { notFound } from "./errors";
import { passPublicKey } from "./race-pass";

/** Only what the race pack desk needs. No phone numbers, emails or medical details on a staff phone. */
export type Participant = { regId: string; bib: string; name: string; category: string; jerseySize: string | null; checkedInAt: string | null };

export type Manifest = {
  event: { id: string; title: string; location: string; eventDate: string; timezone: string };
  publicKey: JWK;
  generatedAt: string;
  participants: Participant[];
};

/**
 * F-11, "Download Offline Manifest": the confirmed runners of one event and the public key that verifies their passes.
 * It runs as the signed-in organizer, so row-level security returns nothing for someone else's event.
 */
export async function getManifest(userId: string, eventId: string): Promise<Manifest> {
  const data = await asUser(userId, async (tx) => {
    const [event] = await tx.select().from(events).where(eq(events.id, eventId));
    if (!event) return null;
    const rows = await tx.select({
      regId: registrations.id, bib: registrations.bibNumber, name: registrations.runnerName, category: categories.name,
      jerseySize: registrations.jerseySize, checkedInAt: registrations.checkedInAt,
    }).from(registrations).innerJoin(categories, eq(categories.id, registrations.categoryId))
      .where(and(eq(registrations.eventId, eventId), eq(registrations.status, "CONFIRMED")))
      .orderBy(asc(registrations.bibNumber));
    return { event, rows };
  });
  if (!data) throw notFound("Event");
  const { event, rows } = data;
  return {
    event: { id: event.id, title: event.title, location: event.location, eventDate: event.eventDate.toISOString(), timezone: event.timezone },
    publicKey: await passPublicKey(),
    generatedAt: new Date().toISOString(),
    participants: rows.map((r) => ({ regId: r.regId, bib: r.bib ?? "", name: r.name ?? "", category: r.category, jerseySize: r.jerseySize, checkedInAt: r.checkedInAt?.toISOString() ?? null })),
  };
}

export const syncInput = z.object({
  eventId: z.uuid(),
  checkins: z.array(z.object({ regId: z.uuid(), checkedInAt: z.iso.datetime({ offset: true }) })).min(1).max(200),
});

export type SyncResult = {
  regId: string;
  /** CHECKED_IN: this device's check-in stands. ALREADY_CHECKED_IN: another desk was earlier, at checkedInAt. */
  result: "CHECKED_IN" | "ALREADY_CHECKED_IN" | "NOT_FOUND";
  checkedInAt: string | null;
};

/**
 * Check-ins recorded offline, sent when the phone is back online. Two desks may scan the same runner while both are
 * offline; the earliest scan wins, and sending the same batch twice changes nothing, so a retry after a dropped
 * connection is always safe.
 */
export async function syncCheckins(userId: string, input: z.infer<typeof syncInput>, now = new Date()): Promise<SyncResult[]> {
  // One entry per runner, keeping this device's earliest scan. A phone with a clock ahead cannot check in "tomorrow".
  const earliest = new Map<string, Date>();
  for (const c of input.checkins) {
    const at = new Date(Math.min(new Date(c.checkedInAt).getTime(), now.getTime()));
    const seen = earliest.get(c.regId);
    if (!seen || at < seen) earliest.set(c.regId, at);
  }
  return asUser(userId, async (tx) => {
    const [event] = await tx.select({ id: events.id }).from(events).where(eq(events.id, input.eventId));
    if (!event) throw notFound("Event");
    const results: SyncResult[] = [];
    for (const [regId, at] of earliest) {
      const scope = and(eq(registrations.id, regId), eq(registrations.eventId, input.eventId), eq(registrations.status, "CONFIRMED"));
      // Sets the time only if there is none yet or this scan was earlier. The row lock makes two desks take turns.
      const [updated] = await tx.update(registrations).set({ checkedInAt: at })
        .where(and(scope, sql`(${registrations.checkedInAt} is null or ${registrations.checkedInAt} > ${at.toISOString()}::timestamptz)`))
        .returning({ checkedInAt: registrations.checkedInAt });
      if (updated) {
        results.push({ regId, result: "CHECKED_IN", checkedInAt: at.toISOString() });
        continue;
      }
      const [current] = await tx.select({ checkedInAt: registrations.checkedInAt }).from(registrations).where(scope);
      if (!current) results.push({ regId, result: "NOT_FOUND", checkedInAt: null });
      // The same scan sent again is still this desk's check-in.
      else if (current.checkedInAt && current.checkedInAt.getTime() === at.getTime()) results.push({ regId, result: "CHECKED_IN", checkedInAt: at.toISOString() });
      else results.push({ regId, result: "ALREADY_CHECKED_IN", checkedInAt: current.checkedInAt?.toISOString() ?? null });
    }
    return results;
  });
}
