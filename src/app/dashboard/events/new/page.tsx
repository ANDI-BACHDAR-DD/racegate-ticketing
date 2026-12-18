import type { Metadata } from "next";
import Link from "next/link";
import { EventForm } from "@/components/event-form";

export const metadata: Metadata = { title: "Buat event" };

export default function NewEventPage() {
  return (
    <div className="max-w-2xl space-y-6">
      <p><Link href="/dashboard" className="text-muted underline-offset-4 hover:underline">Event kamu</Link></p>
      <div>
        <h1 className="font-bib text-5xl font-bold">Buat event</h1>
        <p className="mt-1 text-lg text-muted">Event baru dimulai sebagai draf. Tambahkan kategori lomba, lalu buka pendaftarannya.</p>
      </div>
      <div className="rounded-lg border bg-paper p-5 sm:p-6"><EventForm /></div>
    </div>
  );
}
