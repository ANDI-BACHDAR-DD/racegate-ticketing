import type { Metadata } from "next";
import { eq } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { Logo } from "@/components/logo";
import { ScannerApp } from "@/components/scanner/scanner-app";
import { requireOrganizer } from "@/lib/auth";
import { asUser } from "@/lib/db/client";
import { events } from "@/lib/db/schema";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Scanner race pack", robots: { index: false } };

/** F-11. Staff sign in with the organizer account; row-level security hides other organizers' events. */
export default async function ScannerPage({ params }: PageProps<"/scanner/[eventId]">) {
  const { eventId } = await params;
  if (!z.uuid().safeParse(eventId).success) notFound();
  const { user } = await requireOrganizer();
  const [event] = await asUser(user.id, (tx) => tx.select({ id: events.id, title: events.title }).from(events).where(eq(events.id, eventId)));
  if (!event) notFound();
  return (
    <>
      <header className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-4 sm:px-6">
        <Logo href="/dashboard" />
        <Link href={`/dashboard/events/${event.id}`} className="text-sm font-medium underline underline-offset-4">Kembali ke event</Link>
      </header>
      <main className="mx-auto max-w-6xl px-4 pt-2 pb-20 sm:px-6">
        <ScannerApp eventId={event.id} title={event.title} />
      </main>
    </>
  );
}
