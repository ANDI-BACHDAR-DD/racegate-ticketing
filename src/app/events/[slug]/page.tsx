import type { Metadata } from "next";
import Image from "next/image";
import { notFound } from "next/navigation";
import { Logo } from "@/components/logo";
import { QueryProvider } from "@/components/query-provider";
import { RaceCategories } from "@/components/race-categories";
import { formatRaceStart, getPublicEvent } from "@/lib/public-event";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: PageProps<"/events/[slug]">): Promise<Metadata> {
  const data = await getPublicEvent((await params).slug);
  return data ? { title: data.event.title, description: data.event.description.slice(0, 160) } : { title: "Event tidak ditemukan" };
}

export default async function PublicEventPage({ params }: PageProps<"/events/[slug]">) {
  const data = await getPublicEvent((await params).slug);
  if (!data) notFound();
  const { event, categories } = data;
  const open = event.status === "PUBLISHED";
  return (
    <>
      <header className="mx-auto max-w-6xl px-4 py-4 sm:px-6"><Logo /></header>
      <main className="mx-auto max-w-6xl space-y-10 px-4 pt-4 pb-20 sm:px-6">
        {/* Organizers paste a link to their own banner, so the image is not run through Next's optimizer. */}
        {event.bannerUrl && <Image src={event.bannerUrl} alt="" width={1200} height={400} unoptimized className="aspect-[3/1] w-full rounded-xl object-cover" />}
        <section className="border-l-4 border-ribbon pl-5">
          <p className="font-semibold text-ribbon-dark">{open ? "Pendaftaran dibuka" : "Pendaftaran ditutup"}</p>
          <h1 className="mt-1 font-bib text-6xl leading-none font-bold sm:text-7xl">{event.title}</h1>
          <p className="mt-3 text-lg"><time dateTime={event.eventDate.toISOString()}>{formatRaceStart(event.eventDate, event.timezone, event.timezoneLabel)}</time></p>
          <p className="text-lg text-muted">{event.location}</p>
          {event.description && <p className="mt-4 max-w-3xl leading-relaxed">{event.description}</p>}
        </section>
        <section aria-labelledby="categories">
          <h2 id="categories" className="mb-5 font-bib text-4xl font-bold">Pilih kategori</h2>
          <QueryProvider><RaceCategories event={event} categories={categories} open={open} /></QueryProvider>
        </section>
      </main>
    </>
  );
}
