import { eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { asServer } from "@/lib/db/client";
import { categories, promoCodes, registrations, webhookEvents } from "@/lib/db/schema";
import { failsWith, race, ticket } from "./support/fixtures";

const soon = () => new Date(Date.now() + 10 * 60_000);

describe("database guards", () => {
  it("never records more confirmed runners than a category has places", async () => {
    const { category } = await race(2);
    await asServer((tx) => tx.update(categories).set({ confirmedCount: 2 }).where(eq(categories.id, category.id)));
    expect(await failsWith(asServer((tx) => tx.update(categories).set({ confirmedCount: sql`${categories.confirmedCount} + 1` }).where(eq(categories.id, category.id))))).toBe("23514");
  });

  it("refuses a confirmed registration without its BIB, pass or runner details", async () => {
    const { event, category } = await race();
    const row = { eventId: event.id, categoryId: category.id, ticketCode: ticket(), amountPaidIdr: 250_000, expiresAt: soon(), status: "CONFIRMED" as const };
    expect(await failsWith(asServer((tx) => tx.insert(registrations).values(row)))).toBe("23514");
  });

  it("refuses a category that belongs to another event", async () => {
    const a = await race();
    const b = await race();
    expect(await failsWith(asServer((tx) => tx.insert(registrations).values({ eventId: a.event.id, categoryId: b.category.id, ticketCode: ticket(), amountPaidIdr: 1, expiresAt: soon() })))).toBe("23503");
  });

  it("refuses two runners with the same BIB in one event", async () => {
    const { event, category } = await race();
    const confirmed = (code: string) => ({
      eventId: event.id, categoryId: category.id, ticketCode: code, amountPaidIdr: 250_000, expiresAt: soon(), status: "CONFIRMED" as const,
      bibNumber: "10K-0001", qrToken: "x", runnerName: "Pelari", runnerEmail: "a@example.com", runnerPhone: "+6281234567890",
      emergencyContactName: "Kontak", emergencyContactPhone: "+6281234567891", bloodType: "O+", jerseySize: "M",
    });
    await asServer((tx) => tx.insert(registrations).values(confirmed(ticket())));
    expect(await failsWith(asServer((tx) => tx.insert(registrations).values(confirmed(ticket()))))).toBe("23505");
  });

  it("keeps promo usage within its limit and percentages within 100", async () => {
    const { event } = await race();
    expect(await failsWith(asServer((tx) => tx.insert(promoCodes).values({ eventId: event.id, code: "LEBIH", discountType: "PERCENTAGE", discountValue: 120, maxUses: 5 })))).toBe("23514");
    const [promo] = await asServer((tx) => tx.insert(promoCodes).values({ eventId: event.id, code: "LIMA", discountType: "FIXED_IDR", discountValue: 50_000, maxUses: 5, usedCount: 5 }).returning());
    expect(await failsWith(asServer((tx) => tx.update(promoCodes).set({ usedCount: 6 }).where(eq(promoCodes.id, promo!.id))))).toBe("23514");
  });

  it("logs a Midtrans notification once per status of a transaction", async () => {
    const event = (status: string) => ({ externalTransactionId: "trx-uji-1", transactionStatus: status, orderId: "RG-UJI", payload: { status } });
    await asServer((tx) => tx.insert(webhookEvents).values(event("pending")));
    await asServer((tx) => tx.insert(webhookEvents).values(event("settlement")));
    expect(await failsWith(asServer((tx) => tx.insert(webhookEvents).values(event("settlement"))))).toBe("23505");
  });
});
