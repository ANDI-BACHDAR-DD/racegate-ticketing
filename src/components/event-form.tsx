"use client";

import { LoaderCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { createEventAction, updateEventAction } from "@/app/dashboard/events/actions";
import type { Result } from "@/lib/action";
import type { EventInput } from "@/lib/events";
import { Button } from "./ui/button";
import { Field, FormMessage, Input, Select, Textarea } from "./ui/field";

type Failure = Extract<Result<unknown>, { ok: false }>;

const slugify = (value: string) => value.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);

/** Create or edit an event's details. The address follows the title until the organizer types one of their own. */
export function EventForm({ eventId, initial, slugLocked = false }: { eventId?: string; initial?: EventInput; slugLocked?: boolean }) {
  const router = useRouter();
  const [form, setForm] = useState<EventInput>(initial ?? { title: "", slug: "", location: "", localStart: "", timezone: "Asia/Jakarta", description: "", bannerUrl: "" });
  const [slugTouched, setSlugTouched] = useState(Boolean(initial));
  const [failure, setFailure] = useState<Failure | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();
  const set = <K extends keyof EventInput>(key: K, value: EventInput[K]) => { setSaved(false); setForm((f) => ({ ...f, [key]: value })); };
  const error = (key: string) => failure?.fields?.[key];

  const submit = () => start(async () => {
    const result = eventId ? await updateEventAction(eventId, form) : await createEventAction(form);
    if (!result.ok) return setFailure(result);
    setFailure(null);
    if (eventId) { setSaved(true); router.refresh(); } else router.push(`/dashboard/events/${(result.data as { id: string }).id}`);
  });

  return (
    <form className="space-y-4" noValidate onSubmit={(e) => { e.preventDefault(); if (!pending) submit(); }}>
      <Field id="title" label="Nama event" error={error("title")}>{(p) => <Input value={form.title} onChange={(e) => { set("title", e.target.value); if (!slugTouched) set("slug", slugify(e.target.value)); }} {...p} />}</Field>
      <Field id="slug" label="Alamat halaman publik" hint={slugLocked ? "Alamat event demo tetap, karena dipakai di README." : `/events/${form.slug || "nama-event"}`} error={error("slug")}>
        {(p) => <Input value={form.slug} disabled={slugLocked} onChange={(e) => { setSlugTouched(true); set("slug", e.target.value); }} {...p} />}
      </Field>
      <Field id="location" label="Lokasi" error={error("location")}>{(p) => <Input value={form.location} onChange={(e) => set("location", e.target.value)} {...p} />}</Field>
      <div className="grid gap-4 sm:grid-cols-[1fr_10rem]">
        <Field id="localStart" label="Tanggal dan jam start" error={error("localStart")}>{(p) => <Input type="datetime-local" value={form.localStart} onChange={(e) => set("localStart", e.target.value)} {...p} />}</Field>
        <Field id="timezone" label="Zona waktu" error={error("timezone")}>
          {(p) => <Select value={form.timezone} onChange={(e) => set("timezone", e.target.value as EventInput["timezone"])} {...p}><option value="Asia/Jakarta">WIB</option><option value="Asia/Makassar">WITA</option><option value="Asia/Jayapura">WIT</option></Select>}
        </Field>
      </div>
      <Field id="description" label="Deskripsi" hint="Tampil di halaman publik. Jelaskan rute, syarat, dan isi race pack." error={error("description")}>{(p) => <Textarea value={form.description} onChange={(e) => set("description", e.target.value)} {...p} />}</Field>
      <Field id="bannerUrl" label="Tautan gambar banner (opsional)" error={error("bannerUrl")}>{(p) => <Input type="url" placeholder="https://" value={form.bannerUrl ?? ""} onChange={(e) => set("bannerUrl", e.target.value)} {...p} />}</Field>
      {failure && (!failure.fields || failure.code !== "INVALID_INPUT") && <FormMessage>{failure.message}</FormMessage>}
      {saved && <FormMessage tone="success">Detail event tersimpan.</FormMessage>}
      <Button type="submit" disabled={pending}>{pending && <LoaderCircle className="animate-spin" aria-hidden />}{eventId ? "Simpan detail" : "Buat event"}</Button>
    </form>
  );
}
