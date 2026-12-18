import { Redis } from "@upstash/redis";
import { describe, expect, it } from "vitest";
import { createEvent, deleteEvent, saveCategory, savePromo, setEventStatus, toInstant, toLocalStart, updateEvent } from "@/lib/events";
import { lockSlot } from "@/lib/registration";
import { keys } from "@/lib/slots/scripts";
import { signUp, someIp } from "./support/fixtures";

const direct = new Redis({ url: process.env.UPSTASH_REDIS_REST_URL!, token: "test" });
const counter = async (key: string) => { const v = await direct.get(key); return v === null ? null : Number(v); };

const details = (slug: string) => ({ title: "Kaliurang Trail", slug, location: "Kaliurang, Sleman", localStart: "2027-05-02T05:30", timezone: "Asia/Jakarta" as const, description: "Lintasan lereng Merapi." });
const category = { name: "21K", bibPrefix: "21K", distanceKm: 21, elevationGainM: 900, cutOffHours: 6, totalQuota: 10, regularPriceIdr: 400_000, earlyBirdPriceIdr: 300_000, earlyBirdQuota: 3, requiresQualifier: false };
const slug = () => `kaliurang-${crypto.randomUUID().slice(0, 8)}`;

describe("organizer editor", () => {
  it("stores the race start in the event's own time zone", () => {
    const start = toInstant("2027-04-15T05:00", "Asia/Makassar");
    expect(start.toISOString()).toBe("2027-04-14T21:00:00.000Z");
    expect(toLocalStart(start, "Asia/Makassar")).toBe("2027-04-15T05:00");
  });

  it("refuses an address that another event already uses, on the field", async () => {
    const a = await signUp();
    const b = await signUp();
    const taken = slug();
    await createEvent(a.id, details(taken));
    await expect(createEvent(b.id, details(taken))).rejects.toMatchObject({ code: "TAKEN", fields: { slug: expect.any(String) } });
  });

  it("treats someone else's event as not found", async () => {
    const owner = await signUp();
    const stranger = await signUp();
    const { id } = await createEvent(owner.id, details(slug()));
    await expect(updateEvent(stranger.id, id, details(slug()))).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(setEventStatus(stranger.id, id, "PUBLISHED")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("opens Redis counters on publish and removes them on close", async () => {
    const owner = await signUp();
    const { id } = await createEvent(owner.id, details(slug()));
    await expect(setEventStatus(owner.id, id, "PUBLISHED")).rejects.toMatchObject({ code: "NO_CATEGORIES" });
    const { id: categoryId } = await saveCategory(owner.id, id, category);
    expect(await counter(keys.available(categoryId))).toBeNull();
    await setEventStatus(owner.id, id, "PUBLISHED");
    expect(await counter(keys.available(categoryId))).toBe(10);
    await setEventStatus(owner.id, id, "CLOSED");
    expect(await counter(keys.available(categoryId))).toBeNull();
    await expect(lockSlot({ eventId: id, categoryId }, someIp())).rejects.toMatchObject({ code: "NOT_OPEN" });
  });

  it("moves the live counter with a quota change, and never below the places already taken", async () => {
    const owner = await signUp();
    const { id } = await createEvent(owner.id, details(slug()));
    const { id: categoryId } = await saveCategory(owner.id, id, category);
    await setEventStatus(owner.id, id, "PUBLISHED");
    const ip = someIp();
    for (let i = 0; i < 4; i++) await lockSlot({ eventId: id, categoryId }, ip);
    expect(await counter(keys.available(categoryId))).toBe(6);

    await saveCategory(owner.id, id, { ...category, id: categoryId, totalQuota: 15 });
    expect(await counter(keys.available(categoryId))).toBe(11);
    await expect(saveCategory(owner.id, id, { ...category, id: categoryId, totalQuota: 3 })).rejects.toMatchObject({ code: "QUOTA_TOO_LOW", fields: { totalQuota: expect.stringContaining("4") } });
    expect(await counter(keys.available(categoryId))).toBe(11);
  });

  it("puts a new category of a published event on sale straight away", async () => {
    const owner = await signUp();
    const { id } = await createEvent(owner.id, details(slug()));
    await saveCategory(owner.id, id, category);
    await setEventStatus(owner.id, id, "PUBLISHED");
    const { id: second } = await saveCategory(owner.id, id, { ...category, name: "42K", bibPrefix: "42K", totalQuota: 7 });
    expect(await counter(keys.available(second))).toBe(7);
  });

  it("keeps promo counters in step with the code's limit and switch", async () => {
    const owner = await signUp();
    const { id } = await createEvent(owner.id, details(slug()));
    await saveCategory(owner.id, id, category);
    await setEventStatus(owner.id, id, "PUBLISHED");
    const { id: promoId } = await savePromo(owner.id, id, { code: "MERAPI", discountType: "PERCENTAGE", discountValue: 20, maxUses: 5, isActive: true });
    expect(await counter(keys.promo(id, "MERAPI"))).toBe(5);
    await savePromo(owner.id, id, { id: promoId, code: "MERAPI", discountType: "PERCENTAGE", discountValue: 20, maxUses: 8, isActive: true });
    expect(await counter(keys.promo(id, "MERAPI"))).toBe(8);
    await savePromo(owner.id, id, { id: promoId, code: "MERAPI", discountType: "PERCENTAGE", discountValue: 20, maxUses: 8, isActive: false });
    expect(await counter(keys.promo(id, "MERAPI"))).toBeNull();
  });

  it("deletes only drafts", async () => {
    const owner = await signUp();
    const { id } = await createEvent(owner.id, details(slug()));
    await saveCategory(owner.id, id, category);
    await setEventStatus(owner.id, id, "PUBLISHED");
    await expect(deleteEvent(owner.id, id)).rejects.toMatchObject({ code: "NOT_DRAFT" });
    await setEventStatus(owner.id, id, "DRAFT");
    expect(await deleteEvent(owner.id, id)).toEqual({ deleted: true });
  });
});
