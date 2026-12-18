import { eq, sql } from "drizzle-orm";
import { importJWK, jwtVerify } from "jose";
import { describe, expect, it } from "vitest";
import { asServer } from "@/lib/db/client";
import { categories, events, promoCodes, registrations } from "@/lib/db/schema";
import { DEMO_IDS, DEMO_SCARCE_CATEGORY } from "@/lib/demo/data";
import { resetDemo } from "@/lib/demo/reset";
import { availableInDb } from "@/lib/quota";
import { passPublicKey } from "@/lib/race-pass";
import { signUp } from "./support/fixtures";

describe("demo seeder", () => {
  it("builds the trail series with exactly 3 places left in the 100K category, and the same number in Redis", async () => {
    const demo = await signUp("Demo", { demo: true, app: "racegate" });
    const result = await resetDemo({ organizerId: demo.id });
    expect(result.reset).toBe(true);
    expect(result.redis?.synced).toBe(true);
    expect(result.redis?.counts[DEMO_SCARCE_CATEGORY]).toBe(3);

    const eventRows = await asServer((tx) => tx.select().from(events).where(eq(events.isDemo, true)));
    expect(eventRows.map((e) => e.status).sort()).toEqual(["CLOSED", "DRAFT", "PUBLISHED"]);
    const available = await asServer((tx) => availableInDb(tx, [DEMO_SCARCE_CATEGORY]));
    expect(available.get(DEMO_SCARCE_CATEGORY)).toBe(3);
  });

  it("gives every confirmed runner a sequential BIB and a pass the scanner's public key accepts", async () => {
    const rows = await asServer((tx) => tx.select().from(registrations).where(sql`${registrations.categoryId} = ${DEMO_IDS.rinjani100} and ${registrations.status} = 'CONFIRMED'`));
    const [category] = await asServer((tx) => tx.select().from(categories).where(eq(categories.id, DEMO_IDS.rinjani100)));
    expect(rows).toHaveLength(category!.confirmedCount);
    expect(rows.map((r) => r.bibNumber).sort()).toEqual(Array.from({ length: rows.length }, (_, i) => `100K-${String(i + 1).padStart(4, "0")}`));

    const key = await importJWK(await passPublicKey(), "ES256");
    const sample = rows[0]!;
    const { payload } = await jwtVerify(sample.qrToken!, key, { issuer: "racegate" });
    expect(payload).toMatchObject({ regId: sample.id, bib: sample.bibNumber, name: sample.runnerName, cat: "100K Extreme" });
  });

  it("counts promo usage from the registrations that used each code", async () => {
    const promos = await asServer((tx) => tx.select().from(promoCodes).where(eq(promoCodes.eventId, DEMO_IDS.rinjani)));
    for (const promo of promos) {
      const [{ used }] = await asServer((tx) => tx.execute<{ used: number }>(sql`select count(*)::int as used from racegate.registrations where promo_code_id = ${promo.id}`)) as unknown as [{ used: number }];
      expect(promo.usedCount).toBe(Number(used));
    }
    expect(promos.find((p) => p.code === "TEMANLARI")?.usedCount).toBe(20);
  });

  it("does not rebuild for every visitor: a second reset within the window is skipped", async () => {
    const [profile] = await asServer((tx) => tx.execute<{ id: string }>(sql`select organizer_id as id from racegate.events where id = ${DEMO_IDS.rinjani}`));
    expect(await resetDemo({ organizerId: profile!.id, olderThanHours: 6 })).toEqual({ reset: false, redis: null });
  });
});
