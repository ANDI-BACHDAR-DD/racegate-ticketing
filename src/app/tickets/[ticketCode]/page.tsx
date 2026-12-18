import type { Metadata } from "next";
import { CircleCheck } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Logo } from "@/components/logo";
import { PrintButton } from "@/components/print-button";
import { RacePassQr } from "@/components/race-pass-qr";
import { formatRaceStart } from "@/lib/public-event";
import { getRacePass } from "@/lib/tickets";
import { formatNumber } from "@/lib/utils";

export const dynamic = "force-dynamic";
// The ticket code is the key to this page: keep it out of search engines and out of links to other sites.
export const metadata: Metadata = { title: "Race pass", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function TicketPage({ params }: PageProps<"/tickets/[ticketCode]">) {
  const { ticketCode } = await params;
  const pass = await getRacePass(decodeURIComponent(ticketCode).toUpperCase());
  if (!pass) notFound();
  const checkedIn = pass.checkedInAt && new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: pass.event.timezone }).format(pass.checkedInAt).replace(":", ".");

  return (
    <>
      <header className="mx-auto max-w-3xl px-4 py-4 sm:px-6 print:hidden"><Logo /></header>
      <main className="mx-auto max-w-3xl space-y-6 px-4 pt-2 pb-20 sm:px-6 print:p-0">
        <article className="relative overflow-hidden rounded-xl border bg-paper shadow-[0_18px_40px_-24px_rgb(22_32_43/0.45)] print:shadow-none" aria-labelledby="pass-title">
          <div className="flex flex-wrap items-center justify-between gap-x-4 bg-ribbon px-5 py-2.5 text-white sm:px-7 print:border-b-2 print:border-ink print:bg-transparent print:text-ink">
            <span className="font-bib text-xl font-semibold">{pass.event.title}</span>
            <span className="font-bib text-xl font-semibold">{pass.category}</span>
          </div>
          {["left-3 top-14", "right-3 top-14", "left-3 bottom-3", "right-3 bottom-3"].map((at) => <span key={at} aria-hidden className={`absolute ${at} size-2.5 rounded-full border border-line bg-fog`} />)}

          <div className="grid gap-6 px-7 pt-5 pb-7 sm:grid-cols-[minmax(0,1fr)_15rem] sm:items-center">
            <div className="min-w-0">
              <h1 id="pass-title" className="sr-only">Race pass {pass.bib}</h1>
              <p className="font-bib text-[clamp(4rem,19vw,6rem)] leading-[0.85] font-bold tracking-tight whitespace-nowrap num sm:text-[5.5rem]">{pass.bib}</p>
              <p className="mt-3 font-bib text-3xl font-semibold break-words">{pass.name}</p>
              <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-3 border-t pt-4 text-sm">
                <div className="col-span-2"><dt className="text-muted">Start</dt><dd className="font-semibold">{formatRaceStart(pass.event.eventDate, pass.event.timezone, pass.timezoneLabel)}</dd></div>
                <div className="col-span-2"><dt className="text-muted">Lokasi</dt><dd className="font-semibold">{pass.event.location}</dd></div>
                <div><dt className="text-muted">Jarak dan naik</dt><dd className="font-semibold num">{pass.distanceKm} km · {formatNumber(pass.elevationGainM)} m</dd></div>
                <div><dt className="text-muted">Cut-off</dt><dd className="font-semibold num">{pass.cutOffHours} jam</dd></div>
                <div><dt className="text-muted">Ukuran jersey</dt><dd className="font-semibold">{pass.jerseySize ?? "-"}</dd></div>
                <div><dt className="text-muted">Kode tiket</dt><dd className="font-mono font-semibold">{pass.ticketCode}</dd></div>
              </dl>
            </div>
            <div className="mx-auto w-full max-w-60">
              <div className="rounded-lg border-2 border-ink bg-white p-2">
                <RacePassQr token={pass.qrToken} label={`Kode QR race pass ${pass.bib}`} />
              </div>
              <p className="mt-2 text-center text-xs text-muted">Pindai di meja race pack. Kode ini bertanda tangan digital, jadi panitia bisa memeriksanya tanpa internet.</p>
            </div>
          </div>
        </article>

        {checkedIn ? (
          <p role="status" className="flex items-center gap-2 rounded-md bg-pass-soft px-4 py-3 font-medium text-pass"><CircleCheck className="size-5 shrink-0" aria-hidden />Race pack sudah diambil pada {checkedIn}.</p>
        ) : (
          <p className="rounded-md border bg-paper px-4 py-3 text-muted print:hidden">Bawa halaman ini (atau hasil cetaknya) dan kartu identitas saat mengambil race pack. Kecerahan layar sebaiknya penuh.</p>
        )}

        <div className="flex flex-wrap items-center gap-3 print:hidden">
          <PrintButton />
          <Link href={`/events/${pass.event.slug}`} className="font-medium underline underline-offset-4">Halaman event</Link>
        </div>
        <p className="text-sm text-muted print:hidden">Siapa pun yang memegang tautan ini bisa melihat race pass-mu. Jangan bagikan di media sosial.</p>
      </main>
    </>
  );
}
