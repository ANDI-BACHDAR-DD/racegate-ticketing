"use client";

import { ExternalLink, ScanQrCode, Swords, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition, type ReactNode } from "react";
import { deleteCategoryAction, deleteEventAction, saveCategoryAction, savePromoAction, setEventStatusAction } from "@/app/dashboard/events/actions";
import type { EventStatus } from "@/lib/db/schema";
import type { EditorData } from "@/lib/events";
import { cn, formatNumber, formatRupiah } from "@/lib/utils";
import { Button } from "./ui/button";
import { Confirm } from "./ui/confirm";
import { AddButton, EditButton, EditDialog, type Failure } from "./ui/edit-dialog";
import { Field, Input, Select } from "./ui/field";

type Category = EditorData["categories"][number];
type Promo = EditorData["promos"][number];
const toNumber = (value: string) => (value.trim() === "" ? Number.NaN : Number(value.replace(/\D/g, "")));

export function Section({ id, title, note, action, children }: { id: string; title: string; note?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="rounded-lg border bg-paper p-5 sm:p-6">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id={id} className="font-bib text-3xl font-bold">{title}</h2>
          {note && <p className="mt-1 max-w-2xl text-sm text-muted">{note}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Status

const STATUS_COPY: Record<EventStatus, { label: string; tone: string; note: string }> = {
  DRAFT: { label: "Draf", tone: "bg-fog text-muted", note: "Belum terlihat publik dan belum ada counter slot di Redis." },
  PUBLISHED: { label: "Pendaftaran dibuka", tone: "bg-pass-soft text-pass", note: "Counter slot di Redis aktif. Pelari bisa mengunci slot sekarang." },
  CLOSED: { label: "Pendaftaran ditutup", tone: "bg-ink text-white", note: "Counter slot dihapus dari Redis. Slot yang sedang ditahan tetap berlaku sampai habis waktunya." },
};

export function StatusPanel({ data }: { data: EditorData }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string>();
  const { event } = data;
  const copy = STATUS_COPY[event.status];
  const change = (status: EventStatus) => start(async () => {
    const result = await setEventStatusAction(event.id, status);
    setError(result.ok ? undefined : result.message);
  });
  const remove = () => start(async () => {
    const result = await deleteEventAction(event.id);
    if (result.ok) router.push("/dashboard"); else setError(result.message);
  });
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border bg-paper px-5 py-4 sm:px-6">
      <div>
        <span className={cn("inline-block rounded-full px-2.5 py-0.5 text-sm font-semibold", copy.tone)}>{copy.label}</span>
        <p className="mt-1.5 text-sm text-muted">{copy.note}</p>
        {error && <p role="alert" className="mt-1.5 text-sm font-medium text-fail">{error}</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        {event.status === "PUBLISHED" && <Button asChild size="sm"><Link href={`/dashboard/events/${event.id}/simulator`}><Swords aria-hidden />Simulator war tiket</Link></Button>}
        {event.status !== "DRAFT" && <Button asChild variant="outline" size="sm"><a href={`/scanner/${event.id}`}><ScanQrCode aria-hidden />Scanner race pack</a></Button>}
        {event.status !== "DRAFT" && <Button asChild variant="outline" size="sm"><Link href={`/events/${event.slug}`} target="_blank"><ExternalLink aria-hidden />Halaman publik</Link></Button>}
        {event.status === "DRAFT" && <Button size="sm" disabled={pending} onClick={() => change("PUBLISHED")}>Buka pendaftaran</Button>}
        {event.status === "PUBLISHED" && <Confirm trigger={<Button size="sm" variant="outline" disabled={pending}>Tutup pendaftaran</Button>} title="Tutup pendaftaran?" description="Counter slot dihapus dari Redis, jadi tidak ada lagi yang bisa mengunci slot. Pendaftar yang sudah membayar tidak terpengaruh." action="Tutup" onConfirm={() => change("CLOSED")} />}
        {event.status === "PUBLISHED" && <Button size="sm" variant="ghost" disabled={pending} onClick={() => change("DRAFT")}>Kembalikan ke draf</Button>}
        {event.status === "CLOSED" && <Button size="sm" disabled={pending} onClick={() => change("PUBLISHED")}>Buka lagi</Button>}
        {event.status === "DRAFT" && !event.isDemo && <Confirm trigger={<Button size="sm" variant="ghost" disabled={pending}><Trash2 aria-hidden />Hapus event</Button>} title="Hapus event ini?" description="Event, kategori, dan kode promonya dihapus permanen." action="Hapus" onConfirm={remove} />}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Categories

type CategoryForm = { name: string; bibPrefix: string; distanceKm: string; elevationGainM: string; cutOffHours: string; totalQuota: string; regularPriceIdr: string; earlyBirdPriceIdr: string; earlyBirdQuota: string; requiresQualifier: boolean };
const emptyCategory: CategoryForm = { name: "", bibPrefix: "", distanceKm: "", elevationGainM: "0", cutOffHours: "", totalQuota: "", regularPriceIdr: "", earlyBirdPriceIdr: "", earlyBirdQuota: "0", requiresQualifier: false };
const categoryForm = (c: Category): CategoryForm => ({
  name: c.name, bibPrefix: c.bibPrefix, distanceKm: String(c.distanceKm), elevationGainM: String(c.elevationGainM), cutOffHours: String(c.cutOffHours), totalQuota: String(c.totalQuota),
  regularPriceIdr: String(c.regularPriceIdr), earlyBirdPriceIdr: String(c.earlyBirdPriceIdr), earlyBirdQuota: String(c.earlyBirdQuota), requiresQualifier: c.requiresQualifier,
});

function CategoryDialog({ eventId, category, published }: { eventId: string; category?: Category; published: boolean }) {
  const [form, setForm] = useState<CategoryForm>(category ? categoryForm(category) : emptyCategory);
  const [failure, setFailure] = useState<Failure | null>(null);
  const set = (key: keyof CategoryForm, value: string | boolean) => setForm((f) => ({ ...f, [key]: value }));
  const error = (key: string) => failure?.fields?.[key];
  const number = (key: keyof CategoryForm, label: string, hint?: string) => (
    <Field id={`c-${key}`} label={label} hint={hint} error={error(key)}>
      {(p) => <Input inputMode="numeric" value={form[key] as string} onChange={(e) => set(key, e.target.value.replace(/[^\d]/g, ""))} {...p} />}
    </Field>
  );
  return (
    <EditDialog
      title={category ? `Ubah ${category.name}` : "Tambah kategori"}
      trigger={category ? <EditButton label={`Ubah kategori ${category.name}`} /> : <AddButton label="Tambah kategori" />}
      onOpen={() => setForm(category ? categoryForm(category) : emptyCategory)}
      failure={failure} setFailure={setFailure}
      onSave={() => saveCategoryAction(eventId, {
        ...(category && { id: category.id }), name: form.name, bibPrefix: form.bibPrefix, requiresQualifier: form.requiresQualifier,
        distanceKm: toNumber(form.distanceKm), elevationGainM: toNumber(form.elevationGainM), cutOffHours: toNumber(form.cutOffHours), totalQuota: toNumber(form.totalQuota),
        regularPriceIdr: toNumber(form.regularPriceIdr), earlyBirdPriceIdr: toNumber(form.earlyBirdPriceIdr), earlyBirdQuota: toNumber(form.earlyBirdQuota),
      })}
    >
      <div className="grid gap-4 sm:grid-cols-[1fr_8rem]">
        <Field id="c-name" label="Nama kategori" error={error("name")}>{(p) => <Input value={form.name} onChange={(e) => set("name", e.target.value)} {...p} />}</Field>
        <Field id="c-bibPrefix" label="Awalan BIB" error={error("bibPrefix")}>{(p) => <Input value={form.bibPrefix} onChange={(e) => set("bibPrefix", e.target.value.toUpperCase())} {...p} />}</Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        {number("distanceKm", "Jarak (km)")}
        {number("elevationGainM", "Elevasi naik (m)")}
        {number("cutOffHours", "Cut-off (jam)")}
      </div>
      {number("totalQuota", "Kuota pelari", published ? "Event sedang dibuka: counter Redis ikut bergeser sebesar perubahan kuota." : undefined)}
      <div className="grid gap-4 sm:grid-cols-2">
        {number("regularPriceIdr", "Harga reguler (Rp)")}
        {number("earlyBirdPriceIdr", "Harga early bird (Rp)")}
      </div>
      {number("earlyBirdQuota", "Kuota early bird", "Harga early bird berlaku sampai sebanyak ini pelari terkonfirmasi atau sedang menahan slot early bird.")}
      <label className="flex items-center gap-2 font-medium"><input type="checkbox" checked={form.requiresQualifier} onChange={(e) => set("requiresQualifier", e.target.checked)} className="size-4 accent-[var(--color-ribbon)]" />Wajib melampirkan hasil lomba sebelumnya</label>
    </EditDialog>
  );
}

function DeleteCategory({ eventId, category }: { eventId: string; category: Category }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string>();
  return (
    <>
      <Confirm
        trigger={<Button size="sm" variant="ghost" disabled={pending} aria-label={`Hapus kategori ${category.name}`}><Trash2 aria-hidden />Hapus</Button>}
        title={`Hapus ${category.name}?`} description="Kategori ini dan counter slotnya di Redis dihapus permanen." action="Hapus"
        onConfirm={() => start(async () => { const r = await deleteCategoryAction(eventId, category.id); if (r.ok) router.refresh(); else setError(r.message); })}
      />
      {error && <span role="alert" className="text-sm text-fail">{error}</span>}
    </>
  );
}

export function CategoriesSection({ data }: { data: EditorData }) {
  const { event, categories } = data;
  const published = event.status === "PUBLISHED";
  return (
    <Section id="categories" title="Kategori lomba" note="Nomor BIB dibuat berurutan per kategori dengan awalannya, misalnya 50K-0042." action={<CategoryDialog eventId={event.id} published={published} />}>
      {categories.length === 0 ? <p className="text-muted">Belum ada kategori. Tambahkan minimal satu sebelum membuka pendaftaran.</p> : (
        <ul className="divide-y border-y">
          {categories.map((c) => (
            <li key={c.id} className="grid gap-x-6 gap-y-2 py-4 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_auto] md:items-center">
              <div className="flex min-w-0 items-center gap-3">
                <span className="shrink-0 rounded-md border-2 border-ink px-2 py-0.5 font-bib text-2xl font-bold">{c.bibPrefix}</span>
                <div className="min-w-0">
                  <p className="truncate font-semibold">{c.name}</p>
                  <p className="text-sm text-muted num">{c.distanceKm} km · naik {formatNumber(c.elevationGainM)} m · cut-off {c.cutOffHours} jam{c.requiresQualifier ? " · wajib kualifikasi" : ""}</p>
                </div>
              </div>
              <p className="text-sm num"><span className="font-semibold">{c.confirmedCount}</span>/{c.totalQuota} terkonfirmasi{c.holds > 0 && <span className="text-muted"> · {c.holds} ditahan</span>}</p>
              <p className="text-sm num"><span className="font-semibold">{formatRupiah(c.regularPriceIdr)}</span><span className="text-muted"> · early bird {formatRupiah(c.earlyBirdPriceIdr)} untuk {c.earlyBirdQuota} pelari</span></p>
              <div className="flex flex-wrap items-center gap-1">
                <CategoryDialog eventId={event.id} category={c} published={published} />
                {c.registrations === 0 && <DeleteCategory eventId={event.id} category={c} />}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Promo codes

type PromoForm = { code: string; discountType: "PERCENTAGE" | "FIXED_IDR"; discountValue: string; maxUses: string; isActive: boolean };
const emptyPromo: PromoForm = { code: "", discountType: "PERCENTAGE", discountValue: "", maxUses: "", isActive: true };
const promoForm = (p: Promo): PromoForm => ({ code: p.code, discountType: p.discountType, discountValue: String(p.discountValue), maxUses: String(p.maxUses), isActive: p.isActive });

function PromoDialog({ eventId, promo }: { eventId: string; promo?: Promo }) {
  const [form, setForm] = useState<PromoForm>(promo ? promoForm(promo) : emptyPromo);
  const [failure, setFailure] = useState<Failure | null>(null);
  const set = <K extends keyof PromoForm>(key: K, value: PromoForm[K]) => setForm((f) => ({ ...f, [key]: value }));
  const error = (key: string) => failure?.fields?.[key];
  return (
    <EditDialog
      title={promo ? `Ubah ${promo.code}` : "Tambah kode promo"}
      trigger={promo ? <EditButton label={`Ubah kode promo ${promo.code}`} /> : <AddButton label="Tambah kode promo" />}
      onOpen={() => setForm(promo ? promoForm(promo) : emptyPromo)}
      failure={failure} setFailure={setFailure}
      onSave={() => savePromoAction(eventId, { ...(promo && { id: promo.id }), code: form.code, discountType: form.discountType, discountValue: toNumber(form.discountValue), maxUses: toNumber(form.maxUses), isActive: form.isActive })}
    >
      <Field id="p-code" label="Kode" hint="Pelari mengetiknya di halaman event. Huruf besar dan angka." error={error("code")}>{(p) => <Input value={form.code} onChange={(e) => set("code", e.target.value.toUpperCase().replace(/\s/g, ""))} {...p} />}</Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="p-type" label="Jenis diskon" error={error("discountType")}>
          {(p) => <Select value={form.discountType} onChange={(e) => set("discountType", e.target.value as PromoForm["discountType"])} {...p}><option value="PERCENTAGE">Persen</option><option value="FIXED_IDR">Potongan rupiah</option></Select>}
        </Field>
        <Field id="p-value" label={form.discountType === "PERCENTAGE" ? "Diskon (%)" : "Potongan (Rp)"} error={error("discountValue")}>{(p) => <Input inputMode="numeric" value={form.discountValue} onChange={(e) => set("discountValue", e.target.value.replace(/[^\d]/g, ""))} {...p} />}</Field>
      </div>
      <Field id="p-max" label="Batas pemakaian" hint={promo ? `Sudah terpakai ${promo.usedCount}, termasuk slot yang sedang ditahan.` : "Dihitung atomik di Redis, jadi tidak bisa terpakai melebihi batas ini."} error={error("maxUses")}>{(p) => <Input inputMode="numeric" value={form.maxUses} onChange={(e) => set("maxUses", e.target.value.replace(/[^\d]/g, ""))} {...p} />}</Field>
      <label className="flex items-center gap-2 font-medium"><input type="checkbox" checked={form.isActive} onChange={(e) => set("isActive", e.target.checked)} className="size-4 accent-[var(--color-ribbon)]" />Aktif, bisa dipakai pelari</label>
    </EditDialog>
  );
}

export function PromosSection({ data }: { data: EditorData }) {
  const { event, promos } = data;
  return (
    <Section id="promos" title="Kode promo" note="Sisa pemakaian tiap kode dijaga atomik di Redis bersama slotnya: kode untuk 10 orang tidak bisa dipakai 11 orang." action={<PromoDialog eventId={event.id} />}>
      {promos.length === 0 ? <p className="text-muted">Belum ada kode promo.</p> : (
        <ul className="divide-y border-y">
          {promos.map((p) => {
            const full = p.usedCount >= p.maxUses;
            return (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <p className="min-w-0"><span className="font-mono font-semibold">{p.code}</span><span className="text-muted"> · {p.discountType === "PERCENTAGE" ? `${p.discountValue}%` : formatRupiah(p.discountValue)} · <span className="num">{p.usedCount}/{p.maxUses}</span> terpakai</span></p>
                <span className="flex items-center gap-2">
                  <span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold", !p.isActive ? "bg-fog text-muted" : full ? "bg-wait-soft text-wait" : "bg-pass-soft text-pass")}>{!p.isActive ? "Nonaktif" : full ? "Habis" : "Aktif"}</span>
                  <PromoDialog eventId={event.id} promo={p} />
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}
