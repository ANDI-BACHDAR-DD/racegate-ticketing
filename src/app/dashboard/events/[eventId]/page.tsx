import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { CategoriesSection, PromosSection, Section, StatusPanel } from "@/components/event-editor";
import { EventForm } from "@/components/event-form";
import { requireOrganizer } from "@/lib/auth";
import { getEventForEditor, toLocalStart, type EventInput } from "@/lib/events";
import { formatDate } from "@/lib/utils";

export const metadata: Metadata = { title: "Kelola event" };

export default async function EventEditorPage({ params }: PageProps<"/dashboard/events/[eventId]">) {
  const { eventId } = await params;
  const { user } = await requireOrganizer();
  const data = z.uuid().safeParse(eventId).success ? await getEventForEditor(user.id, eventId) : null;
  if (!data) notFound();
  const { event } = data;
  const initial: EventInput = {
    title: event.title, slug: event.slug, location: event.location, localStart: toLocalStart(event.eventDate, event.timezone),
    timezone: event.timezone as EventInput["timezone"], description: event.description, bannerUrl: event.bannerUrl ?? "",
  };
  return (
    <div className="space-y-6">
      <p><Link href="/dashboard" className="text-muted underline-offset-4 hover:underline">Event kamu</Link></p>
      <div>
        <h1 className="font-bib text-5xl font-bold">{event.title}</h1>
        <p className="mt-1 text-lg text-muted">{formatDate(event.eventDate)} · {event.location}</p>
      </div>
      <StatusPanel data={data} />
      <CategoriesSection data={data} />
      <PromosSection data={data} />
      <Section id="details" title="Detail event"><div className="max-w-2xl"><EventForm eventId={event.id} initial={initial} slugLocked={event.isDemo} /></div></Section>
    </div>
  );
}
