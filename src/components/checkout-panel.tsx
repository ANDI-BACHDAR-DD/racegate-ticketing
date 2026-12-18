"use client";

import { LoaderCircle, TimerReset } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { api, ApiError } from "@/lib/api-client";
import type { Payment } from "@/lib/payments";
import { loadSnap } from "@/lib/snap-client";
import type { RunnerInput } from "@/lib/registration";
import { cn } from "@/lib/utils";
import { Button } from "./ui/button";
import { Confirm } from "./ui/confirm";
import { Field, FormMessage, Input, Select } from "./ui/field";

type Saved = Omit<RunnerInput, "qualifierUrl"> & { qualifierUrl?: string | null };
const EMPTY: RunnerInput = { runnerName: "", runnerEmail: "", runnerPhone: "", emergencyContactName: "", emergencyContactPhone: "", bloodType: "O+", jerseySize: "M", qualifierUrl: "" };

/**
 * The 10-minute countdown. It counts against the server's clock (the page sends its own "now"), so a phone whose clock
 * is a few minutes off still shows the time the server will actually enforce.
 */
function useCountdown(expiresAt: string, serverNow: string) {
  const [offset] = useState(() => new Date(serverNow).getTime() - Date.now());
  const end = new Date(expiresAt).getTime();
  const [left, setLeft] = useState(() => Math.max(0, end - (Date.now() + offset)));
  useEffect(() => {
    const timer = setInterval(() => setLeft(Math.max(0, end - (Date.now() + offset))), 250);
    return () => clearInterval(timer);
  }, [end, offset]);
  return left;
}

export function CheckoutPanel({ registrationId, slug, expiresAt, serverNow, requiresQualifier, saved, amountIdr, demo, onlinePayment, sandbox, awaitingPayment }: {
  registrationId: string; slug: string; expiresAt: string; serverNow: string; requiresQualifier: boolean; saved: Saved | null;
  amountIdr: number; demo: boolean; onlinePayment: boolean; sandbox: boolean; awaitingPayment: boolean;
}) {
  const router = useRouter();
  const left = useCountdown(expiresAt, serverNow);
  const [form, setForm] = useState<RunnerInput>(saved ? { ...EMPTY, ...saved, qualifierUrl: saved.qualifierUrl ?? "" } : EMPTY);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string>();
  const [done, setDone] = useState(Boolean(saved?.runnerName && saved.runnerEmail));
  const [pending, start] = useTransition();
  const expired = left <= 0;
  const minutes = Math.floor(left / 60_000);
  const seconds = Math.floor((left % 60_000) / 1000);

  useEffect(() => { if (expired) router.refresh(); }, [expired, router]);

  const set = (key: keyof RunnerInput, value: string) => { setDone(false); setForm((f) => ({ ...f, [key]: value })); };
  const save = () => start(async () => {
    try {
      await api(`/api/registrations/${registrationId}`, { method: "PATCH", body: form });
      setFields({}); setMessage(undefined); setDone(true);
    } catch (error) {
      const e = error instanceof ApiError ? error : new ApiError(0, "UNKNOWN", "Data belum tersimpan. Coba lagi.");
      setFields(e.fields); setMessage(e.code === "INVALID_INPUT" ? undefined : e.message);
      if (e.code === "HOLD_ENDED") router.refresh();
    }
  });
  // "waiting": Midtrans has the transaction (a VA number or QRIS code) but the money has not arrived yet.
  const [paying, setPaying] = useState<"idle" | "waiting">(awaitingPayment ? "waiting" : "idle");
  const [payError, setPayError] = useState<string>();

  // While Midtrans confirms, ask our server every 2 seconds whether the webhook has arrived.
  useEffect(() => {
    if (paying !== "waiting") return;
    const timer = setInterval(async () => {
      const status = await api<{ status: string }>(`/api/registrations/${registrationId}`).catch(() => null);
      if (status && status.status !== "PENDING_PAYMENT") router.refresh();
    }, 2000);
    return () => clearInterval(timer);
  }, [paying, registrationId, router]);

  const pay = () => start(async () => {
    setPayError(undefined);
    try {
      const payment = await api<Payment>(`/api/registrations/${registrationId}/pay`, { method: "POST" });
      if (payment.free) return router.refresh();
      await loadSnap(payment.scriptUrl, payment.clientKey);
      window.snap?.pay(payment.token, {
        onSuccess: () => setPaying("waiting"),
        onPending: () => setPaying("waiting"),
        onError: () => setPayError("Pembayaran gagal. Coba lagi atau pilih metode lain."),
      });
    } catch (error) {
      setPayError(error instanceof ApiError ? error.message : "Pembayaran belum bisa dibuka. Coba lagi.");
      if (error instanceof ApiError && error.code === "HOLD_ENDED") router.refresh();
    }
  });
  const simulate = () => start(async () => {
    setPayError(undefined);
    try {
      await api(`/api/registrations/${registrationId}/simulate`, { method: "POST" });
      router.refresh();
    } catch (error) {
      setPayError(error instanceof ApiError ? error.message : "Simulasi pembayaran gagal. Coba lagi.");
    }
  });

  const cancel = () => start(async () => {
    await api(`/api/registrations/${registrationId}/cancel`, { method: "POST" }).catch(() => undefined);
    router.refresh();
  });

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_18rem] lg:items-start">
      <form className="space-y-4 rounded-lg border bg-paper p-5 sm:p-6" noValidate onSubmit={(e) => { e.preventDefault(); if (!pending && !expired) save(); }}>
        <h2 className="font-bib text-3xl font-bold">Data pelari</h2>
        <Field id="runnerName" label="Nama di BIB" hint="Dicetak di nomor dada. Maksimal 60 huruf." error={fields.runnerName}>{(p) => <Input value={form.runnerName} onChange={(e) => set("runnerName", e.target.value)} autoComplete="name" {...p} />}</Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="runnerEmail" label="Email" hint="E-ticket dikirim ke sini." error={fields.runnerEmail}>{(p) => <Input type="email" value={form.runnerEmail} onChange={(e) => set("runnerEmail", e.target.value)} autoComplete="email" {...p} />}</Field>
          <Field id="runnerPhone" label="Nomor WhatsApp" error={fields.runnerPhone}>{(p) => <Input type="tel" value={form.runnerPhone} onChange={(e) => set("runnerPhone", e.target.value)} autoComplete="tel" {...p} />}</Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="emergencyContactName" label="Nama kontak darurat" error={fields.emergencyContactName}>{(p) => <Input value={form.emergencyContactName} onChange={(e) => set("emergencyContactName", e.target.value)} {...p} />}</Field>
          <Field id="emergencyContactPhone" label="Nomor kontak darurat" error={fields.emergencyContactPhone}>{(p) => <Input type="tel" value={form.emergencyContactPhone} onChange={(e) => set("emergencyContactPhone", e.target.value)} {...p} />}</Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="bloodType" label="Golongan darah" hint="Untuk tim medis di lintasan." error={fields.bloodType}>
            {(p) => <Select value={form.bloodType} onChange={(e) => set("bloodType", e.target.value)} {...p}>{["O+", "O-", "A+", "A-", "B+", "B-", "AB+", "AB-", "O", "A", "B", "AB"].map((b) => <option key={b} value={b}>{b.length <= 2 && !/[+-]/.test(b) ? `${b} (rhesus tidak tahu)` : b}</option>)}</Select>}
          </Field>
          <Field id="jerseySize" label="Ukuran jersey" error={fields.jerseySize}>
            {(p) => <Select value={form.jerseySize} onChange={(e) => set("jerseySize", e.target.value)} {...p}>{["XS", "S", "M", "L", "XL", "XXL"].map((s) => <option key={s}>{s}</option>)}</Select>}
          </Field>
        </div>
        {requiresQualifier && (
          <Field id="qualifierUrl" label="Hasil lomba trail sebelumnya" hint="Tautan ke hasil resmi, ITRA, atau Strava. Wajib untuk kategori ini." error={fields.qualifierUrl}>
            {(p) => <Input type="url" placeholder="https://" value={form.qualifierUrl ?? ""} onChange={(e) => set("qualifierUrl", e.target.value)} {...p} />}
          </Field>
        )}
        {message && <FormMessage>{message}</FormMessage>}
        {done && <FormMessage tone="success">Data pelari tersimpan. Slotmu tetap ditahan sampai waktu habis.</FormMessage>}
        <Button type="submit" disabled={pending || expired}>{pending && <LoaderCircle className="animate-spin" aria-hidden />}Simpan data pelari</Button>
      </form>

      <aside className="space-y-4 lg:sticky lg:top-6">
        <div className={cn("rounded-lg border-2 bg-paper p-5 text-center", left < 120_000 ? "border-ribbon" : "border-ink")} role="timer" aria-live="off">
          <p className="flex items-center justify-center gap-1.5 text-sm text-muted"><TimerReset className="size-4" aria-hidden />Slot ditahan selama</p>
          <p className={cn("font-bib text-7xl leading-none font-bold num", left < 120_000 && "text-ribbon")}>{String(minutes).padStart(2, "0")}:{String(seconds).padStart(2, "0")}</p>
          <p className="mt-2 text-sm text-muted">Lewat dari itu, slot kembali ke publik.</p>
        </div>
        <div className="space-y-3 rounded-lg border bg-paper p-5 text-sm">
          <p className="font-semibold">Pembayaran</p>
          {!done ? (
            <p className="text-muted">Simpan data pelari dulu. Tombol bayar muncul setelah datanya lengkap.</p>
          ) : (
            <>
              {paying === "waiting" ? (
                <>
                  <p role="status" className="flex items-start gap-2 text-muted"><LoaderCircle className="mt-0.5 size-4 shrink-0 animate-spin" aria-hidden />Menunggu pembayaran. Selesaikan sesuai instruksi Midtrans (nomor VA atau QRIS); halaman ini berubah sendiri begitu lunas.</p>
                  <Button variant="outline" className="w-full" disabled={pending || expired} onClick={pay}>Lihat lagi instruksi pembayaran</Button>
                  {sandbox && <p className="text-xs text-muted">Mode sandbox: uang sungguhan tidak dipakai. Bayar nomor VA atau QRIS-nya di <a href="https://simulator.sandbox.midtrans.com" target="_blank" rel="noreferrer" className="font-medium text-ink underline underline-offset-2">simulator Midtrans</a>.</p>}
                </>
              ) : amountIdr === 0 ? (
                <Button className="w-full" disabled={pending || expired} onClick={pay}>Konfirmasi pendaftaran gratis</Button>
              ) : onlinePayment ? (
                <Button className="w-full" disabled={pending || expired} onClick={pay}>Bayar dengan QRIS atau VA</Button>
              ) : (
                <p className="text-muted">Pembayaran online belum diaktifkan di server ini.</p>
              )}
              {demo && amountIdr > 0 && onlinePayment && (
                <>
                  <Button variant="outline" className="w-full" disabled={pending || expired} onClick={simulate}>Simulasikan pembayaran lunas</Button>
                  <p className="text-xs text-muted">Khusus event demo: mengirim notifikasi settlement bertanda tangan SHA-512 ke webhook yang sama dengan Midtrans.</p>
                </>
              )}
            </>
          )}
          {payError && <p role="alert" className="font-medium text-fail">{payError}</p>}
        </div>
        <Confirm
          trigger={<Button variant="ghost" className="w-full" disabled={pending}>Batalkan dan lepas slot</Button>}
          title="Lepas slot ini?" description="Slotmu langsung kembali ke publik dan bisa diambil pelari lain." action="Lepas slot" onConfirm={cancel}
        />
        <p className="text-center text-sm"><Link href={`/events/${slug}`} className="underline underline-offset-4">Kembali ke halaman event</Link></p>
      </aside>
    </div>
  );
}
