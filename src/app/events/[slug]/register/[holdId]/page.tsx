import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { CheckoutPanel } from "@/components/checkout-panel";
import { Logo } from "@/components/logo";
import { Button } from "@/components/ui/button";
import { midtransConfig } from "@/lib/midtrans";
import { awaitingPayment } from "@/lib/payments";
import { getCheckout } from "@/lib/registration";
import { formatRupiah } from "@/lib/utils";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Pendaftaran", robots: { index: false } };

export default async function CheckoutPage({ params }: PageProps<"/events/[slug]/register/[holdId]">) {
  const { slug, holdId } = await params;
  const checkout = z.uuid().safeParse(holdId).success ? await getCheckout(holdId) : null;
  if (!checkout || checkout.event.slug !== slug) notFound();
  const { r, category, event, promoCode } = checkout;
  const midtrans = midtransConfig();
  const waiting = r.status === "PENDING_PAYMENT" && (await awaitingPayment(r.ticketCode));

  return (
    <>
      <header className="mx-auto max-w-6xl px-4 py-4 sm:px-6"><Logo /></header>
      <main className="mx-auto max-w-6xl space-y-6 px-4 pt-4 pb-20 sm:px-6">
        <div>
          <p className="text-muted"><Link href={`/events/${event.slug}`} className="underline-offset-4 hover:underline">{event.title}</Link></p>
          <h1 className="font-bib text-5xl font-bold">{category.name}</h1>
          <p className="mt-1 text-lg">
            <span className="font-semibold num">{formatRupiah(r.amountPaidIdr)}</span>
            <span className="text-muted"> · {r.earlyBird ? "harga early bird" : "harga reguler"}{promoCode ? ` · kode ${promoCode}` : ""} · tiket {r.ticketCode}</span>
          </p>
        </div>
        {r.status === "PENDING_PAYMENT" ? (
          <CheckoutPanel
            registrationId={r.id} slug={event.slug} amountIdr={r.amountPaidIdr} demo={event.isDemo} onlinePayment={midtrans !== null} sandbox={midtrans?.production === false} awaitingPayment={waiting} expiresAt={r.expiresAt.toISOString()} serverNow={new Date().toISOString()} requiresQualifier={category.requiresQualifier}
            saved={r.runnerName ? { runnerName: r.runnerName, runnerEmail: r.runnerEmail ?? "", runnerPhone: r.runnerPhone ?? "", emergencyContactName: r.emergencyContactName ?? "", emergencyContactPhone: r.emergencyContactPhone ?? "", bloodType: (r.bloodType ?? "O+") as "O+", jerseySize: (r.jerseySize ?? "M") as "M", qualifierUrl: r.qualifierUrl } : null}
          />
        ) : (
          <div className="max-w-2xl space-y-4 rounded-lg border bg-paper p-6">
            {r.status === "CONFIRMED" ? (
              <>
                <h2 className="font-bib text-3xl font-bold">Pendaftaran terkonfirmasi</h2>
                <p className="text-lg">Nomor BIB <span className="font-bib text-3xl font-bold">{r.bibNumber}</span> atas nama {r.runnerName}.</p>
                <p className="text-muted">Kode tiketmu <span className="font-mono font-semibold text-ink">{r.ticketCode}</span>. Race pass berisi kode QR yang dipindai panitia saat kamu mengambil race pack.</p>
                <Button asChild><Link href={`/tickets/${r.ticketCode}`}>Buka race pass</Link></Button>
              </>
            ) : (
              <>
                <h2 className="font-bib text-3xl font-bold">{r.status === "CANCELLED" ? "Slot sudah dilepas" : "Waktu 10 menit habis"}</h2>
                <p className="text-muted">{r.status === "CANCELLED" ? "Kamu membatalkan pendaftaran ini, dan slotnya sudah kembali ke publik." : "Pembayaran tidak selesai tepat waktu, jadi slotnya kembali ke publik."} Kalau masih ada slot, kamu bisa mencoba lagi.</p>
                <Button asChild><Link href={`/events/${event.slug}`}>Kembali ke halaman event</Link></Button>
              </>
            )}
          </div>
        )}
      </main>
    </>
  );
}
