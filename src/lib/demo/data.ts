import { randomBytes } from "node:crypto";
import type { categories, events, promoCodes, registrations } from "@/lib/db/schema";

export const DEMO_EMAIL = "demo@racegate.id";
export const DEMO_ORGANIZER = "Nusantara Ultra Trail Series";

// Fixed ids, so links to the demo (its public page, scanner and simulator) and its Redis counters survive a reset.
export const DEMO_IDS = {
  rinjani: "5f0c6a2e-1b7d-4c3a-9e21-7a4d2b8c1001",
  rinjani21: "5f0c6a2e-1b7d-4c3a-9e21-7a4d2b8c1021",
  rinjani50: "5f0c6a2e-1b7d-4c3a-9e21-7a4d2b8c1050",
  rinjani100: "5f0c6a2e-1b7d-4c3a-9e21-7a4d2b8c1100",
  promoRinjani10: "5f0c6a2e-1b7d-4c3a-9e21-7a4d2b8c1201",
  promoTemanLari: "5f0c6a2e-1b7d-4c3a-9e21-7a4d2b8c1202",
  promoKomunitas: "5f0c6a2e-1b7d-4c3a-9e21-7a4d2b8c1203",
  merapi: "5f0c6a2e-1b7d-4c3a-9e21-7a4d2b8c2001",
  merapi25: "5f0c6a2e-1b7d-4c3a-9e21-7a4d2b8c2025",
  merapi42: "5f0c6a2e-1b7d-4c3a-9e21-7a4d2b8c2042",
  bromo: "5f0c6a2e-1b7d-4c3a-9e21-7a4d2b8c3001",
  bromo15: "5f0c6a2e-1b7d-4c3a-9e21-7a4d2b8c3015",
  bromo30: "5f0c6a2e-1b7d-4c3a-9e21-7a4d2b8c3030",
} as const;
export const DEMO_SLUGS = { rinjani: "rinjani-skyrun", merapi: "merapi-merbabu-traverse", bromo: "bromo-midnight-trail" } as const;
/** The 100K category the stress-test simulator fights over. */
export const DEMO_SCARCE_CATEGORY = DEMO_IDS.rinjani100;

type EventRow = typeof events.$inferInsert;
type CategoryRow = typeof categories.$inferInsert & { id: string; earlyBirdQuota: number; confirmedCount: number };
type PromoRow = typeof promoCodes.$inferInsert & { id: string };
/** Confirmed rows still need their signed pass; the reset adds it. */
export type RegistrationRow = Omit<typeof registrations.$inferInsert, "qrToken"> & { categoryName: string };
export type DemoData = { events: EventRow[]; categories: CategoryRow[]; promos: PromoRow[]; registrations: RegistrationRow[] };

const FIRST = ["Agus", "Bayu", "Citra", "Dewi", "Eko", "Fajar", "Gita", "Hendra", "Intan", "Joko", "Kartika", "Lukman", "Maya", "Nanda", "Oki", "Putri", "Rizal", "Sari", "Teguh", "Umi", "Wahyu", "Yoga", "Zahra", "Ayu", "Bima", "Dimas", "Fitri", "Galih", "Indra", "Laras", "Made", "Nyoman", "Rani", "Surya", "Tiara", "Wulan"];
const LAST = ["Pratama", "Saputra", "Wijaya", "Hidayat", "Lubis", "Nasution", "Siregar", "Kurniawan", "Setiawan", "Hakim", "Nugroho", "Wibowo", "Santoso", "Rahman", "Putra", "Sembiring", "Tanjung", "Harahap", "Purba", "Ginting"];
const BLOOD = ["O+", "O+", "O+", "A+", "A+", "B+", "B+", "AB+", "O", "A", "B"];
const JERSEY = ["S", "M", "M", "M", "L", "L", "L", "XL", "XL", "XS", "XXL"];
const TICKET_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** Seeded, so a reset on the same day produces the same runners. */
function random(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** RG- and 10 characters without look-alikes (0/O, 1/I), so a code read out at the race pack desk is unambiguous. */
export function newTicketCode(): string {
  return "RG-" + Array.from(randomBytes(10), (b) => TICKET_ALPHABET[b % TICKET_ALPHABET.length]).join("");
}

const DAY = 86_400_000;

/** A date some days away from `now`, at a local clock time in a UTC offset (WIB is 7, WITA is 8). */
function localDate(now: Date, days: number, hour: number, offsetHours: number): Date {
  const local = new Date(now.getTime() + offsetHours * 3_600_000 + days * DAY);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), hour - offsetHours));
}

const yearOf = (date: Date) => new Date(date.getTime() + 7 * 3_600_000).getUTCFullYear();

type Spec = { category: CategoryRow; confirmed: number; checkedIn?: number; expired?: number };

/**
 * The organizer "Nusantara Ultra Trail Series" with three events built around today:
 * Rinjani Skyrun (open, the 100K category has exactly 3 places left), Merapi Merbabu Traverse (draft) and
 * Bromo Midnight Trail (finished last month, with race packs collected).
 */
export function buildDemo(now: Date, organizerId: string): DemoData {
  const rng = random(Math.floor(now.getTime() / DAY));
  const pick = <T>(list: readonly T[]) => list[Math.floor(rng() * list.length)]!;

  const rinjaniDate = localDate(now, 118, 5, 8);
  const merapiDate = localDate(now, 205, 4, 7);
  const bromoDate = localDate(now, -36, 0, 7);

  const eventRows: EventRow[] = [
    {
      id: DEMO_IDS.rinjani, organizerId, slug: DEMO_SLUGS.rinjani, status: "PUBLISHED", isDemo: true, eventDate: rinjaniDate, timezone: "Asia/Makassar",
      title: `Rinjani Skyrun ${yearOf(rinjaniDate)}`, location: "Sembalun, Lombok Timur, Nusa Tenggara Barat",
      description: "Lari lintas alam dari Sembalun menuju bibir kawah Gunung Rinjani. Start pukul 05.00 WITA. Kategori 50K dan 100K wajib melampirkan hasil lomba trail sebelumnya.",
    },
    {
      id: DEMO_IDS.merapi, organizerId, slug: DEMO_SLUGS.merapi, status: "DRAFT", isDemo: true, eventDate: merapiDate,
      title: `Merapi Merbabu Traverse ${yearOf(merapiDate)}`, location: "Selo, Boyolali, Jawa Tengah",
      description: "Lintasan antara dua gunung lewat sabana Merbabu. Masih disiapkan dan belum dibuka untuk pendaftaran.",
    },
    {
      id: DEMO_IDS.bromo, organizerId, slug: DEMO_SLUGS.bromo, status: "CLOSED", isDemo: true, eventDate: bromoDate,
      title: `Bromo Midnight Trail ${yearOf(bromoDate)}`, location: "Cemoro Lawang, Probolinggo, Jawa Timur",
      description: "Start tengah malam di lautan pasir Bromo. Lomba sudah selesai; pengambilan race pack tercatat lewat scanner.",
    },
  ];

  const category = (row: Omit<CategoryRow, "confirmedCount">): CategoryRow => ({ ...row, confirmedCount: 0 });
  const r21 = category({ id: DEMO_IDS.rinjani21, eventId: DEMO_IDS.rinjani, name: "21K Half Skyrun", bibPrefix: "21K", distanceKm: 21, elevationGainM: 1450, cutOffHours: 7, totalQuota: 300, earlyBirdQuota: 100, earlyBirdPriceIdr: 650_000, regularPriceIdr: 850_000, requiresQualifier: false });
  const r50 = category({ id: DEMO_IDS.rinjani50, eventId: DEMO_IDS.rinjani, name: "50K Ultra", bibPrefix: "50K", distanceKm: 50, elevationGainM: 3600, cutOffHours: 16, totalQuota: 150, earlyBirdQuota: 60, earlyBirdPriceIdr: 1_150_000, regularPriceIdr: 1_500_000, requiresQualifier: true });
  const r100 = category({ id: DEMO_IDS.rinjani100, eventId: DEMO_IDS.rinjani, name: "100K Extreme", bibPrefix: "100K", distanceKm: 100, elevationGainM: 7200, cutOffHours: 32, totalQuota: 60, earlyBirdQuota: 20, earlyBirdPriceIdr: 1_500_000, regularPriceIdr: 2_200_000, requiresQualifier: true });
  const m25 = category({ id: DEMO_IDS.merapi25, eventId: DEMO_IDS.merapi, name: "25K Sabana", bibPrefix: "25K", distanceKm: 25, elevationGainM: 1900, cutOffHours: 9, totalQuota: 250, earlyBirdQuota: 80, earlyBirdPriceIdr: 550_000, regularPriceIdr: 750_000, requiresQualifier: false });
  const m42 = category({ id: DEMO_IDS.merapi42, eventId: DEMO_IDS.merapi, name: "42K Traverse", bibPrefix: "42K", distanceKm: 42, elevationGainM: 3100, cutOffHours: 14, totalQuota: 120, earlyBirdQuota: 40, earlyBirdPriceIdr: 900_000, regularPriceIdr: 1_200_000, requiresQualifier: true });
  const b15 = category({ id: DEMO_IDS.bromo15, eventId: DEMO_IDS.bromo, name: "15K Lautan Pasir", bibPrefix: "15K", distanceKm: 15, elevationGainM: 650, cutOffHours: 5, totalQuota: 200, earlyBirdQuota: 70, earlyBirdPriceIdr: 350_000, regularPriceIdr: 450_000, requiresQualifier: false });
  const b30 = category({ id: DEMO_IDS.bromo30, eventId: DEMO_IDS.bromo, name: "30K Kaldera", bibPrefix: "30K", distanceKm: 30, elevationGainM: 1600, cutOffHours: 9, totalQuota: 120, earlyBirdQuota: 40, earlyBirdPriceIdr: 600_000, regularPriceIdr: 800_000, requiresQualifier: false });

  const promos: PromoRow[] = [
    { id: DEMO_IDS.promoTemanLari, eventId: DEMO_IDS.rinjani, code: "TEMANLARI", discountType: "FIXED_IDR", discountValue: 150_000, maxUses: 20, usedCount: 0, isActive: true },
    { id: DEMO_IDS.promoRinjani10, eventId: DEMO_IDS.rinjani, code: "RINJANI10", discountType: "PERCENTAGE", discountValue: 10, maxUses: 50, usedCount: 0, isActive: true },
    { id: DEMO_IDS.promoKomunitas, eventId: DEMO_IDS.rinjani, code: "KOMUNITAS", discountType: "PERCENTAGE", discountValue: 15, maxUses: 30, usedCount: 0, isActive: false },
  ];
  const temanLari = promos[0]!;
  const rinjani10 = promos[1]!;

  const rows: RegistrationRow[] = [];
  const usedNames = new Set<string>();
  const runner = () => {
    let first: string, last: string;
    do [first, last] = [pick(FIRST), pick(LAST)]; while (usedNames.has(first + last) && usedNames.size < FIRST.length * LAST.length);
    usedNames.add(first + last);
    return { first, last };
  };
  const phone = () => "+628" + String(Math.floor(rng() * 9_000_000_000) + 1_000_000_000).slice(0, 10);

  /** Registrations of one category, oldest first: the early birds, then regular price. BIB numbers follow that order. */
  function fill({ category: c, confirmed, checkedIn = 0, expired = 0 }: Spec, opened: Date, closed: Date, racePack?: Date) {
    const span = closed.getTime() - opened.getTime();
    const times = Array.from({ length: confirmed + expired }, (_, i) => opened.getTime() + span * Math.pow((i + rng()) / (confirmed + expired), 1.6)).sort((a, b) => a - b);
    const expiredAt = new Set<number>();
    while (expiredAt.size < expired) expiredAt.add(Math.floor(rng() * times.length));
    // Who collected their race pack: any runner may come to the desk, not only the lowest BIB numbers.
    const absent = new Set<number>();
    while (racePack && absent.size < confirmed - checkedIn) absent.add(1 + Math.floor(rng() * confirmed));
    let sequence = 0;
    times.forEach((time, index) => {
      const createdAt = new Date(time);
      const { first, last } = runner();
      const name = `${first} ${last}`;
      const early = sequence < c.earlyBirdQuota;
      const price = early ? c.earlyBirdPriceIdr : c.regularPriceIdr;
      const isExpired = expiredAt.has(index);
      let promo: PromoRow | undefined;
      if (!isExpired && c.eventId === DEMO_IDS.rinjani && !early) {
        if (temanLari.usedCount! < temanLari.maxUses && rng() < 0.25) promo = temanLari;
        else if (rinjani10.usedCount! < 18 && rng() < 0.12) promo = rinjani10;
      }
      if (promo) promo.usedCount = promo.usedCount! + 1;
      const discount = !promo ? 0 : promo.discountType === "FIXED_IDR" ? promo.discountValue : Math.round((price * promo.discountValue) / 100);
      const base = {
        eventId: c.eventId, categoryId: c.id, categoryName: c.name, promoCodeId: promo?.id ?? null, ticketCode: newTicketCode(),
        amountPaidIdr: Math.max(0, price - discount), earlyBird: early && !isExpired, createdAt, expiresAt: new Date(time + 10 * 60_000),
      };
      if (isExpired) {
        // Locked a slot, started the form, and let the 10 minutes run out.
        rows.push({ ...base, status: "EXPIRED", runnerName: rng() < 0.6 ? name : null, runnerEmail: null, runnerPhone: null });
        return;
      }
      sequence += 1;
      rows.push({
        ...base, status: "CONFIRMED", bibNumber: `${c.bibPrefix}-${String(sequence).padStart(4, "0")}`,
        runnerName: name, runnerEmail: `${first}.${last}${Math.floor(rng() * 90) + 10}@example.com`.toLowerCase(), runnerPhone: phone(),
        emergencyContactName: `${pick(FIRST)} ${last}`, emergencyContactPhone: phone(), bloodType: pick(BLOOD), jerseySize: pick(JERSEY),
        qualifierUrl: c.requiresQualifier ? `https://example.com/hasil-lomba/${first.toLowerCase()}-${Math.floor(rng() * 9000) + 1000}` : null,
        checkedInAt: racePack && !absent.has(sequence) ? new Date(racePack.getTime() + Math.floor(rng() * 9 * 3_600_000)) : null,
      });
    });
    c.confirmedCount = sequence;
  }

  // Rinjani opened 52 days ago and is still selling. 100K: 57 of 60 confirmed, so 3 places are left.
  const rinjaniOpened = new Date(now.getTime() - 52 * DAY);
  const recent = new Date(now.getTime() - 2 * 3_600_000);
  fill({ category: r100, confirmed: 57, expired: 4 }, rinjaniOpened, recent);
  fill({ category: r50, confirmed: 128, expired: 5 }, rinjaniOpened, recent);
  fill({ category: r21, confirmed: 214, expired: 6 }, rinjaniOpened, recent);
  // Bromo sold out before race day; most runners collected their pack the day before the start.
  const bromoOpened = new Date(bromoDate.getTime() - 120 * DAY);
  const bromoClosed = new Date(bromoDate.getTime() - 10 * DAY);
  const racePack = new Date(bromoDate.getTime() - 15 * 3_600_000);
  fill({ category: b15, confirmed: 186, checkedIn: 179, expired: 3 }, bromoOpened, bromoClosed, racePack);
  fill({ category: b30, confirmed: 112, checkedIn: 108, expired: 2 }, bromoOpened, bromoClosed, racePack);

  return { events: eventRows, categories: [r21, r50, r100, m25, m42, b15, b30], promos, registrations: rows };
}
