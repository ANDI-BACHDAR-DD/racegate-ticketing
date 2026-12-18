import { eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { asServer, asUser } from "@/lib/db/client";
import { categories, events, registrations, webhookEvents } from "@/lib/db/schema";
import { admin, failsWith, race, signUp, ticket } from "./support/fixtures";

describe("row-level security", () => {
  it("shows an organizer only their own events and runners", async () => {
    const mine = await race();
    const theirs = await race();
    await asServer((tx) => tx.insert(registrations).values({ eventId: theirs.event.id, categoryId: theirs.category.id, ticketCode: ticket(), amountPaidIdr: 1, expiresAt: new Date(Date.now() + 600_000) }));
    const seen = await asUser(mine.organizer.id, async (tx) => ({
      events: await tx.select({ id: events.id }).from(events),
      runners: await tx.select({ id: registrations.id }).from(registrations).where(eq(registrations.eventId, theirs.event.id)),
    }));
    expect(seen.events.map((e) => e.id)).toEqual([mine.event.id]);
    expect(seen.runners).toHaveLength(0);
  });

  it("refuses an event created in another organizer's name", async () => {
    const me = await signUp();
    const other = await signUp();
    expect(await failsWith(asUser(me.id, (tx) => tx.insert(events).values({ organizerId: other.id, title: "Palsu", slug: "palsu-event", location: "Bantul", eventDate: new Date() })))).toBe("42501");
  });

  it("leaves the confirmed count to the server, even for the event's own organizer", async () => {
    const { organizer, category } = await race();
    expect(await failsWith(asUser(organizer.id, (tx) => tx.update(categories).set({ confirmedCount: 0 }).where(eq(categories.id, category.id))))).toBe("42501");
  });

  it("gives Supabase's browser roles nothing", async () => {
    await race();
    expect(await failsWith(admin.begin(async (tx) => {
      await tx`set local role authenticated`;
      await tx`select * from racegate.registrations`;
    }))).toBe("42501");
  });

  it("does not let an organizer read another event's categories by id", async () => {
    const mine = await race();
    const theirs = await race();
    const rows = await asUser(mine.organizer.id, (tx) => tx.select().from(categories).where(sql`${categories.id} = ${theirs.category.id}`));
    expect(rows).toHaveLength(0);
  });

  it("lets the server delete only webhook events that belong to demo orders", async () => {
    await asServer((tx) => tx.insert(webhookEvents).values({ externalTransactionId: "trx-nyata", transactionStatus: "settlement", orderId: "RG-NYATA00001", payload: {} }));
    await asServer((tx) => tx.delete(webhookEvents).where(eq(webhookEvents.externalTransactionId, "trx-nyata")));
    const [row] = await admin`select count(*)::int as n from racegate.webhook_events where external_transaction_id = 'trx-nyata'`;
    expect(row!.n).toBe(1);
  });

  it("protects the shared demo login from a password or email change", async () => {
    const demo = await signUp("Demo", { demo: true, app: "racegate" });
    expect(await failsWith(admin`update auth.users set email = 'milikku@example.com' where id = ${demo.id}`)).toBe("P0001");
  });
});
