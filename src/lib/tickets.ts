import "server-only";
import { and, eq } from "drizzle-orm";
import { asServer } from "./db/client";
import { categories, events, registrations } from "./db/schema";
import { TIMEZONE_LABEL } from "./events";

/** RG- and ten characters from a 32-letter alphabet: about 50 bits, too many to guess one ticket from outside. */
export const TICKET_CODE = /^RG-[A-HJ-NP-Z2-9]{10}$/;

/**
 * F-10, the digital race pass. The ticket code is the key to the page, like the code printed on a paper ticket, so it
 * shows only what a race pass shows: no phone number, email or medical details.
 */
export async function getRacePass(ticketCode: string) {
  if (!TICKET_CODE.test(ticketCode)) return null;
  const [row] = await asServer((tx) => tx.select({
    ticketCode: registrations.ticketCode, bib: registrations.bibNumber, name: registrations.runnerName, jerseySize: registrations.jerseySize,
    qrToken: registrations.qrToken, checkedInAt: registrations.checkedInAt,
    category: categories.name, bibPrefix: categories.bibPrefix, distanceKm: categories.distanceKm, elevationGainM: categories.elevationGainM, cutOffHours: categories.cutOffHours,
    event: { title: events.title, slug: events.slug, location: events.location, eventDate: events.eventDate, timezone: events.timezone, isDemo: events.isDemo },
  }).from(registrations).innerJoin(categories, eq(categories.id, registrations.categoryId)).innerJoin(events, eq(events.id, registrations.eventId))
    .where(and(eq(registrations.ticketCode, ticketCode), eq(registrations.status, "CONFIRMED"))));
  if (!row || !row.qrToken || !row.bib) return null;
  return { ...row, bib: row.bib, qrToken: row.qrToken, timezoneLabel: TIMEZONE_LABEL[row.event.timezone as keyof typeof TIMEZONE_LABEL] ?? "WIB" };
}
export type RacePass = NonNullable<Awaited<ReturnType<typeof getRacePass>>>;
