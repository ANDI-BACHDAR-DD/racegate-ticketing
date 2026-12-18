"use client";

import { LoaderCircle, Play } from "lucide-react";
import { useState } from "react";
import { cn, formatNumber } from "@/lib/utils";
import { Button } from "./ui/button";
import { Field, Select } from "./ui/field";

type Category = { id: string; name: string; bibPrefix: string };
type Shot = { bot: number; start: number; end: number; status: number; code: string; registrationId?: string };
type Run = { before: number | null; after: number | null; shots: Shot[]; released: number | null; ms: number };

const BOTS = [20, 50, 100] as const;

/**
 * F-12. Fires every bot's request in the same instant from this browser, against the real lock endpoint: no mock,
 * no special path. The winners' holds are released afterwards, so the next visitor finds the same places free.
 */
export function BattleSimulator({ eventId, categories, initialCategory, initialAvailable }: { eventId: string; categories: Category[]; initialCategory: string; initialAvailable: number | null }) {
  const [categoryId, setCategoryId] = useState(initialCategory);
  const [bots, setBots] = useState<(typeof BOTS)[number]>(50);
  const [available, setAvailable] = useState<number | null>(initialAvailable);
  const [run, setRun] = useState<Run | null>(null);
  const [running, setRunning] = useState(false);

  /** The live Redis counter, read before and after a run and when another category is picked. */
  async function readAvailable(id = categoryId) {
    const response = await fetch(`/api/events/${eventId}/availability`, { cache: "no-store" });
    const body = (await response.json().catch(() => null)) as { ok: boolean; data?: { categories: Record<string, number | null> } } | null;
    const value = body?.data?.categories[id] ?? null;
    setAvailable(value);
    return value;
  }

  async function fire() {
    setRunning(true);
    setRun(null);
    const before = await readAvailable();
    const t0 = performance.now();
    const shots = await Promise.all(Array.from({ length: bots }, async (_, i): Promise<Shot> => {
      const start = performance.now() - t0;
      try {
        const response = await fetch("/api/registrations/lock", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ eventId, categoryId }) });
        const body = (await response.json().catch(() => null)) as { ok: boolean; data?: { registrationId: string }; error?: { code: string } } | null;
        return { bot: i + 1, start, end: performance.now() - t0, status: response.status, code: body?.ok ? "LOCKED" : body?.error?.code ?? "ERROR", ...(body?.data && { registrationId: body.data.registrationId }) };
      } catch {
        return { bot: i + 1, start, end: performance.now() - t0, status: 0, code: "NETWORK" };
      }
    }));
    const ms = performance.now() - t0;
    const after = await readAvailable();
    setRun({ before, after, shots, released: null, ms });
    // Give the places back, through the same release every cancel uses.
    const winners = shots.filter((s) => s.registrationId);
    await Promise.all(winners.map((s) => fetch(`/api/registrations/${s.registrationId}/cancel`, { method: "POST" })));
    setRun({ before, after, shots, released: winners.length, ms });
    await readAvailable();
    setRunning(false);
  }

  const won = run?.shots.filter((s) => s.code === "LOCKED") ?? [];
  const soldOut = run?.shots.filter((s) => s.code === "SOLD_OUT") ?? [];
  const other = run?.shots.filter((s) => s.code !== "LOCKED" && s.code !== "SOLD_OUT") ?? [];
  const longest = Math.max(1, ...(run?.shots.map((s) => s.end) ?? [1]));
  const sorted = [...(run?.shots ?? [])].sort((a, b) => a.end - b.end);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-4 rounded-lg border bg-paper p-5 sm:p-6">
        <div className="w-full max-w-xs">
          <Field id="category" label="Kategori yang diperebutkan">
            {(p) => <Select value={categoryId} disabled={running} onChange={(e) => { setCategoryId(e.target.value); setRun(null); void readAvailable(e.target.value); }} {...p}>{categories.map((c) => <option key={c.id} value={c.id}>{c.bibPrefix} · {c.name}</option>)}</Select>}
          </Field>
        </div>
        <div className="w-40">
          <Field id="bots" label="Jumlah bot">
            {(p) => <Select value={bots} disabled={running} onChange={(e) => setBots(Number(e.target.value) as (typeof BOTS)[number])} {...p}>{BOTS.map((b) => <option key={b} value={b}>{b} bot</option>)}</Select>}
          </Field>
        </div>
        <Button size="lg" disabled={running || available === null || available < 1} onClick={fire}>
          {running ? <><LoaderCircle className="animate-spin" aria-hidden />Menembak</> : <><Play aria-hidden />Jalankan {bots} bot sekaligus</>}
        </Button>
        <p className="w-full text-muted" aria-live="polite">
          Slot tersisa di Redis sekarang: <span className="font-bib text-2xl font-bold text-ink num">{available === null ? "–" : formatNumber(available)}</span>
          {available === 0 && " · kategori ini habis, pilih kategori lain atau kembalikan data demo."}
        </p>
      </div>

      {run && (
        <>
          <section aria-labelledby="summary" className="grid gap-3 sm:grid-cols-4">
            <h2 id="summary" className="sr-only">Hasil</h2>
            {[
              [String(won.length), "200 LOCKED", "text-pass"],
              [String(soldOut.length), "409 SOLD_OUT", "text-muted"],
              [`${run.before ?? "–"} → ${run.after ?? "–"}`, "slot di Redis, sebelum dan sesudah", "text-ink"],
              [String(Math.max(0, won.length - (run.before ?? 0))), "slot terjual melebihi kuota", won.length > (run.before ?? 0) ? "text-fail" : "text-pass"],
            ].map(([value, label, tone]) => (
              <div key={label} className="rounded-lg border bg-paper p-4"><p className={cn("font-bib text-5xl font-bold num", tone)}>{value}</p><p className="text-sm text-muted">{label}</p></div>
            ))}
          </section>
          <p className="text-muted">
            {bots} permintaan selesai dalam {formatNumber(Math.round(run.ms))} ms.{other.length > 0 && ` ${other.length} lainnya gagal karena ${[...new Set(other.map((o) => o.code))].join(", ")}.`}{" "}
            {run.released === null ? "Mengembalikan slot pemenang…" : `${run.released} slot pemenang sudah dikembalikan ke publik, jadi simulasi bisa diulang.`}
          </p>

          <section aria-labelledby="grid-title" className="rounded-lg border bg-paper p-5 sm:p-6">
            <h2 id="grid-title" className="font-bib text-3xl font-bold">Setiap bot</h2>
            <ul className="mt-4 grid grid-cols-5 gap-1.5 sm:grid-cols-10">
              {run.shots.map((s) => (
                <li key={s.bot} className={cn("rounded px-1.5 py-1 text-center text-xs num", s.code === "LOCKED" ? "bg-pass text-white" : s.code === "SOLD_OUT" ? "bg-fog text-muted" : "bg-wait-soft text-wait")} title={`Bot ${s.bot}: ${s.status} ${s.code}, ${Math.round(s.end - s.start)} ms`}>
                  <span className="block font-semibold">#{s.bot}</span>{s.status} · {Math.round(s.end - s.start)}ms
                </li>
              ))}
            </ul>
          </section>

          <section aria-labelledby="waterfall-title" className="rounded-lg border bg-paper p-5 sm:p-6">
            <h2 id="waterfall-title" className="font-bib text-3xl font-bold">Urutan selesai</h2>
            <p className="text-sm text-muted">Setiap baris satu permintaan, diurutkan dari yang paling cepat dijawab. Panjang batang adalah waktu tunggunya.</p>
            <ol className="mt-4 space-y-0.5">
              {sorted.map((s) => (
                <li key={s.bot} className="grid grid-cols-[3.5rem_minmax(0,1fr)_auto] items-center gap-2 text-xs num">
                  <span className="text-muted">bot {s.bot}</span>
                  <span className="relative h-3 rounded bg-fog">
                    <span className={cn("absolute inset-y-0 rounded", s.code === "LOCKED" ? "bg-pass" : s.code === "SOLD_OUT" ? "bg-[#9aa5b4]" : "bg-wait")} style={{ left: `${(s.start / longest) * 100}%`, width: `${Math.max(0.6, ((s.end - s.start) / longest) * 100)}%` }} />
                  </span>
                  <span className={cn("whitespace-nowrap", s.code === "LOCKED" ? "font-semibold text-pass" : "text-muted")}>{s.status} {s.code === "LOCKED" ? "LOCKED" : s.code} · {Math.round(s.end - s.start)}ms</span>
                </li>
              ))}
            </ol>
          </section>
        </>
      )}
    </div>
  );
}
