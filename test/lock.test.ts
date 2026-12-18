import { Redis } from "@upstash/redis";
import { eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { asServer } from "@/lib/db/client";
import { promoCodes, registrations } from "@/lib/db/schema";
import { AppError } from "@/lib/errors";
import { syncEvents } from "@/lib/quota";
import { getCheckout, lockSlot, releaseHold, saveRunnerDetails, sweepExpired } from "@/lib/registration";
import { keys } from "@/lib/slots/scripts";
import { race, someIp } from "./support/fixtures";

const direct = new Redis({ url: process.env.UPSTASH_REDIS_REST_URL!, token: "test" });
const available = async (categoryId: string) => Number(await direct.get(keys.available(categoryId)));
const codeOf = (error: unknown) => (error instanceof AppError ? error.code : String(error));

async function openRace(quota: number, extra = {}) {
  const r = await race(quota, "PUBLISHED", extra);
  await syncEvents([r.event.id]);
  return r;
}

const runner = {
  runnerName: "Sari Lubis", runnerEmail: "Sari@Example.com", runnerPhone: "0812 3456 7890", emergencyContactName: "Budi Lubis",
  emergencyContactPhone: "0813-1111-2222", bloodType: "O+", jerseySize: "M",
} as const;

describe("war tiket: the atomic slot lock", () => {
  it("gives 3 places to exactly 3 of 50 simultaneous requests and refuses the rest as sold out", async () => {
    const { event, category } = await openRace(3);
    const ip = someIp();
    const results = await Promise.allSettled(Array.from({ length: 50 }, () => lockSlot({ eventId: event.id, categoryId: category.id }, ip)));
    const won = results.filter((r) => r.status === "fulfilled");
    const lost = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(won).toHaveLength(3);
    expect(new Set(lost.map((r) => codeOf(r.reason)))).toEqual(new Set(["SOLD_OUT"]));
    expect(await available(category.id)).toBe(0);
    const [{ holds }] = await asServer((tx) => tx.execute<{ holds: number }>(sql`select count(*)::int as holds from racegate.registrations where category_id = ${category.id} and status = 'PENDING_PAYMENT'`)) as unknown as [{ holds: number }];
    expect(Number(holds)).toBe(3);
  });

  it("never lets a promo code with 2 uses left be used 3 times, even all at once", async () => {
    const { event, category } = await race(10);
    await asServer((tx) => tx.insert(promoCodes).values({ eventId: event.id, code: "DUAKALI", discountType: "PERCENTAGE", discountValue: 10, maxUses: 2 }));
    await syncEvents([event.id]);
    const ip = someIp();
    const results = await Promise.allSettled(Array.from({ length: 6 }, () => lockSlot({ eventId: event.id, categoryId: category.id, promoCode: "duakali" }, ip)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(2);
    expect(results.filter((r) => r.status === "rejected").map((r) => codeOf((r as PromiseRejectedResult).reason))).toEqual(Array(4).fill("PROMO_USED_UP"));
    // A refused promo gives back nothing it did not take: only the 2 winners hold a place.
    expect(await available(category.id)).toBe(8);
    const [promo] = await asServer((tx) => tx.select().from(promoCodes).where(eq(promoCodes.eventId, event.id)));
    expect(promo!.usedCount).toBe(2);
    expect(await direct.get(keys.promo(event.id, "DUAKALI"))).toBe(0);
  });

  it("refuses an unknown promo code without using up a place", async () => {
    const { event, category } = await openRace(5);
    await expect(lockSlot({ eventId: event.id, categoryId: category.id, promoCode: "NGARANG" }, someIp())).rejects.toMatchObject({ code: "PROMO_INVALID" });
    expect(await available(category.id)).toBe(5);
  });

  it("does not sell a category of an event that is not published", async () => {
    const { event, category } = await race(5, "DRAFT");
    await syncEvents([event.id]);
    await expect(lockSlot({ eventId: event.id, categoryId: category.id }, someIp())).rejects.toMatchObject({ code: "NOT_OPEN" });
  });

  it("gives the place back to Redis when the database refuses the registration", async () => {
    const mine = await openRace(5);
    const other = await openRace(5);
    await expect(lockSlot({ eventId: other.event.id, categoryId: mine.category.id }, someIp())).rejects.toMatchObject({ code: "NOT_OPEN" });
    expect(await available(mine.category.id)).toBe(5);
  });

  it("prices early bird by confirmed runners plus running early-bird holds", async () => {
    const { event, category } = await openRace(10);
    const ip = someIp();
    const prices = [];
    for (let i = 0; i < 3; i++) prices.push((await lockSlot({ eventId: event.id, categoryId: category.id }, ip)).amountIdr);
    expect(prices).toEqual([200_000, 200_000, 250_000]);
  });
});

describe("the 10-minute hold", () => {
  it("heals itself: holds whose time ran out are reclaimed by the next lock, without any worker", async () => {
    const { event, category } = await openRace(2);
    const ip = someIp();
    const elevenMinutesAgo = Date.now() - 11 * 60_000;
    await lockSlot({ eventId: event.id, categoryId: category.id }, ip, elevenMinutesAgo);
    await lockSlot({ eventId: event.id, categoryId: category.id }, ip, elevenMinutesAgo);
    expect(await available(category.id)).toBe(0);
    const fresh = await lockSlot({ eventId: event.id, categoryId: category.id }, ip);
    expect(fresh.placesLeft).toBe(1);
    // The sweep then marks both expired in PostgreSQL, and does not give their places back a second time.
    expect(await sweepExpired()).toBeGreaterThanOrEqual(2);
    expect(await available(category.id)).toBe(1);
  });

  it("releases a hold once, however many times the release is called", async () => {
    const { event, category } = await openRace(4);
    const lock = await lockSlot({ eventId: event.id, categoryId: category.id }, someIp());
    expect(await available(category.id)).toBe(3);
    const results = await Promise.all([releaseHold(lock.registrationId, "CANCELLED"), releaseHold(lock.registrationId, "CANCELLED"), releaseHold(lock.registrationId, "CANCELLED")]);
    expect(results.filter((r) => r.released)).toHaveLength(1);
    expect(await available(category.id)).toBe(4);
  });

  it("gives the promo use back when a hold with a promo code is released", async () => {
    const { event, category } = await race(5);
    await asServer((tx) => tx.insert(promoCodes).values({ eventId: event.id, code: "SATU", discountType: "FIXED_IDR", discountValue: 50_000, maxUses: 1 }));
    await syncEvents([event.id]);
    const lock = await lockSlot({ eventId: event.id, categoryId: category.id, promoCode: "SATU" }, someIp());
    expect(lock.amountIdr).toBe(150_000);
    await releaseHold(lock.registrationId, "CANCELLED");
    expect(await direct.get(keys.promo(event.id, "SATU"))).toBe(1);
    const [promo] = await asServer((tx) => tx.select().from(promoCodes).where(eq(promoCodes.eventId, event.id)));
    expect(promo!.usedCount).toBe(0);
  });

  it("does not expire a hold before its time, even if QStash calls early", async () => {
    const { event, category } = await openRace(3);
    const lock = await lockSlot({ eventId: event.id, categoryId: category.id }, someIp());
    expect(await releaseHold(lock.registrationId, "EXPIRED")).toEqual({ released: false, reason: "NOT_EXPIRED" });
  });
});

describe("runner details", () => {
  it("stores normalised details while the hold runs", async () => {
    const { event, category } = await openRace(3);
    const lock = await lockSlot({ eventId: event.id, categoryId: category.id }, someIp());
    await saveRunnerDetails(lock.registrationId, runner);
    const [row] = await asServer((tx) => tx.select().from(registrations).where(eq(registrations.id, lock.registrationId)));
    expect(row).toMatchObject({ runnerEmail: "sari@example.com", runnerPhone: "+6281234567890", emergencyContactPhone: "+6281311112222" });
  });

  it("asks ultra runners for a qualifying race", async () => {
    const { event, category } = await openRace(3, { requiresQualifier: true });
    const lock = await lockSlot({ eventId: event.id, categoryId: category.id }, someIp());
    await expect(saveRunnerDetails(lock.registrationId, runner)).rejects.toMatchObject({ fields: { qualifierUrl: expect.any(String) } });
    await saveRunnerDetails(lock.registrationId, { ...runner, qualifierUrl: "https://example.com/hasil/123" });
  });

  it("refuses details after the 10 minutes, and the checkout shows the hold as expired", async () => {
    const { event, category } = await openRace(3);
    const lock = await lockSlot({ eventId: event.id, categoryId: category.id }, someIp(), Date.now() - 11 * 60_000);
    await expect(saveRunnerDetails(lock.registrationId, runner)).rejects.toMatchObject({ code: "HOLD_ENDED" });
    expect((await getCheckout(lock.registrationId))?.r.status).toBe("EXPIRED");
  });
});
