import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { and, eq, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { asServer } from "./db/client";
import { categories, events, promoCodes, registrations } from "./db/schema";
import { newTicketCode } from "./demo/data";
import { AppError, notFound } from "./errors";
import { log } from "./log";
import { scheduleRelease } from "./qstash";
import { redis } from "./redis";
import { keys, LOCK_RESULT, slotScripts } from "./slots/scripts";

export const HOLD_MINUTES = 10;
const HOLD_MS = HOLD_MINUTES * 60_000;

export const lockInput = z.object({
  eventId: z.uuid("Event tidak valid."),
  categoryId: z.uuid("Kategori tidak valid."),
  promoCode: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{3,20}$/, "Kode promo 3 sampai 20 huruf atau angka.").optional().or(z.literal("").transform(() => undefined)),
});
export type LockInput = z.input<typeof lockInput>;

function scripts() {
  const client = redis();
  if (!client) throw new AppError(503, "REDIS_UNAVAILABLE", "Pendaftaran sedang tidak bisa diproses. Coba lagi sebentar lagi.");
  return { client, ...slotScripts(client) };
}

/** Fixed one-minute window per IP, counted in Redis so that a refused request never reaches PostgreSQL. */
async function limitPerIp(ip: string) {
  const { client } = scripts();
  const key = `ratelimit:lock:${createHash("sha256").update(ip).digest("base64url").slice(0, 22)}:${Math.floor(Date.now() / 60_000)}`;
  const [hits] = await client.pipeline().incr(key).expire(key, 70).exec<[number, number]>();
  // Room for a few runs of the 50-bot simulator per minute from one browser, and little more.
  if (hits > 300) throw new AppError(429, "RATE_LIMITED", "Terlalu banyak percobaan dari jaringan ini. Tunggu satu menit.");
}

export type Lock = { registrationId: string; ticketCode: string; expiresAt: string; amountIdr: number; earlyBird: boolean; placesLeft: number };

/**
 * F-05: secure one place. Redis decides first, in one Lua script, so a sold-out category answers 409 without touching
 * PostgreSQL. Only the winners write a PENDING_PAYMENT registration. If that write fails for any reason, the place and
 * the promo use are given back to Redis before the error is returned.
 */
export async function lockSlot(raw: LockInput, ip: string, now = Date.now()): Promise<Lock> {
  const input = lockInput.parse(raw);
  await limitPerIp(ip);
  const { lock, release } = scripts();
  const registrationId = randomUUID();
  const promoKey = input.promoCode ? keys.promo(input.eventId, input.promoCode) : "";
  const [result] = await lock({ categoryId: input.categoryId, registrationId, promoKey, now, holdMs: HOLD_MS });
  if (result === LOCK_RESULT.SOLD_OUT) throw new AppError(409, "SOLD_OUT", "Slot kategori ini sudah habis.");
  if (result === LOCK_RESULT.NOT_OPEN) throw new AppError(409, "NOT_OPEN", "Pendaftaran kategori ini belum dibuka atau sudah ditutup.");
  if (result === LOCK_RESULT.PROMO_INVALID) throw new AppError(422, "PROMO_INVALID", "Kode promo tidak dikenal atau tidak aktif.", { promoCode: "Kode promo tidak dikenal atau tidak aktif." });
  if (result === LOCK_RESULT.PROMO_USED_UP) throw new AppError(409, "PROMO_USED_UP", "Kuota kode promo ini sudah habis.", { promoCode: "Kuota kode promo ini sudah habis." });

  const expiresAt = new Date(now + HOLD_MS);
  try {
    const lockRow = await asServer(async (tx) => {
      // The row lock serialises only the winners of a category, at most as many as it has places.
      const [category] = await tx.select().from(categories).where(and(eq(categories.id, input.categoryId), eq(categories.eventId, input.eventId))).for("update");
      const [event] = category ? await tx.select({ status: events.status }).from(events).where(eq(events.id, category.eventId)) : [];
      if (!category || event?.status !== "PUBLISHED") throw new AppError(409, "NOT_OPEN", "Pendaftaran kategori ini belum dibuka atau sudah ditutup.");

      // Early bird while confirmed runners plus running early-bird holds are under the early-bird quota.
      const [{ earlyHolds }] = await tx.select({ earlyHolds: sql<number>`count(*)::int` }).from(registrations)
        .where(sql`${registrations.categoryId} = ${category.id} and ${registrations.status} = 'PENDING_PAYMENT' and ${registrations.expiresAt} > now() and ${registrations.earlyBird}`) as [{ earlyHolds: number }];
      const earlyBird = category.confirmedCount + Number(earlyHolds) < category.earlyBirdQuota;
      const price = earlyBird ? category.earlyBirdPriceIdr : category.regularPriceIdr;

      let promo: { id: string; discountType: "PERCENTAGE" | "FIXED_IDR"; discountValue: number } | undefined;
      if (input.promoCode) {
        // Redis already counted this use; PostgreSQL keeps the official count and its own check (used <= max).
        [promo] = await tx.update(promoCodes).set({ usedCount: sql`${promoCodes.usedCount} + 1` })
          .where(and(eq(promoCodes.eventId, input.eventId), eq(promoCodes.code, input.promoCode), eq(promoCodes.isActive, true), lt(promoCodes.usedCount, promoCodes.maxUses)))
          .returning({ id: promoCodes.id, discountType: promoCodes.discountType, discountValue: promoCodes.discountValue });
        if (!promo) throw new AppError(409, "PROMO_USED_UP", "Kuota kode promo ini sudah habis.", { promoCode: "Kuota kode promo ini sudah habis." });
      }
      const discount = !promo ? 0 : promo.discountType === "FIXED_IDR" ? promo.discountValue : Math.round((price * promo.discountValue) / 100);
      const [row] = await tx.insert(registrations).values({
        id: registrationId, eventId: input.eventId, categoryId: category.id, promoCodeId: promo?.id ?? null, ticketCode: newTicketCode(),
        amountPaidIdr: Math.max(0, price - discount), earlyBird, status: "PENDING_PAYMENT", expiresAt,
      }).returning();
      return row!;
    });
    await scheduleRelease(registrationId, expiresAt);
    return { registrationId, ticketCode: lockRow.ticketCode, expiresAt: expiresAt.toISOString(), amountIdr: lockRow.amountPaidIdr, earlyBird: lockRow.earlyBird, placesLeft: result };
  } catch (error) {
    await release({ categoryId: input.categoryId, registrationId, promoKey, mode: "release" }).catch((e: unknown) => log("error", "lock.compensation_failed", { registrationId, error: e }));
    throw error;
  }
}

type Ending = "EXPIRED" | "CANCELLED";

/**
 * F-07: ends an unpaid hold and gives its place back. Safe to call any number of times, from QStash, the sweep or the
 * runner's cancel button: only the first call that finds the registration still pending changes anything.
 */
export async function releaseHold(registrationId: string, ending: Ending, now = new Date(), { early = false } = {}): Promise<{ released: boolean; reason?: "NOT_PENDING" | "NOT_EXPIRED" | "NOT_FOUND" }> {
  const outcome = await asServer(async (tx) => {
    // Locked on its own: Drizzle writes FOR UPDATE OF with the schema name, which PostgreSQL does not accept.
    const [locked] = await tx.select({ id: registrations.id }).from(registrations).where(eq(registrations.id, registrationId)).for("update");
    if (!locked) return { released: false as const, reason: "NOT_FOUND" as const };
    const [row] = await tx.select({ r: registrations, code: promoCodes.code }).from(registrations)
      .leftJoin(promoCodes, eq(promoCodes.id, registrations.promoCodeId)).where(eq(registrations.id, registrationId));
    if (!row) return { released: false as const, reason: "NOT_FOUND" as const };
    if (row.r.status !== "PENDING_PAYMENT") return { released: false as const, reason: "NOT_PENDING" as const };
    // Early only when Midtrans itself closed the payment window, which it does a minute before the hold ends.
    if (ending === "EXPIRED" && !early && row.r.expiresAt > now) return { released: false as const, reason: "NOT_EXPIRED" as const };
    await tx.update(registrations).set({ status: ending }).where(eq(registrations.id, registrationId));
    if (row.r.promoCodeId) await tx.update(promoCodes).set({ usedCount: sql`${promoCodes.usedCount} - 1` }).where(eq(promoCodes.id, row.r.promoCodeId));
    return { released: true as const, categoryId: row.r.categoryId, promoKey: row.code ? keys.promo(row.r.eventId, row.code) : "" };
  });
  if (!outcome.released) return outcome;
  try {
    await scripts().release({ categoryId: outcome.categoryId, registrationId, promoKey: outcome.promoKey, mode: "release" });
  } catch (error) {
    // PostgreSQL is already right. The member stays in the hold set, and the next lock reclaims it once it expires.
    log("error", "release.redis_failed", { registrationId, error });
  }
  return { released: true };
}

/** Lazy expiry: marks holds that ran out as EXPIRED. Their places are already back in Redis or come back here. */
export async function sweepExpired(limit = 50): Promise<number> {
  const due = await asServer((tx) => tx.select({ id: registrations.id }).from(registrations)
    .where(sql`${registrations.status} = 'PENDING_PAYMENT' and ${registrations.expiresAt} < now()`).orderBy(registrations.expiresAt).limit(limit));
  let released = 0;
  for (const { id } of due) if ((await releaseHold(id, "EXPIRED")).released) released += 1;
  return released;
}

const phone = z.string().trim().transform((v) => v.replace(/[\s().-]/g, "")).transform((v) => (v.startsWith("0") ? `+62${v.slice(1)}` : v.startsWith("62") ? `+${v}` : v))
  .pipe(z.string().regex(/^\+[0-9]{8,15}$/, "Nomor tidak valid. Contoh: 0812 3456 7890."));

export const runnerInput = z.object({
  runnerName: z.string().trim().min(2, "Minimal 2 huruf.").max(60, "Maksimal 60 huruf."),
  runnerEmail: z.string().trim().toLowerCase().pipe(z.email("Email tidak valid.")),
  runnerPhone: phone,
  emergencyContactName: z.string().trim().min(2, "Minimal 2 huruf.").max(60, "Maksimal 60 huruf."),
  emergencyContactPhone: phone,
  bloodType: z.enum(["A", "B", "AB", "O", "A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"], { error: "Pilih golongan darah." }),
  jerseySize: z.enum(["XS", "S", "M", "L", "XL", "XXL"], { error: "Pilih ukuran jersey." }),
  qualifierUrl: z.string().trim().max(500).regex(/^https:\/\/\S+$/, "Tautan harus diawali https://").optional().or(z.literal("").transform(() => undefined)),
}).refine((r) => r.emergencyContactPhone !== r.runnerPhone, { path: ["emergencyContactPhone"], message: "Kontak darurat harus nomor orang lain." });
export type RunnerInput = z.input<typeof runnerInput>;

/** F-06: the runner's details, accepted only while the hold is still running. */
export async function saveRunnerDetails(registrationId: string, raw: RunnerInput) {
  const input = runnerInput.parse(raw);
  return asServer(async (tx) => {
    await tx.select({ id: registrations.id }).from(registrations).where(eq(registrations.id, registrationId)).for("update");
    const [row] = await tx.select({ r: registrations, requiresQualifier: categories.requiresQualifier }).from(registrations)
      .innerJoin(categories, eq(categories.id, registrations.categoryId)).where(eq(registrations.id, registrationId));
    if (!row) throw notFound("Pendaftaran");
    if (row.r.status !== "PENDING_PAYMENT" || row.r.expiresAt <= new Date()) throw new AppError(410, "HOLD_ENDED", "Waktu 10 menit sudah habis. Slot dilepas kembali ke publik.");
    if (row.requiresQualifier && !input.qualifierUrl) throw new AppError(422, "INVALID_INPUT", "Periksa lagi isian yang ditandai.", { qualifierUrl: "Kategori ini wajib melampirkan hasil lomba trail sebelumnya." });
    await tx.update(registrations).set({ ...input, qualifierUrl: input.qualifierUrl ?? null }).where(eq(registrations.id, registrationId));
    return { saved: true };
  });
}

/** Everything the checkout page shows. The registration id is the bearer secret: 122 random bits. */
export async function getCheckout(registrationId: string) {
  const [row] = await asServer((tx) => tx.select({ r: registrations, category: categories, event: events, promoCode: promoCodes.code })
    .from(registrations).innerJoin(categories, eq(categories.id, registrations.categoryId)).innerJoin(events, eq(events.id, registrations.eventId))
    .leftJoin(promoCodes, eq(promoCodes.id, registrations.promoCodeId)).where(eq(registrations.id, registrationId)));
  if (!row) return null;
  // Lazy expiry for this one hold, so the page never shows a hold as running after its time.
  if (row.r.status === "PENDING_PAYMENT" && row.r.expiresAt <= new Date()) {
    await releaseHold(registrationId, "EXPIRED");
    row.r.status = "EXPIRED";
  }
  return row;
}
export type Checkout = NonNullable<Awaited<ReturnType<typeof getCheckout>>>;
