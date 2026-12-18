import type { Metadata } from "next";
import { Plus } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { requireOrganizer } from "@/lib/auth";
import { organizerOverview, type OverviewEvent } from "@/lib/dashboard";
import type { EventStatus } from "@/lib/db/schema";
import { log } from "@/lib/log";
import { redis } from "@/lib/redis";
import { sweepExpired } from "@/lib/registration";
import { cn, formatDate, formatNumber, formatRupiah } from "@/lib/utils";

export const metadata: Metadata = { title: "Event" };

const statusLabel: Record<EventStatus, { text: string; className: string }> = {
  PUBLISHED: { text: "Pendaftaran dibuka", className: "bg-pass-soft text-pass" },
  DRAFT: { text: "Draf", className: "bg-fog text-muted" },
  CLOSED: { text: "Selesai", className: "bg-ink text-white" },
};

export default async function DashboardPage() {
  const { user } = await requireOrganizer();
  // Lazy expiry: holds whose 10 minutes ran out are marked before the numbers are read.
  await sweepExpired().catch((error: unknown) => log("error", "dashboard.sweep_failed", { error }));
  const overview = await organizerOverview(user.id);
  const redisReady = redis() !== null;
  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-bib text-5xl font-bold">Event kamu</h1>
          <p className="mt-1 text-lg text-muted">Kuota tiap kategori menurut database, dibandingkan dengan counter Redis yang dipakai saat war tiket.</p>
        </div>
        <Button asChild><Link href="/dashboard/events/new"><Plus aria-hidden />Buat event</Link></Button>
      </div>
      {!redisReady && <p role="status" className="rounded-md bg-wait-soft px-4 py-3 text-wait">Upstash Redis belum diatur di server ini, jadi counter slot belum bisa dibaca.</p>}
      {overview.length === 0 ? (
        <p className="rounded-lg border bg-paper p-6 text-lg text-muted">Belum ada event. Mulai dengan <Link href="/dashboard/events/new" className="font-medium text-ink underline underline-offset-4">membuat event</Link>, lalu tambahkan kategori lombanya.</p>
      ) : (
        overview.map((event) => <EventCard key={event.id} event={event} redisReady={redisReady} />)
      )}
    </div>
  );
}

function EventCard({ event, redisReady }: { event: OverviewEvent; redisReady: boolean }) {
  const status = statusLabel[event.status];
  const confirmed = event.categories.reduce((sum, c) => sum + c.confirmedCount, 0);
  const quota = event.categories.reduce((sum, c) => sum + c.totalQuota, 0);
  return (
    <section aria-labelledby={`event-${event.id}`} className="rounded-lg border bg-paper">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b px-5 py-4 sm:px-6">
        <div className="min-w-0">
          <span className={cn("inline-block rounded-full px-2.5 py-0.5 text-sm font-semibold", status.className)}>{status.text}</span>
          <h2 id={`event-${event.id}`} className="mt-2 font-bib text-3xl font-bold"><Link href={`/dashboard/events/${event.id}`} className="underline-offset-4 hover:underline">{event.title}</Link></h2>
          <p className="text-muted"><time dateTime={event.eventDate.toISOString()}>{formatDate(event.eventDate)}</time> · {event.location}</p>
          {event.status !== "DRAFT" && (
            <p className="mt-2 flex flex-wrap gap-x-4 text-sm font-semibold">
              {event.status === "PUBLISHED" && <Link href={`/dashboard/events/${event.id}/simulator`} className="text-ribbon underline-offset-4 hover:underline">Simulator war tiket</Link>}
              <a href={`/scanner/${event.id}`} className="underline-offset-4 hover:underline">Scanner race pack</a>
              <Link href={`/events/${event.slug}`} className="underline-offset-4 hover:underline">Halaman publik</Link>
            </p>
          )}
        </div>
        <p className="sm:text-right"><span className="font-bib text-4xl font-bold num">{formatNumber(confirmed)}</span><span className="text-muted num"> / {formatNumber(quota)}</span><br /><span className="text-sm text-muted">pelari terkonfirmasi</span></p>
      </div>
      <ul className="divide-y">
        {event.categories.map((c) => <CategoryRow key={c.id} category={c} closed={event.status === "CLOSED"} onSale={event.status === "PUBLISHED"} redisReady={redisReady} />)}
      </ul>
      {event.promos.length > 0 && (
        <div className="border-t px-5 py-4 sm:px-6">
          <h3 className="font-semibold">Kode promo</h3>
          <ul className="mt-2 flex flex-wrap gap-2">
            {event.promos.map((p) => {
              const full = p.usedCount >= p.maxUses;
              return (
                <li key={p.id} className={cn("rounded-md border px-3 py-1.5 text-sm", (!p.isActive || full) && "text-muted")}>
                  <span className="font-mono font-semibold text-ink">{p.code}</span> · {p.discountType === "PERCENTAGE" ? `${p.discountValue}%` : formatRupiah(p.discountValue)} · <span className="num">{p.usedCount}/{p.maxUses}</span> terpakai{!p.isActive ? " · nonaktif" : full ? " · habis" : ""}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}

function CategoryRow({ category: c, closed, onSale, redisReady }: { category: OverviewEvent["categories"][number]; closed: boolean; onSale: boolean; redisReady: boolean }) {
  const confirmedPct = (c.confirmedCount / c.totalQuota) * 100;
  const holdPct = (c.holds / c.totalQuota) * 100;
  const inSync = c.availableInRedis === c.availableInDb;
  return (
    <li className="grid gap-x-6 gap-y-3 px-5 py-4 sm:px-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1.2fr)_minmax(0,1.15fr)] lg:items-center">
      <div className="flex min-w-0 items-center gap-3">
        <span className="shrink-0 rounded-md border-2 border-ink px-2 py-0.5 font-bib text-2xl font-bold">{c.bibPrefix}</span>
        <div className="min-w-0">
          <p className="truncate font-semibold">{c.name}</p>
          <p className="text-sm text-muted num">{c.distanceKm} km · naik {formatNumber(c.elevationGainM)} m · cut-off {c.cutOffHours} jam</p>
        </div>
      </div>
      <div>
        <div className="flex h-2.5 overflow-hidden rounded-full bg-fog" aria-hidden>
          <span className="bg-ink" style={{ width: `${confirmedPct}%` }} />
          <span className="bg-wait" style={{ width: `${holdPct}%` }} />
        </div>
        <p className="mt-1.5 text-sm text-muted num">
          <span className="font-semibold text-ink">{c.confirmedCount}</span>/{c.totalQuota} terkonfirmasi
          {c.holds > 0 && <> · {c.holds} sedang ditahan</>}
          {(closed || c.checkedIn > 0) && <> · race pack diambil {c.checkedIn}</>}
        </p>
      </div>
      <dl className="grid grid-cols-[1fr_1fr_1.6fr] gap-3 text-sm lg:text-right">
        <div><dt className="text-muted">Sisa</dt><dd className={cn("font-bib text-2xl font-bold num", c.availableInDb <= 5 && !closed && "text-ribbon")}>{c.availableInDb}</dd></div>
        <div>
          <dt className="text-muted">Redis</dt>
          <dd className="font-bib text-2xl font-bold num">{c.availableInRedis ?? "–"}</dd>
          {redisReady && <dd className={cn("text-xs", !onSale || c.availableInRedis === null ? "text-muted" : inSync ? "text-pass" : "text-wait")}>{!onSale ? "tidak dijual" : c.availableInRedis === null ? "belum ada" : inSync ? "sinkron" : "berbeda"}</dd>}
        </div>
        <div><dt className="text-muted">{c.earlyBird ? "Early bird" : "Harga"}</dt><dd className="font-semibold whitespace-nowrap num">{formatRupiah(c.priceIdr)}</dd>{c.earlyBird && <dd className="text-xs text-muted">sisa {c.earlyBirdLeft} slot</dd>}</div>
      </dl>
    </li>
  );
}
