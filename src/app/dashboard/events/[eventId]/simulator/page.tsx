import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { BattleSimulator } from "@/components/battle-simulator";
import { requireOrganizer } from "@/lib/auth";
import { getEventForEditor } from "@/lib/events";
import { readQuotas } from "@/lib/quota";

export const metadata: Metadata = { title: "Simulator war tiket" };

export default async function SimulatorPage({ params }: PageProps<"/dashboard/events/[eventId]/simulator">) {
  const { eventId } = await params;
  const { user } = await requireOrganizer();
  const data = z.uuid().safeParse(eventId).success ? await getEventForEditor(user.id, eventId) : null;
  if (!data) notFound();
  const { event, categories } = data;
  // The scarcest category first: that is the interesting fight.
  const open = [...categories].sort((a, b) => (a.totalQuota - a.confirmedCount - a.holds) - (b.totalQuota - b.confirmedCount - b.holds));
  const first = open[0];
  const live = first ? await readQuotas([first.id]) : new Map<string, number | null>();
  return (
    <div className="space-y-6">
      <p><Link href={`/dashboard/events/${event.id}`} className="text-muted underline-offset-4 hover:underline">{event.title}</Link></p>
      <div className="max-w-3xl">
        <h1 className="font-bib text-5xl font-bold">Simulator war tiket</h1>
        <p className="mt-2 text-lg text-muted">
          Puluhan bot menekan <span className="font-semibold text-ink">Amankan slot</span> di detik yang sama, langsung dari browser ini ke endpoint kunci yang dipakai pelari sungguhan.
          Skrip Lua di Redis melayani mereka satu per satu, jadi jumlah yang menang tidak pernah melebihi sisa slot.
        </p>
      </div>
      {event.status !== "PUBLISHED" || !first ? (
        <p className="rounded-lg border bg-paper p-6 text-lg text-muted">Buka pendaftaran event ini dulu. Counter slot di Redis baru ada setelah event dibuka.</p>
      ) : (
        <BattleSimulator eventId={event.id} categories={open.map((c) => ({ id: c.id, name: c.name, bibPrefix: c.bibPrefix }))} initialCategory={first.id} initialAvailable={live.get(first.id) ?? null} />
      )}
    </div>
  );
}
