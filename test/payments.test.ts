import { Redis } from "@upstash/redis";
import { eq } from "drizzle-orm";
import { importJWK, jwtVerify } from "jose";
import { describe, expect, it } from "vitest";
import { asServer } from "@/lib/db/client";
import { categories, events, promoCodes, registrations } from "@/lib/db/schema";
import { signatureFor } from "@/lib/midtrans";
import { awaitingPayment, handleNotification, simulateSettlement, startPayment } from "@/lib/payments";
import { syncEvents } from "@/lib/quota";
import { passPublicKey } from "@/lib/race-pass";
import { lockSlot, releaseHold, saveRunnerDetails, sweepExpired } from "@/lib/registration";
import { keys } from "@/lib/slots/scripts";
import { race, someIp } from "./support/fixtures";

const direct = new Redis({ url: process.env.UPSTASH_REDIS_REST_URL!, token: "test" });
const available = async (categoryId: string) => Number(await direct.get(keys.available(categoryId)));
const runner = (name = "Sari Lubis") => ({
  runnerName: name, runnerEmail: "sari@example.com", runnerPhone: "081234567890", emergencyContactName: "Budi Lubis",
  emergencyContactPhone: "081311112222", bloodType: "O+", jerseySize: "M",
} as const);

async function openRace(quota: number, { demo = false } = {}) {
  const r = await race(quota);
  if (demo) await asServer((tx) => tx.update(events).set({ isDemo: true }).where(eq(events.id, r.event.id)));
  await syncEvents([r.event.id]);
  return r;
}

/** A locked place with the runner's details saved, ready to pay. */
async function held(r: Awaited<ReturnType<typeof openRace>>, name?: string, now?: number) {
  const lock = await lockSlot({ eventId: r.event.id, categoryId: r.category.id }, someIp(), now);
  if (!now) await saveRunnerDetails(lock.registrationId, runner(name));
  else await asServer((tx) => tx.update(registrations).set({ runnerName: name ?? "Sari Lubis", runnerEmail: "sari@example.com", runnerPhone: "+6281234567890", emergencyContactName: "Budi", emergencyContactPhone: "+6281311112222", bloodType: "O+", jerseySize: "M" }).where(eq(registrations.id, lock.registrationId)));
  return lock;
}

function notify(order: { ticketCode: string; amountIdr: number }, status = "settlement", transactionId = `trx-${order.ticketCode}`, secret = "test-signature-secret") {
  const statusCode = status === "settlement" ? "200" : status === "pending" ? "201" : "202";
  const gross = `${order.amountIdr}.00`;
  return JSON.stringify({ order_id: order.ticketCode, status_code: statusCode, gross_amount: gross, transaction_status: status, transaction_id: transactionId, fraud_status: "accept", signature_key: signatureFor(order.ticketCode, statusCode, gross, secret) });
}

const reg = async (id: string) => (await asServer((tx) => tx.select().from(registrations).where(eq(registrations.id, id))))[0]!;
const confirmedCount = async (id: string) => (await asServer((tx) => tx.select().from(categories).where(eq(categories.id, id))))[0]!.confirmedCount;

describe("Midtrans webhook", () => {
  it("remembers a pending VA or QRIS payment, so the checkout keeps waiting after a reload", async () => {
    const r = await openRace(5);
    const lock = await held(r);
    expect(await awaitingPayment(lock.ticketCode)).toBe(false);
    await handleNotification(notify(lock, "pending"));
    expect(await awaitingPayment(lock.ticketCode)).toBe(true);
    expect((await reg(lock.registrationId)).status).toBe("PENDING_PAYMENT");
  });

  it("confirms a paid hold with the next BIB and a race pass the scanner accepts, keeping the place taken", async () => {
    const r = await openRace(5);
    const lock = await held(r);
    expect(await available(r.category.id)).toBe(4);
    const result = await handleNotification(notify(lock));
    expect(result.confirmation).toEqual({ confirmed: true, bibNumber: "10K-0001" });
    const row = await reg(lock.registrationId);
    expect(row.status).toBe("CONFIRMED");
    const { payload } = await jwtVerify(row.qrToken!, await importJWK(await passPublicKey(), "ES256"));
    expect(payload).toMatchObject({ regId: row.id, bib: "10K-0001", name: "Sari Lubis", cat: "10K Uji" });
    // Consumed, not released: the place stays taken and the hold is gone from the set.
    expect(await available(r.category.id)).toBe(4);
    expect(await direct.zcard(keys.holds(r.category.id))).toBe(0);
  });

  it("gives one BIB however many copies of the settlement arrive, even all at once", async () => {
    const r = await openRace(5);
    const lock = await held(r);
    const results = await Promise.all(Array.from({ length: 5 }, () => handleNotification(notify(lock))));
    expect(results.filter((x) => x.result === "processed")).toHaveLength(1);
    expect(results.filter((x) => x.result === "duplicate")).toHaveLength(4);
    expect(await confirmedCount(r.category.id)).toBe(1);
  });

  it("numbers runners who pay at the same moment one after another, without gaps or repeats", async () => {
    const r = await openRace(5);
    const locks = [await held(r, "Ayu Putri"), await held(r, "Bima Sakti"), await held(r, "Citra Dewi")];
    await Promise.all(locks.map((l) => handleNotification(notify(l))));
    const bibs = await Promise.all(locks.map(async (l) => (await reg(l.registrationId)).bibNumber));
    expect(bibs.sort()).toEqual(["10K-0001", "10K-0002", "10K-0003"]);
  });

  it("processes pending and then settlement for the same transaction", async () => {
    const r = await openRace(5);
    const lock = await held(r);
    expect((await handleNotification(notify(lock, "pending", "trx-1"))).result).toBe("processed");
    expect((await reg(lock.registrationId)).status).toBe("PENDING_PAYMENT");
    expect((await handleNotification(notify(lock, "settlement", "trx-1"))).confirmation?.confirmed).toBe(true);
  });

  it("refuses a forged signature and a changed amount, and ignores orders it does not know", async () => {
    const r = await openRace(5);
    const lock = await held(r);
    await expect(handleNotification(notify(lock, "settlement", "trx-x", "tebakan"))).rejects.toMatchObject({ code: "INVALID_SIGNATURE" });
    await expect(handleNotification(notify({ ...lock, amountIdr: 1 }))).rejects.toMatchObject({ code: "AMOUNT_MISMATCH" });
    expect((await handleNotification(notify({ ticketCode: "test-notification-1234567890", amountIdr: 1000 }))).result).toBe("ignored");
    expect((await reg(lock.registrationId)).status).toBe("PENDING_PAYMENT");
  });

  it("still confirms money that arrives after the hold expired, when a place is free", async () => {
    const r = await openRace(3);
    const lock = await held(r, "Telat Bayar", Date.now() - 11 * 60_000);
    await sweepExpired();
    expect((await reg(lock.registrationId)).status).toBe("EXPIRED");
    expect(await available(r.category.id)).toBe(3);
    expect((await handleNotification(notify(lock))).confirmation?.confirmed).toBe(true);
    expect(await available(r.category.id)).toBe(2);
  });

  it("does not oversell when late money arrives for a category that has since filled up", async () => {
    const r = await openRace(1);
    const late = await held(r, "Telat Bayar", Date.now() - 11 * 60_000);
    const onTime = await held(r, "Tepat Waktu");
    await handleNotification(notify(onTime));
    expect((await handleNotification(notify(late))).confirmation).toEqual({ confirmed: false, reason: "SLOT_LOST" });
    expect(await confirmedCount(r.category.id)).toBe(1);
  });

  it("releases the hold when Midtrans says the payment expired", async () => {
    const r = await openRace(3);
    const lock = await held(r);
    await handleNotification(notify(lock, "expire"));
    expect((await reg(lock.registrationId)).status).toBe("EXPIRED");
    expect(await available(r.category.id)).toBe(3);
  });

  it("does not confirm a hold that was cancelled and whose place was taken again", async () => {
    const r = await openRace(1);
    const lock = await held(r);
    await releaseHold(lock.registrationId, "CANCELLED");
    await held(r, "Pelari Lain");
    expect((await handleNotification(notify(lock))).confirmation?.reason).toBe("SLOT_LOST");
  });
});

describe("demo payment and free places", () => {
  it("settles a demo registration in one click, through the signed webhook path", async () => {
    const r = await openRace(3, { demo: true });
    const lock = await held(r);
    const result = await simulateSettlement(lock.registrationId);
    expect(result.confirmation).toEqual({ confirmed: true, bibNumber: "10K-0001" });
  });

  it("refuses the simulator for real events", async () => {
    const r = await openRace(3);
    const lock = await held(r);
    await expect(simulateSettlement(lock.registrationId)).rejects.toMatchObject({ code: "DEMO_ONLY" });
  });

  it("confirms a place whose promo covers the whole price without asking Midtrans", async () => {
    const r = await race(3);
    await asServer((tx) => tx.insert(promoCodes).values({ eventId: r.event.id, code: "GRATIS", discountType: "PERCENTAGE", discountValue: 100, maxUses: 1 }));
    await syncEvents([r.event.id]);
    const lock = await lockSlot({ eventId: r.event.id, categoryId: r.category.id, promoCode: "GRATIS" }, someIp());
    expect(lock.amountIdr).toBe(0);
    await saveRunnerDetails(lock.registrationId, runner());
    expect(await startPayment(lock.registrationId)).toEqual({ free: true, bibNumber: "10K-0001" });
  });

  it("asks for the runner's details before payment", async () => {
    const r = await openRace(3);
    const lock = await lockSlot({ eventId: r.event.id, categoryId: r.category.id }, someIp());
    await expect(startPayment(lock.registrationId)).rejects.toMatchObject({ code: "DETAILS_MISSING" });
  });
});
