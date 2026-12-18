import { generateKeyPairSync, randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { SignJWT } from "jose";
import { describe, expect, it } from "vitest";
import { getManifest, syncCheckins } from "@/lib/checkin";
import { asServer, asUser } from "@/lib/db/client";
import { categories, registrations } from "@/lib/db/schema";
import { signRacePass } from "@/lib/race-pass";
import { verifyPass } from "@/lib/scanner/pass";
import { getRacePass } from "@/lib/tickets";
import { failsWith, race, signUp, ticket } from "./support/fixtures";

type Race = Awaited<ReturnType<typeof race>>;
let bibs = 0;

/** A runner who has paid: BIB, signed pass and all details, as the webhook leaves them. */
async function confirmed(r: Race, name = "Sari Lubis") {
  const id = randomUUID();
  const bib = `10K-${String(++bibs).padStart(4, "0")}`;
  const qrToken = await signRacePass({ regId: id, eventId: r.event.id, bib, name, cat: r.category.name });
  const [row] = await asServer((tx) => tx.insert(registrations).values({
    id, eventId: r.event.id, categoryId: r.category.id, ticketCode: ticket(), bibNumber: bib, runnerName: name, runnerEmail: "sari@example.com",
    runnerPhone: "+6281234567890", emergencyContactName: "Budi", emergencyContactPhone: "+6281311112222", bloodType: "O+", jerseySize: "L",
    amountPaidIdr: 250_000, status: "CONFIRMED", expiresAt: new Date(), qrToken,
  }).returning());
  await asServer((tx) => tx.update(categories).set({ confirmedCount: sql`${categories.confirmedCount} + 1` }).where(eq(categories.id, r.category.id)));
  return row!;
}

async function pending(r: Race) {
  const [row] = await asServer((tx) => tx.insert(registrations).values({
    eventId: r.event.id, categoryId: r.category.id, ticketCode: ticket(), amountPaidIdr: 250_000, expiresAt: new Date(Date.now() + 600_000),
  }).returning());
  return row!;
}

const checkedInAt = async (id: string) => (await asServer((tx) => tx.select().from(registrations).where(eq(registrations.id, id))))[0]!.checkedInAt;

describe("race pass", () => {
  it("is shown for a confirmed runner by ticket code, without contact or medical details", async () => {
    const r = await race();
    const runner = await confirmed(r);
    const pass = await getRacePass(runner.ticketCode);
    expect(pass).toMatchObject({ bib: runner.bibNumber, name: "Sari Lubis", category: "10K Uji", jerseySize: "L", qrToken: runner.qrToken });
    expect(JSON.stringify(pass)).not.toMatch(/0812|sari@example|Budi|"O\+"/);
  });

  it("does not exist for a hold that was never paid, or for a code that is not a ticket code", async () => {
    const r = await race();
    expect(await getRacePass((await pending(r)).ticketCode)).toBeNull();
    expect(await getRacePass("RG-' or 1=1--")).toBeNull();
    expect(await getRacePass(ticket())).toBeNull();
  });
});

describe("pass verification in the scanner", () => {
  it("accepts a pass signed by the server, using the public key from the manifest", async () => {
    const r = await race();
    const runner = await confirmed(r, "Wayan Sudarma");
    const manifest = await getManifest(r.organizer.id, r.event.id);
    const check = await verifyPass(runner.qrToken!, manifest.publicKey, r.event.id);
    expect(check).toMatchObject({ ok: true, claims: { regId: runner.id, bib: runner.bibNumber, name: "Wayan Sudarma" } });
    expect(manifest.publicKey).not.toHaveProperty("d");
  });

  it("refuses a pass for another event, an edited pass, a pass signed with another key, and things that are not passes", async () => {
    const r = await race();
    const other = await race();
    const runner = await confirmed(r);
    const { publicKey } = await getManifest(r.organizer.id, r.event.id);
    expect(await verifyPass(runner.qrToken!, publicKey, other.event.id)).toEqual({ ok: false, reason: "WRONG_EVENT" });

    // Change the name in the payload and keep the signature: the signature no longer matches.
    const [head, body, signature] = runner.qrToken!.split(".");
    const edited = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body!, "base64url").toString()), name: "Orang Lain" })).toString("base64url");
    expect(await verifyPass(`${head}.${edited}.${signature}`, publicKey, r.event.id)).toEqual({ ok: false, reason: "BAD_SIGNATURE" });

    const forger = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey;
    const forged = await new SignJWT({ regId: runner.id, eventId: r.event.id, bib: "10K-0001", name: "Palsu", cat: "10K Uji" })
      .setProtectedHeader({ alg: "ES256" }).setIssuer("racegate").setIssuedAt().sign(forger);
    expect(await verifyPass(forged, publicKey, r.event.id)).toEqual({ ok: false, reason: "BAD_SIGNATURE" });

    expect(await verifyPass("https://example.com", publicKey, r.event.id)).toEqual({ ok: false, reason: "NOT_A_PASS" });
    expect(await verifyPass("8991002101234", publicKey, r.event.id)).toEqual({ ok: false, reason: "NOT_A_PASS" });
  });
});

describe("offline manifest", () => {
  it("lists only confirmed runners of the organizer's own event", async () => {
    const r = await race();
    const a = await confirmed(r, "Ani");
    await pending(r);
    const manifest = await getManifest(r.organizer.id, r.event.id);
    expect(manifest.event.id).toBe(r.event.id);
    expect(manifest.participants).toEqual([{ regId: a.id, bib: a.bibNumber, name: "Ani", category: "10K Uji", jerseySize: "L", checkedInAt: null }]);
  });

  it("is not given to another organizer", async () => {
    const r = await race();
    const stranger = await signUp("Orang Lain");
    await expect(getManifest(stranger.id, r.event.id)).rejects.toMatchObject({ status: 404 });
  });
});

describe("check-in sync", () => {
  it("records a check-in, and the same batch sent again changes nothing", async () => {
    const r = await race();
    const runner = await confirmed(r);
    const at = "2027-04-14T09:15:00.000Z";
    const now = new Date("2027-04-14T10:00:00Z");
    const first = await syncCheckins(r.organizer.id, { eventId: r.event.id, checkins: [{ regId: runner.id, checkedInAt: at }] }, now);
    expect(first).toEqual([{ regId: runner.id, result: "CHECKED_IN", checkedInAt: at }]);
    const again = await syncCheckins(r.organizer.id, { eventId: r.event.id, checkins: [{ regId: runner.id, checkedInAt: at }] }, now);
    expect(again).toEqual(first);
    expect((await checkedInAt(runner.id))?.toISOString()).toBe(at);
  });

  it("keeps the earliest scan when two offline desks checked in the same runner", async () => {
    const r = await race();
    const runner = await confirmed(r);
    const now = new Date("2027-04-14T12:00:00Z");
    await syncCheckins(r.organizer.id, { eventId: r.event.id, checkins: [{ regId: runner.id, checkedInAt: "2027-04-14T09:30:00Z" }] }, now);
    // Desk B scanned later: its check-in is reported as a duplicate, with desk A's time.
    expect(await syncCheckins(r.organizer.id, { eventId: r.event.id, checkins: [{ regId: runner.id, checkedInAt: "2027-04-14T09:45:00Z" }] }, now))
      .toEqual([{ regId: runner.id, result: "ALREADY_CHECKED_IN", checkedInAt: "2027-04-14T09:30:00.000Z" }]);
    // Desk C scanned earlier but synced last: its time replaces the later one.
    expect(await syncCheckins(r.organizer.id, { eventId: r.event.id, checkins: [{ regId: runner.id, checkedInAt: "2027-04-14T09:10:00+07:00" }] }, now))
      .toEqual([{ regId: runner.id, result: "CHECKED_IN", checkedInAt: "2027-04-14T02:10:00.000Z" }]);
  });

  it("does not check in unpaid holds, runners of other events, or times in the future", async () => {
    const r = await race();
    const other = await race();
    const hold = await pending(r);
    const elsewhere = await confirmed(other);
    const runner = await confirmed(r);
    const now = new Date("2027-04-14T10:00:00Z");
    const results = await syncCheckins(r.organizer.id, { eventId: r.event.id, checkins: [
      { regId: hold.id, checkedInAt: "2027-04-14T09:00:00Z" },
      { regId: elsewhere.id, checkedInAt: "2027-04-14T09:00:00Z" },
      { regId: runner.id, checkedInAt: "2027-04-15T09:00:00Z" },
    ] }, now);
    expect(results).toEqual([
      { regId: hold.id, result: "NOT_FOUND", checkedInAt: null },
      { regId: elsewhere.id, result: "NOT_FOUND", checkedInAt: null },
      { regId: runner.id, result: "CHECKED_IN", checkedInAt: now.toISOString() },
    ]);
    expect(await checkedInAt(hold.id)).toBeNull();
    expect(await checkedInAt(elsewhere.id)).toBeNull();
  });

  it("is refused for an event of another organizer, who also cannot reach its runners through their own event", async () => {
    const r = await race();
    const mine = await race();
    const runner = await confirmed(r);
    await expect(syncCheckins(mine.organizer.id, { eventId: r.event.id, checkins: [{ regId: runner.id, checkedInAt: new Date().toISOString() }] })).rejects.toMatchObject({ status: 404 });
    expect(await syncCheckins(mine.organizer.id, { eventId: mine.event.id, checkins: [{ regId: runner.id, checkedInAt: new Date().toISOString() }] }))
      .toEqual([{ regId: runner.id, result: "NOT_FOUND", checkedInAt: null }]);
    expect(await checkedInAt(runner.id)).toBeNull();
  });

  it("lets the organizer role change the check-in time and nothing else", async () => {
    const r = await race();
    const runner = await confirmed(r);
    expect(await failsWith(asUser(r.organizer.id, (tx) => tx.update(registrations).set({ bibNumber: "10K-9999" }).where(eq(registrations.id, runner.id))))).toBe("42501");
    expect(await failsWith(asUser(r.organizer.id, (tx) => tx.update(registrations).set({ status: "CANCELLED" }).where(eq(registrations.id, runner.id))))).toBe("42501");
  });
});
