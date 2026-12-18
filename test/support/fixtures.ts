import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import postgres from "postgres";
import { asServer } from "@/lib/db/client";
import { categories, events } from "@/lib/db/schema";

/** Superuser connection, for what Supabase Auth or a person at the console would do. */
export const admin = postgres(process.env.TEST_DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/racegate_test", { max: 4, onnotice: () => {} });

/** A new auth user, then what the dashboard does on their first visit. */
export async function signUp(name = "Penyelenggara Uji", appMeta: Record<string, unknown> = {}) {
  const id = randomUUID();
  const email = `${id}@example.com`;
  await admin`insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data) values (${id}, ${email}, ${admin.json({ full_name: name })}, ${admin.json(appMeta as postgres.JSONValue)})`;
  await asServer((tx) => tx.execute(sql`select racegate_private.ensure_profile(${id}, ${email}, ${name})`));
  return { id, email };
}

/** An organizer with one event (published unless asked otherwise) and one category. */
export async function race(quota = 10, status: "DRAFT" | "PUBLISHED" | "CLOSED" = "PUBLISHED", extra: Partial<typeof categories.$inferInsert> = {}) {
  const organizer = await signUp();
  const slug = `uji-${randomUUID().slice(0, 8)}`;
  const [event] = await asServer((tx) => tx.insert(events).values({ organizerId: organizer.id, title: "Lomba Uji", slug, location: "Kaliurang", eventDate: new Date(Date.now() + 30 * 86_400_000), status }).returning());
  const [category] = await asServer((tx) => tx.insert(categories).values({ eventId: event!.id, name: "10K Uji", bibPrefix: "10K", distanceKm: 10, cutOffHours: 3, totalQuota: quota, earlyBirdQuota: Math.min(2, quota), earlyBirdPriceIdr: 200_000, regularPriceIdr: 250_000, ...extra }).returning());
  return { organizer, event: event!, category: category! };
}

/** The PostgreSQL error code a promise fails with, whether or not Drizzle wrapped the original error. */
export async function failsWith(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
  } catch (error) {
    const e = error as { code?: string; cause?: { code?: string } };
    return e.cause?.code ?? e.code ?? "unknown";
  }
  return undefined;
}

export { newTicketCode as ticket } from "@/lib/demo/data";

/** A different client address per test, so the per-IP limit of one test never spills into another. */
export const someIp = () => `10.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}`;
