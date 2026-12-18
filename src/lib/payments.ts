import "server-only";
import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { asServer, pgCode, type Tx } from "./db/client";
import { categories, events, promoCodes, registrations, webhookEvents } from "./db/schema";
import { appUrl } from "./env";
import { AppError, notFound } from "./errors";
import { log } from "./log";
import { createSnapToken, midtransConfig, signatureFor, snapScriptUrl, verifySignature } from "./midtrans";
import { signRacePass } from "./race-pass";
import { redis } from "./redis";
import { releaseHold } from "./registration";
import { keys, slotScripts } from "./slots/scripts";

const notification = z.object({
  // Real order ids are 13 characters, but Midtrans' own test notifications use longer ones.
  order_id: z.string().min(1).max(128),
  status_code: z.string().min(1).max(5),
  gross_amount: z.string().regex(/^\d+(\.\d{1,2})?$/),
  signature_key: z.string().min(1).max(256),
  transaction_id: z.string().min(1).max(100),
  transaction_status: z.string().min(1).max(40),
  fraud_status: z.string().max(40).optional(),
});

type Outcome = "SETTLEMENT" | "PENDING" | "EXPIRE" | "CANCEL" | null;

/** Midtrans statuses, reduced to what changes a registration. Refunds and the like are recorded but change nothing. */
export function outcomeOf(status: string, fraud?: string): Outcome {
  switch (status) {
    case "settlement": return "SETTLEMENT";
    // A card capture with a fraud challenge is not money yet: it waits for a later settlement.
    case "capture": return fraud === undefined || fraud === "accept" ? "SETTLEMENT" : "PENDING";
    case "pending": return "PENDING";
    case "expire": return "EXPIRE";
    case "cancel":
    case "deny": return "CANCEL";
    default: return null;
  }
}

type Confirmation = { confirmed: boolean; bibNumber?: string; reason?: "ALREADY" | "MISSING_DETAILS" | "SLOT_LOST" | "CATEGORY_FULL" };

/**
 * Turns a paid hold into a runner, inside the caller's transaction:
 * 1. The hold leaves the Redis set without giving its place back ("consume"). If it had already expired and been
 *    reclaimed by the lock script, a free place is taken instead; if there is none, the runner is not confirmed.
 * 2. confirmed_count goes up by one on the row-locked category. Its new value is the BIB sequence number, so BIBs are
 *    sequential and unique, and the check constraint refuses a runner beyond the quota.
 * 3. The race pass is signed over the registration id and the BIB.
 * Redis changes before the database commits: if the commit then fails, a place is lost (undersold), never doubled.
 */
async function confirmRegistration(tx: Tx, registrationId: string): Promise<Confirmation> {
  const [row] = await tx.select({ r: registrations, category: categories, code: promoCodes.code }).from(registrations)
    .innerJoin(categories, eq(categories.id, registrations.categoryId)).leftJoin(promoCodes, eq(promoCodes.id, registrations.promoCodeId))
    .where(eq(registrations.id, registrationId));
  if (!row) throw notFound("Pendaftaran");
  const { r, category } = row;
  if (r.status === "CONFIRMED") return { confirmed: true, bibNumber: r.bibNumber ?? undefined, reason: "ALREADY" };
  if (!r.runnerName || !r.runnerEmail || !r.runnerPhone || !r.emergencyContactName || !r.emergencyContactPhone || !r.bloodType || !r.jerseySize) {
    log("error", "payment.missing_details", { registrationId });
    return { confirmed: false, reason: "MISSING_DETAILS" };
  }

  const client = redis();
  if (!client) throw new AppError(503, "REDIS_UNAVAILABLE", "Pembayaran sedang tidak bisa diproses.");
  const scripts = slotScripts(client);
  const promoKey = row.code ? keys.promo(r.eventId, row.code) : "";
  const stillHeld = r.status === "PENDING_PAYMENT" && (await scripts.release({ categoryId: category.id, registrationId, promoKey, mode: "consume" })) === 1;
  if (!stillHeld) {
    if ((await scripts.take(category.id)) !== 1) {
      log("error", "payment.paid_after_slot_lost", { registrationId, status: r.status });
      return { confirmed: false, reason: "SLOT_LOST" };
    }
    // The expired hold gave its promo use back to Redis too; the payment takes it again.
    if (promoKey) await scripts.adjust(promoKey, -1);
  }

  let sequence: number;
  try {
    // A savepoint, so a full category leaves the webhook record in place instead of rolling everything back.
    [{ sequence }] = await tx.transaction((sp) => sp.update(categories).set({ confirmedCount: sql`${categories.confirmedCount} + 1` })
      .where(eq(categories.id, category.id)).returning({ sequence: categories.confirmedCount })) as [{ sequence: number }];
  } catch (error) {
    if (pgCode(error) !== "23514") throw error;
    log("error", "payment.category_full", { registrationId, categoryId: category.id });
    return { confirmed: false, reason: "CATEGORY_FULL" };
  }
  const bibNumber = `${category.bibPrefix}-${String(sequence).padStart(4, "0")}`;
  const qrToken = await signRacePass({ regId: r.id, eventId: r.eventId, bib: bibNumber, name: r.runnerName, cat: category.name });
  // A promo use stays counted: a hold that had given it back (expired) takes it again with the payment.
  if (r.promoCodeId && r.status !== "PENDING_PAYMENT") await tx.update(promoCodes).set({ usedCount: sql`least(${promoCodes.usedCount} + 1, ${promoCodes.maxUses})` }).where(eq(promoCodes.id, r.promoCodeId));
  await tx.update(registrations).set({ status: "CONFIRMED", bibNumber, qrToken }).where(eq(registrations.id, registrationId));
  return { confirmed: true, bibNumber };
}

export type WebhookResult = { result: "processed" | "duplicate" | "ignored"; orderId: string; confirmation?: Confirmation };

/**
 * F-09, one Midtrans notification:
 * 1. The SHA-512 signature proves Midtrans sent it with our key and nobody changed the order, status or amount.
 * 2. The registration row is locked, so copies of one notification are handled one after the other.
 * 3. The event is recorded under (transaction, status) in the same transaction that confirms the runner and assigns
 *    the BIB. A copy that was already recorded stops there, so a runner never gets two BIB numbers.
 */
export async function handleNotification(rawBody: string): Promise<WebhookResult> {
  const config = midtransConfig();
  if (!config) throw new AppError(503, "PAYMENT_DISABLED", "Pembayaran online belum diaktifkan.");
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    log("warn", "webhook.invalid_json", { length: rawBody.length });
    throw new AppError(400, "INVALID_JSON", "Format data tidak valid.");
  }
  const result = notification.safeParse(parsed);
  if (!result.success) {
    // Field names only, never values, so a rejected notification can be diagnosed from the logs.
    const fields = parsed && typeof parsed === "object" ? Object.keys(parsed) : [];
    log("warn", "webhook.invalid_notification", { fields, problems: result.error.issues.map((i) => i.path.join(".")) });
    throw new AppError(400, "INVALID_NOTIFICATION", "Notifikasi tidak lengkap.");
  }
  const n = result.data;
  if (!verifySignature({ orderId: n.order_id, statusCode: n.status_code, grossAmount: n.gross_amount, signature: n.signature_key }, config.signatureKey)) {
    log("warn", "webhook.bad_signature", { orderId: n.order_id });
    throw new AppError(401, "INVALID_SIGNATURE", "Tanda tangan notifikasi tidak cocok.");
  }
  const outcome = outcomeOf(n.transaction_status, n.fraud_status);

  const handled = await asServer(async (tx) => {
    const [locked] = await tx.select({ id: registrations.id, status: registrations.status, amount: registrations.amountPaidIdr })
      .from(registrations).where(eq(registrations.ticketCode, n.order_id)).for("update");
    // Midtrans also sends test notifications from its dashboard. Answering 200 stops it from retrying them.
    if (!locked) {
      log("info", "webhook.unknown_order", { orderId: n.order_id, status: n.transaction_status });
      return { result: "ignored" as const };
    }
    if (Number(n.gross_amount) !== locked.amount) {
      log("error", "webhook.amount_mismatch", { orderId: n.order_id });
      throw new AppError(400, "AMOUNT_MISMATCH", "Nominal pembayaran tidak sesuai.");
    }
    const recorded = await tx.insert(webhookEvents).values({
      externalTransactionId: n.transaction_id, transactionStatus: n.transaction_status, orderId: n.order_id, payload: parsed as Record<string, unknown>,
    }).onConflictDoNothing().returning({ id: webhookEvents.id });
    if (recorded.length === 0) return { result: "duplicate" as const };
    if (outcome === "SETTLEMENT") return { result: "processed" as const, confirmation: await confirmRegistration(tx, locked.id) };
    if ((outcome === "EXPIRE" || outcome === "CANCEL") && locked.status === "PENDING_PAYMENT") return { result: "processed" as const, release: { id: locked.id, ending: outcome === "EXPIRE" ? "EXPIRED" as const : "CANCELLED" as const } };
    return { result: "processed" as const };
  });
  // After commit, through the same idempotent release as QStash and the cancel button.
  if ("release" in handled && handled.release) await releaseHold(handled.release.id, handled.release.ending, new Date(), { early: true });
  return { result: handled.result, orderId: n.order_id, ...("confirmation" in handled && handled.confirmation && { confirmation: handled.confirmation }) };
}

/** What the checkout needs to pay: a hold that is still running, with every runner detail filled in. */
async function payable(registrationId: string) {
  const [row] = await asServer((tx) => tx.select({ r: registrations, category: categories, event: events }).from(registrations)
    .innerJoin(categories, eq(categories.id, registrations.categoryId)).innerJoin(events, eq(events.id, registrations.eventId))
    .where(eq(registrations.id, registrationId)));
  if (!row) throw notFound("Pendaftaran");
  if (row.r.status === "CONFIRMED") throw new AppError(409, "ALREADY_PAID", "Pendaftaran ini sudah lunas.");
  if (row.r.status !== "PENDING_PAYMENT" || row.r.expiresAt <= new Date()) throw new AppError(410, "HOLD_ENDED", "Waktu 10 menit sudah habis. Slot dilepas kembali ke publik.");
  if (!row.r.runnerName || !row.r.runnerEmail || !row.r.runnerPhone) throw new AppError(409, "DETAILS_MISSING", "Simpan data pelari dulu sebelum membayar.");
  return row;
}

export type Payment = { free: true; bibNumber: string } | { free: false; token: string; clientKey: string; scriptUrl: string };

/**
 * F-08: a Snap token for the hold. Cached in Redis for the rest of the hold, because Midtrans refuses a second
 * transaction with the same order id, and a runner may open the popup more than once.
 */
export async function startPayment(registrationId: string): Promise<Payment> {
  const { r, category, event } = await payable(registrationId);
  // A promo that covers the whole price: nothing to pay, so the runner is confirmed straight away.
  if (r.amountPaidIdr === 0) {
    const confirmation = await asServer(async (tx) => {
      await tx.select({ id: registrations.id }).from(registrations).where(eq(registrations.id, registrationId)).for("update");
      return confirmRegistration(tx, registrationId);
    });
    if (!confirmation.confirmed || !confirmation.bibNumber) throw new AppError(409, "NOT_CONFIRMED", "Pendaftaran gratis ini belum bisa dikonfirmasi.");
    return { free: true, bibNumber: confirmation.bibNumber };
  }
  const config = midtransConfig();
  if (!config) throw new AppError(503, "PAYMENT_DISABLED", "Pembayaran online belum diaktifkan di server ini.");
  const client = redis();
  const cacheKey = `snap:${registrationId}`;
  const cached = await client?.get<string>(cacheKey);
  const base = { free: false as const, clientKey: config.clientKey, scriptUrl: snapScriptUrl(config.production) };
  if (cached) return { ...base, token: String(cached) };

  const minutesLeft = Math.floor((r.expiresAt.getTime() - Date.now()) / 60_000);
  if (minutesLeft < 1) throw new AppError(410, "HOLD_ENDED", "Waktu yang tersisa tidak cukup untuk membayar. Coba amankan slot lagi.");
  const token = await createSnapToken(config, {
    orderId: r.ticketCode, grossAmount: r.amountPaidIdr,
    // Payment closes a minute before the hold ends, so nobody pays for a place they no longer hold.
    expiryMinutes: Math.max(1, minutesLeft - 1),
    items: [{ id: category.id, name: `${event.title} ${category.name}`, price: r.amountPaidIdr, quantity: 1 }],
    customer: { name: r.runnerName!, phone: r.runnerPhone, email: r.runnerEmail },
    finishUrl: appUrl(`/events/${event.slug}/register/${registrationId}`),
    notificationUrl: appUrl("/api/webhooks/midtrans"),
  });
  await client?.set(cacheKey, token, { px: Math.max(1000, r.expiresAt.getTime() - Date.now()) });
  return { ...base, token };
}

/**
 * The demo's one-click payment: a settlement notification signed with our own key, handed to the same handler the
 * webhook runs, signature check included. Only for the demo's events and only against the Midtrans sandbox.
 */
export async function simulateSettlement(registrationId: string): Promise<WebhookResult> {
  const config = midtransConfig();
  if (!config) throw new AppError(503, "PAYMENT_DISABLED", "Pembayaran online belum diaktifkan di server ini.");
  if (config.production) throw new AppError(403, "SANDBOX_ONLY", "Simulasi pembayaran hanya tersedia di mode sandbox.");
  const { r, event } = await payable(registrationId);
  if (!event.isDemo) throw new AppError(403, "DEMO_ONLY", "Simulasi pembayaran hanya untuk event demo.");
  const body = (status: string, transactionId: string) => {
    const payload = { order_id: r.ticketCode, status_code: status === "settlement" ? "200" : "201", gross_amount: `${r.amountPaidIdr}.00`, transaction_status: status };
    return JSON.stringify({ ...payload, transaction_id: transactionId, payment_type: "qris", fraud_status: "accept", transaction_time: new Date().toISOString(),
      signature_key: signatureFor(payload.order_id, payload.status_code, payload.gross_amount, config.signatureKey) });
  };
  // The same two notifications a real QRIS payment produces: pending when the code is shown, settlement when paid.
  const transactionId = `SIM-${randomUUID()}`;
  await handleNotification(body("pending", transactionId));
  return handleNotification(body("settlement", transactionId));
}

/**
 * Whether Midtrans already reported a payment that is not settled yet, such as a VA number waiting for the transfer.
 * The checkout then keeps showing "waiting" after a reload instead of offering a second payment.
 */
export async function awaitingPayment(ticketCode: string): Promise<boolean> {
  const rows = await asServer((tx) => tx.select({ id: webhookEvents.id }).from(webhookEvents)
    .where(and(eq(webhookEvents.orderId, ticketCode), eq(webhookEvents.transactionStatus, "pending"))).limit(1));
  return rows.length > 0;
}

/** What the checkout polls while Midtrans finishes. */
export async function paymentStatus(registrationId: string) {
  const [row] = await asServer((tx) => tx.select({ status: registrations.status, bibNumber: registrations.bibNumber, ticketCode: registrations.ticketCode })
    .from(registrations).where(eq(registrations.id, registrationId)));
  if (!row) throw notFound("Pendaftaran");
  return row;
}
