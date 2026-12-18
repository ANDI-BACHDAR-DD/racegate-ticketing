import { Redis } from "@upstash/redis";
import { describe, expect, it } from "vitest";
import { asServer } from "@/lib/db/client";
import { registrations } from "@/lib/db/schema";
import { currentPrice } from "@/lib/pricing";
import { readQuotas, syncEvents } from "@/lib/quota";
import { availableKey } from "@/lib/redis";
import { race, ticket } from "./support/fixtures";

const direct = new Redis({ url: process.env.UPSTASH_REDIS_REST_URL!, token: "test" });

describe("quota sync", () => {
  it("starts the Redis counter from places minus confirmed runners minus holds that are still running", async () => {
    const { event, category } = await race(10);
    const hold = (minutes: number, status: "PENDING_PAYMENT" | "EXPIRED" = "PENDING_PAYMENT") =>
      ({ eventId: event.id, categoryId: category.id, ticketCode: ticket(), amountPaidIdr: 250_000, status, expiresAt: new Date(Date.now() + minutes * 60_000) });
    await asServer((tx) => tx.insert(registrations).values([hold(5), hold(9), hold(-1), hold(-20, "EXPIRED")]));

    const result = await syncEvents([event.id]);
    expect(result).toEqual({ synced: true, counts: { [category.id]: 8 } });
    expect(await direct.get(availableKey(category.id))).toBe(8);
    expect((await readQuotas([category.id])).get(category.id)).toBe(8);
  });

  it("opens no counter for an event that is not published", async () => {
    const { event, category } = await race(10, "DRAFT");
    await syncEvents([event.id]);
    expect(await direct.get(availableKey(category.id))).toBeNull();
  });

  it("reports no counter for a category Redis has never seen", async () => {
    const { category } = await race();
    expect((await readQuotas([category.id])).get(category.id)).toBeNull();
  });
});

describe("tiered pricing", () => {
  const category = { earlyBirdQuota: 2, earlyBirdPriceIdr: 200_000, regularPriceIdr: 250_000 };
  it("charges early bird until that many runners are confirmed", () => {
    expect(currentPrice({ ...category, confirmedCount: 1 })).toEqual({ earlyBird: true, priceIdr: 200_000, earlyBirdLeft: 1 });
    expect(currentPrice({ ...category, confirmedCount: 2 })).toEqual({ earlyBird: false, priceIdr: 250_000, earlyBirdLeft: 0 });
  });
});
