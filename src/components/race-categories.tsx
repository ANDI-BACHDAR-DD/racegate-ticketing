"use client";

import { useQuery } from "@tanstack/react-query";
import { LoaderCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api, ApiError } from "@/lib/api-client";
import type { PublicEvent } from "@/lib/public-event";
import type { Lock } from "@/lib/registration";
import { cn, formatNumber, formatRupiah } from "@/lib/utils";
import { Button } from "./ui/button";
import { Field, Input } from "./ui/field";

type Availability = { at: string; categories: Record<string, number | null> };

/**
 * The categories with their live place counters. The counters are polled every 3 seconds from Redis, the same numbers
 * the lock script decides on, so what a runner sees is never more optimistic than what they can get.
 */
export function RaceCategories({ event, categories, open }: { event: PublicEvent["event"]; categories: PublicEvent["categories"]; open: boolean }) {
  const router = useRouter();
  const [promoCode, setPromoCode] = useState("");
  const [promoError, setPromoError] = useState<string>();
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const live = useQuery({
    queryKey: ["availability", event.id],
    queryFn: () => api<Availability>(`/api/events/${event.id}/availability`),
    refetchInterval: open ? 3000 : false,
    initialData: { at: "", categories: Object.fromEntries(categories.map((c) => [c.id, c.available])) },
  });

  async function secure(categoryId: string) {
    setBusy(categoryId);
    setErrors((e) => ({ ...e, [categoryId]: "" }));
    setPromoError(undefined);
    try {
      const lock = await api<Lock>("/api/registrations/lock", { method: "POST", body: { eventId: event.id, categoryId, promoCode } });
      router.push(`/events/${event.slug}/register/${lock.registrationId}`);
    } catch (error) {
      const e = error instanceof ApiError ? error : new ApiError(0, "UNKNOWN", "Slot belum bisa dikunci. Coba lagi.");
      if (e.fields.promoCode) setPromoError(e.fields.promoCode);
      else setErrors((all) => ({ ...all, [categoryId]: e.message }));
      setBusy(null);
      void live.refetch();
    }
  }

  return (
    <div className="space-y-6">
      {open && (
        <div className="max-w-sm">
          <Field id="promo" label="Kode promo (opsional)" hint="Dipakai untuk kategori yang kamu amankan." error={promoError}>
            {(p) => <Input value={promoCode} onChange={(e) => { setPromoCode(e.target.value.toUpperCase().replace(/\s/g, "")); setPromoError(undefined); }} autoComplete="off" {...p} />}
          </Field>
        </div>
      )}
      <ul className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
        {categories.map((c) => {
          const left = live.data.categories[c.id] ?? null;
          const soldOut = left !== null && left <= 0;
          const canLock = open && left !== null && !soldOut;
          return (
            <li key={c.id} className="flex flex-col rounded-xl border bg-paper">
              <div className="flex items-center justify-between rounded-t-xl bg-ink px-5 py-2.5 text-white">
                <span className="font-bib text-2xl font-bold">{c.bibPrefix}</span>
                <span className="text-sm">{c.distanceKm} km · naik {formatNumber(c.elevationGainM)} m</span>
              </div>
              <div className="flex flex-1 flex-col px-5 pt-4 pb-5">
                <h3 className="text-lg font-bold">{c.name}</h3>
                <p className="text-sm text-muted">Cut-off {c.cutOffHours} jam{c.requiresQualifier ? " · wajib hasil lomba trail sebelumnya" : ""}</p>
                <p className="mt-4 flex items-end gap-2" aria-live="polite">
                  <span className={cn("font-bib text-6xl leading-none font-bold num", soldOut ? "text-muted" : left !== null && left <= 5 && "text-ribbon")}>{left === null ? "–" : formatNumber(Math.max(0, left))}</span>
                  <span className="pb-1 text-muted">{soldOut ? "slot habis" : `slot tersisa dari ${formatNumber(c.totalQuota)}`}</span>
                </p>
                <p className="mt-3">
                  <span className="text-xl font-bold num">{formatRupiah(c.priceIdr)}</span>
                  {c.earlyBird ? <span className="ml-2 rounded-full bg-ribbon-soft px-2 py-0.5 text-sm font-semibold text-ribbon-dark">Early bird · sisa {c.earlyBirdLeft}</span> : null}
                </p>
                {c.earlyBird && <p className="text-sm text-muted">Setelahnya {formatRupiah(c.regularPriceIdr)}</p>}
                <div className="mt-auto pt-5">
                  <Button className="w-full" disabled={!canLock || busy !== null} onClick={() => secure(c.id)}>
                    {busy === c.id ? <><LoaderCircle className="animate-spin" aria-hidden />Mengunci slot</> : !open ? "Pendaftaran ditutup" : soldOut ? "Slot habis" : "Amankan slot"}
                  </Button>
                  {errors[c.id] && <p role="alert" className="mt-2 text-sm font-medium text-fail">{errors[c.id]}</p>}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      {open && <p className="text-sm text-muted">Setelah slot terkunci, kamu punya 10 menit untuk mengisi data pelari dan membayar. Lewat dari itu, slotnya kembali ke publik.</p>}
    </div>
  );
}
