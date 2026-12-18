import "server-only";
import { and, asc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { asUser, pgCode, type Tx } from "./db/client";
import { categories, events, promoCodes, registrations, type EventStatus } from "./db/schema";
import { AppError, notFound } from "./errors";
import { log } from "./log";
import { syncEvents } from "./quota";
import { redis } from "./redis";
import { keys, slotScripts } from "./slots/scripts";

/*
 * Inserts are written out in SQL because Drizzle lists every column of the table, with DEFAULT for the ones it is not
 * given, and racegate_member may not insert id, is_demo, confirmed_count or used_count, not even as DEFAULT.
 *
 * The organizer's editor. Every write runs as racegate_member, so row-level security decides whose events may be
 * changed; the checks here only turn refusals into clear messages. While an event is published, every quota change
 * also moves its live Redis counter, inside the same database transaction: if Redis says no, nothing is saved.
 */

const TIMEZONES = { "Asia/Jakarta": 7, "Asia/Makassar": 8, "Asia/Jayapura": 9 } as const;
export const TIMEZONE_LABEL: Record<keyof typeof TIMEZONES, string> = { "Asia/Jakarta": "WIB", "Asia/Makassar": "WITA", "Asia/Jayapura": "WIT" };

const text = (min: number, max: number) => z.string().trim().min(min, `Minimal ${min} huruf.`).max(max, `Maksimal ${max} huruf.`);
const whole = (min: number, max: number, unit = "") => z.number({ error: "Isi dengan angka." }).int("Tanpa desimal.").min(min, `Minimal ${min}${unit}.`).max(max, `Maksimal ${max}${unit}.`);
const rupiah = z.number({ error: "Isi dengan angka." }).int("Tanpa desimal.").min(0, "Tidak boleh negatif.").max(100_000_000, "Terlalu besar.");

export const eventInput = z.object({
  title: text(3, 120),
  slug: z.string().trim().toLowerCase().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Huruf kecil, angka, dan tanda hubung.").max(80, "Maksimal 80 huruf."),
  location: text(2, 160),
  // The race start as the organizer reads it on the local clock, e.g. 2027-04-15T05:00 in WITA.
  localStart: z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d$/, "Pilih tanggal dan jam start."),
  timezone: z.enum(Object.keys(TIMEZONES) as [keyof typeof TIMEZONES], { error: "Pilih zona waktu." }),
  description: z.string().trim().max(5000, "Maksimal 5000 huruf."),
  bannerUrl: z.string().trim().max(500).regex(/^https:\/\/\S+$/, "Tautan harus diawali https://").optional().or(z.literal("").transform(() => undefined)),
});
export type EventInput = z.input<typeof eventInput>;

export const categoryInput = z.object({
  id: z.uuid().optional(),
  name: text(2, 80),
  bibPrefix: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{1,6}$/, "1 sampai 6 huruf atau angka, misalnya 50K."),
  distanceKm: whole(1, 500, " km"),
  elevationGainM: whole(0, 20000, " m"),
  cutOffHours: whole(1, 200, " jam"),
  totalQuota: whole(1, 9999),
  regularPriceIdr: rupiah,
  earlyBirdPriceIdr: rupiah,
  earlyBirdQuota: whole(0, 9999),
  requiresQualifier: z.boolean(),
}).refine((c) => c.earlyBirdPriceIdr <= c.regularPriceIdr, { path: ["earlyBirdPriceIdr"], message: "Harga early bird tidak boleh di atas harga reguler." })
  .refine((c) => c.earlyBirdQuota <= c.totalQuota, { path: ["earlyBirdQuota"], message: "Tidak boleh melebihi kuota kategori." });
export type CategoryInput = z.input<typeof categoryInput>;

export const promoInput = z.object({
  id: z.uuid().optional(),
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{3,20}$/, "3 sampai 20 huruf atau angka, tanpa spasi."),
  discountType: z.enum(["PERCENTAGE", "FIXED_IDR"]),
  discountValue: z.number({ error: "Isi dengan angka." }).int("Tanpa desimal.").min(1, "Minimal 1."),
  maxUses: whole(1, 100000),
  isActive: z.boolean(),
}).refine((p) => p.discountType !== "PERCENTAGE" || p.discountValue <= 100, { path: ["discountValue"], message: "Maksimal 100%." });
export type PromoInput = z.input<typeof promoInput>;

/** 2027-04-15T05:00 in WITA is 2027-04-14T21:00Z. */
export function toInstant(localStart: string, timezone: keyof typeof TIMEZONES): Date {
  const [date, time] = localStart.split("T") as [string, string];
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const [h, min] = time.split(":").map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1, d, h - TIMEZONES[timezone], min));
}

/** The reverse, for the edit form. */
export function toLocalStart(instant: Date, timezone: string): string {
  const offset = TIMEZONES[timezone as keyof typeof TIMEZONES] ?? 7;
  return new Date(instant.getTime() + offset * 3_600_000).toISOString().slice(0, 16);
}

async function guarded<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    const code = pgCode(error);
    if (code === "42501") throw notFound("Event");
    if (code === "23505") throw new AppError(409, "TAKEN", "Sudah dipakai. Pilih yang lain.");
    if (code === "23514") throw new AppError(422, "INVALID_VALUE", "Ada nilai di luar batas. Periksa lagi isiannya.");
    if (code === "23503") throw new AppError(409, "IN_USE", "Masih dipakai oleh pendaftaran.");
    throw error;
  }
}

/** Loads an event the person organizes, locked for the rest of the transaction. Someone else's event is "not found". */
async function ownEvent(tx: Tx, userId: string, eventId: string) {
  const [event] = await tx.select().from(events).where(and(eq(events.id, eventId), eq(events.organizerId, userId))).for("update");
  if (!event) throw notFound("Event");
  return event;
}

function liveScripts() {
  const client = redis();
  return client ? slotScripts(client) : null;
}

// ---------------------------------------------------------------------------------------------------------------
// Events

export async function createEvent(userId: string, raw: EventInput) {
  const input = eventInput.parse(raw);
  return guarded(() => asUser(userId, async (tx) => {
    const [event] = await tx.execute<{ id: string }>(sql`
      insert into racegate.events (organizer_id, title, slug, location, timezone, event_date, description, banner_url)
      values (${userId}, ${input.title}, ${input.slug}, ${input.location}, ${input.timezone}, ${toInstant(input.localStart, input.timezone).toISOString()},
              ${input.description}, ${input.bannerUrl ?? null})
      returning id`);
    return { id: event!.id };
  })).catch((error: unknown) => {
    if (error instanceof AppError && error.code === "TAKEN") throw new AppError(409, "TAKEN", "Alamat ini sudah dipakai event lain.", { slug: "Alamat ini sudah dipakai event lain." });
    throw error;
  });
}

export async function updateEvent(userId: string, eventId: string, raw: EventInput) {
  const input = eventInput.parse(raw);
  return guarded(() => asUser(userId, async (tx) => {
    const event = await ownEvent(tx, userId, eventId);
    // The demo's addresses are printed in the README and shared between visitors.
    if (event.isDemo && input.slug !== event.slug) throw new AppError(409, "DEMO", "Alamat event demo tidak bisa diubah.", { slug: "Alamat event demo tidak bisa diubah." });
    await tx.update(events).set({
      title: input.title, slug: input.slug, location: input.location, timezone: input.timezone, description: input.description,
      eventDate: toInstant(input.localStart, input.timezone), bannerUrl: input.bannerUrl ?? null,
    }).where(eq(events.id, eventId));
    return { id: eventId };
  }));
}

const TRANSITIONS: Record<EventStatus, EventStatus[]> = { DRAFT: ["PUBLISHED"], PUBLISHED: ["DRAFT", "CLOSED"], CLOSED: ["PUBLISHED"] };

/**
 * Publishing opens the Redis counters (nothing can be locked before); unpublishing or closing removes them, so the
 * lock script answers NOT_OPEN at once. Holds already running stay valid until they are paid or expire.
 */
export async function setEventStatus(userId: string, eventId: string, status: EventStatus) {
  await guarded(() => asUser(userId, async (tx) => {
    const event = await ownEvent(tx, userId, eventId);
    if (!TRANSITIONS[event.status].includes(status)) throw new AppError(409, "BAD_TRANSITION", "Perubahan status ini tidak diizinkan.");
    if (status === "PUBLISHED") {
      const [{ count }] = await tx.select({ count: sql<number>`count(*)::int` }).from(categories).where(eq(categories.eventId, eventId)) as [{ count: number }];
      if (Number(count) === 0) throw new AppError(409, "NO_CATEGORIES", "Tambahkan minimal satu kategori sebelum membuka pendaftaran.");
    }
    if (status === "DRAFT") {
      const [{ count }] = await tx.select({ count: sql<number>`count(*)::int` }).from(registrations).where(eq(registrations.eventId, eventId)) as [{ count: number }];
      if (Number(count) > 0) throw new AppError(409, "HAS_REGISTRATIONS", "Event yang sudah punya pendaftar tidak bisa kembali ke draf. Tutup pendaftarannya saja.");
    }
    await tx.update(events).set({ status }).where(eq(events.id, eventId));
  }));
  // After commit, so the counters always follow what PostgreSQL says.
  await syncEvents([eventId]);
  return { status };
}

export async function deleteEvent(userId: string, eventId: string) {
  return guarded(() => asUser(userId, async (tx) => {
    const event = await ownEvent(tx, userId, eventId);
    if (event.isDemo) throw new AppError(409, "DEMO", "Event demo tidak bisa dihapus. Pakai tombol Kembalikan data demo.");
    if (event.status !== "DRAFT") throw new AppError(409, "NOT_DRAFT", "Hanya event berstatus draf yang bisa dihapus.");
    await tx.delete(events).where(eq(events.id, eventId));
    return { deleted: true };
  }));
}

// ---------------------------------------------------------------------------------------------------------------
// Categories

/**
 * A quota can shrink only down to the places already taken (confirmed runners plus running holds). On a published
 * event the Redis counter moves by the same delta in a Lua script that refuses to go below zero, which catches the
 * holds that arrive while the organizer is saving.
 */
export async function saveCategory(userId: string, eventId: string, raw: CategoryInput) {
  const input = categoryInput.parse(raw);
  const { id, ...values } = input;
  return guarded(() => asUser(userId, async (tx) => {
    const event = await ownEvent(tx, userId, eventId);
    if (!id) {
      const [created] = await tx.execute<{ id: string }>(sql`
        insert into racegate.race_categories (event_id, name, bib_prefix, distance_km, elevation_gain_m, cut_off_hours, total_quota,
          regular_price_idr, early_bird_price_idr, early_bird_quota, requires_qualifier)
        values (${eventId}, ${values.name}, ${values.bibPrefix}, ${values.distanceKm}, ${values.elevationGainM}, ${values.cutOffHours}, ${values.totalQuota},
          ${values.regularPriceIdr}, ${values.earlyBirdPriceIdr}, ${values.earlyBirdQuota}, ${values.requiresQualifier})
        returning id`);
      return { id: created!.id, open: event.status === "PUBLISHED" };
    }
    const [current] = await tx.select().from(categories).where(and(eq(categories.id, id), eq(categories.eventId, eventId))).for("update");
    if (!current) throw notFound("Kategori");
    const [{ holds }] = await tx.select({ holds: sql<number>`count(*)::int` }).from(registrations)
      .where(sql`${registrations.categoryId} = ${id} and ${registrations.status} = 'PENDING_PAYMENT' and ${registrations.expiresAt} > now()`) as [{ holds: number }];
    const taken = current.confirmedCount + Number(holds);
    if (values.totalQuota < taken) throw new AppError(409, "QUOTA_TOO_LOW", "Kuota lebih kecil dari slot yang sudah terisi.", { totalQuota: `Minimal ${taken}: sudah ada ${current.confirmedCount} pelari terkonfirmasi dan ${holds} slot yang sedang ditahan.` });
    if (values.bibPrefix !== current.bibPrefix && current.confirmedCount > 0) throw new AppError(409, "BIB_ISSUED", "Nomor BIB sudah diterbitkan dengan awalan ini.", { bibPrefix: "Sudah ada nomor BIB dengan awalan ini, jadi awalannya tidak bisa diganti." });
    await tx.update(categories).set(values).where(eq(categories.id, id));
    const delta = values.totalQuota - current.totalQuota;
    if (event.status === "PUBLISHED" && delta !== 0) {
      const scripts = liveScripts();
      if (scripts) {
        const [status] = await scripts.adjust(keys.available(id), delta);
        if (status === -1) throw new AppError(409, "QUOTA_TOO_LOW", "Slot terisi saat kamu menyimpan. Muat ulang lalu coba lagi.", { totalQuota: "Slot terisi saat kamu menyimpan. Muat ulang lalu coba lagi." });
      }
    }
    return { id, open: event.status === "PUBLISHED" };
  })).then(async (saved) => {
    // A new category of a published event goes on sale with all its places. NX: never overwrite a live counter.
    if (saved.open && !id) await redis()?.set(keys.available(saved.id), values.totalQuota, { nx: true });
    return saved;
  });
}

export async function deleteCategory(userId: string, eventId: string, categoryId: string) {
  await guarded(() => asUser(userId, async (tx) => {
    await ownEvent(tx, userId, eventId);
    const [{ count }] = await tx.select({ count: sql<number>`count(*)::int` }).from(registrations).where(eq(registrations.categoryId, categoryId)) as [{ count: number }];
    if (Number(count) > 0) throw new AppError(409, "HAS_REGISTRATIONS", "Kategori yang sudah punya pendaftar tidak bisa dihapus.");
    const deleted = await tx.delete(categories).where(and(eq(categories.id, categoryId), eq(categories.eventId, eventId))).returning({ id: categories.id });
    if (deleted.length === 0) throw notFound("Kategori");
  }));
  await redis()?.del(keys.available(categoryId), keys.holds(categoryId)).catch((error: unknown) => log("error", "category.counter_delete_failed", { categoryId, error }));
  return { deleted: true };
}

// ---------------------------------------------------------------------------------------------------------------
// Promo codes

/** Uses left = max_uses - used_count, where used_count counts confirmed runners and running holds alike. */
export async function savePromo(userId: string, eventId: string, raw: PromoInput) {
  const input = promoInput.parse(raw);
  const { id, ...values } = input;
  const saved = await guarded(() => asUser(userId, async (tx) => {
    const event = await ownEvent(tx, userId, eventId);
    if (!id) {
      const [created] = await tx.execute<{ id: string }>(sql`
        insert into racegate.promo_codes (event_id, code, discount_type, discount_value, max_uses, is_active)
        values (${eventId}, ${values.code}, ${values.discountType}, ${values.discountValue}, ${values.maxUses}, ${values.isActive})
        returning id`);
      return { id: created!.id, published: event.status === "PUBLISHED", previousCode: null, live: false };
    }
    const [current] = await tx.select().from(promoCodes).where(and(eq(promoCodes.id, id), eq(promoCodes.eventId, eventId))).for("update");
    if (!current) throw notFound("Kode promo");
    if (values.code !== current.code && current.usedCount > 0) throw new AppError(409, "PROMO_USED", "Kode yang sudah dipakai tidak bisa diganti.", { code: "Kode ini sudah dipakai pelari, jadi tidak bisa diganti." });
    if (values.maxUses < current.usedCount) throw new AppError(409, "BELOW_USED", "Batas pemakaian lebih kecil dari yang sudah terpakai.", { maxUses: `Minimal ${current.usedCount}, jumlah yang sudah terpakai.` });
    await tx.update(promoCodes).set(values).where(eq(promoCodes.id, id));
    const delta = values.maxUses - current.maxUses;
    const live = event.status === "PUBLISHED" && current.isActive && values.isActive && values.code === current.code;
    if (live && delta !== 0) {
      const [status] = (await liveScripts()?.adjust(keys.promo(eventId, current.code), delta)) ?? [0];
      if (status === -1) throw new AppError(409, "BELOW_USED", "Kode ini dipakai saat kamu menyimpan. Muat ulang lalu coba lagi.", { maxUses: "Kode ini dipakai saat kamu menyimpan. Muat ulang lalu coba lagi." });
    }
    return { id, published: event.status === "PUBLISHED", previousCode: current.code, live };
  }));
  // Code renamed, switched on or off, or new: rebuild this event's promo counters from PostgreSQL.
  if (saved.published && !saved.live) {
    const client = redis();
    if (client) {
      if (saved.previousCode && saved.previousCode !== input.code) await client.del(keys.promo(eventId, saved.previousCode));
      if (input.isActive) {
        const [row] = await asUser(userId, (tx) => tx.select().from(promoCodes).where(eq(promoCodes.id, saved.id)));
        if (row) await client.set(keys.promo(eventId, row.code), row.maxUses - row.usedCount);
      } else await client.del(keys.promo(eventId, input.code));
    }
  }
  return { id: saved.id };
}

// ---------------------------------------------------------------------------------------------------------------
// Reading

export async function getEventForEditor(userId: string, eventId: string) {
  return asUser(userId, async (tx) => {
    const [event] = await tx.select().from(events).where(and(eq(events.id, eventId), eq(events.organizerId, userId)));
    if (!event) return null;
    const [categoryRows, promoRows, counts] = [
      await tx.select().from(categories).where(eq(categories.eventId, eventId)).orderBy(asc(categories.distanceKm)),
      await tx.select().from(promoCodes).where(eq(promoCodes.eventId, eventId)).orderBy(asc(promoCodes.code)),
      await tx.select({ categoryId: registrations.categoryId, total: sql<number>`count(*)::int`,
        holds: sql<number>`(count(*) filter (where ${registrations.status} = 'PENDING_PAYMENT' and ${registrations.expiresAt} > now()))::int` })
        .from(registrations).where(eq(registrations.eventId, eventId)).groupBy(registrations.categoryId),
    ];
    const byCategory = new Map(counts.map((c) => [c.categoryId, c]));
    return {
      event, promos: promoRows,
      categories: categoryRows.map((c) => ({ ...c, registrations: Number(byCategory.get(c.id)?.total ?? 0), holds: Number(byCategory.get(c.id)?.holds ?? 0) })),
    };
  });
}
export type EditorData = NonNullable<Awaited<ReturnType<typeof getEventForEditor>>>;
