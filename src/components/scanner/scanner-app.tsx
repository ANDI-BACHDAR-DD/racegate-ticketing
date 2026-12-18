"use client";

import { Camera as CameraIcon, CameraOff, CircleAlert, CircleCheck, CloudOff, Download, LoaderCircle, RefreshCw, Search, TriangleAlert } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { api, ApiError } from "@/lib/api-client";
import type { Manifest, Participant, SyncResult } from "@/lib/checkin";
import { verifyPass } from "@/lib/scanner/pass";
import { listCheckins, loadManifest, putCheckins, saveManifest, type LocalCheckin, type StoredManifest } from "@/lib/scanner/store";
import { cn } from "@/lib/utils";
import { Button } from "../ui/button";
import { Input } from "../ui/field";
import { Camera } from "./camera";

type Person = { regId: string; bib: string; name: string; category: string; jerseySize: string | null };
type Result =
  | { tone: "pass"; person: Person; note?: string }
  | { tone: "wait"; person: Person; at: string }
  | { tone: "fail"; title: string; detail: string };

const FAILURES = {
  NOT_A_PASS: { title: "Bukan race pass", detail: "Kode QR ini bukan race pass RaceGate." },
  BAD_SIGNATURE: { title: "Tanda tangan tidak sah", detail: "Race pass ini diubah atau bukan buatan RaceGate. Jangan serahkan race pack; minta pelari menunjukkan email konfirmasi." },
  WRONG_EVENT: { title: "Event lain", detail: "Race pass ini sah, tetapi untuk event yang berbeda." },
} as const;

const online = {
  subscribe: (notify: () => void) => {
    window.addEventListener("online", notify);
    window.addEventListener("offline", notify);
    return () => { window.removeEventListener("online", notify); window.removeEventListener("offline", notify); };
  },
  now: () => navigator.onLine,
  server: () => true,
};

const clock = (iso: string, timezone: string) => new Intl.DateTimeFormat("id-ID", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: timezone }).format(new Date(iso)).replace(":", ".");
const stamp = (iso: string, timezone: string) => new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: timezone }).format(new Date(iso)).replace(":", ".");
const normalizeBib = (text: string) => text.toUpperCase().replace(/\s+/g, "");
const buzz = (pattern: number[]) => { try { navigator.vibrate?.(pattern); } catch { /* not every browser lets a page vibrate */ } };

/**
 * F-11, the basecamp scanner. Everything a check-in needs is on the device: the manifest and the public key live in
 * IndexedDB, the pass signature is checked in the browser, and each check-in is written to IndexedDB first. The
 * server only hears about check-ins when there is signal, and nothing is lost if the tab is closed before that.
 */
export function ScannerApp({ eventId, title }: { eventId: string; title: string }) {
  const isOnline = useSyncExternalStore(online.subscribe, online.now, online.server);
  const [manifest, setManifest] = useState<StoredManifest | null>();
  const [checkins, setCheckins] = useState<Map<string, LocalCheckin>>(new Map());
  const [result, setResult] = useState<Result>();
  const [camera, setCamera] = useState(false);
  const [query, setQuery] = useState("");
  const [downloading, setDownloading] = useState(false);
  const [notice, setNotice] = useState<{ tone: "error" | "info"; text: string }>();
  const [syncing, setSyncing] = useState(false);
  const [lastSync, setLastSync] = useState<string>();
  const checkinsRef = useRef(checkins);
  const busy = useRef(false);
  const lastScan = useRef({ text: "", at: 0 });
  const timezone = manifest?.event.timezone ?? "Asia/Jakarta";

  const remember = useCallback((records: LocalCheckin[]) => {
    const next = new Map(checkinsRef.current);
    for (const r of records) next.set(r.regId, r);
    checkinsRef.current = next;
    setCheckins(next);
  }, []);

  // What this device already has, from the last visit.
  useEffect(() => {
    (async () => {
      const [stored, local] = await Promise.all([loadManifest(eventId), listCheckins(eventId)]);
      setManifest(stored ?? null);
      remember(local);
    })().catch(() => {
      setManifest(null);
      setNotice({ tone: "error", text: "Penyimpanan offline tidak tersedia di browser ini (mode penyamaran?). Scanner tetap jalan, tetapi data hilang saat tab ditutup." });
    });
  }, [eventId, remember]);

  // The page itself must open again without signal, so a service worker keeps a copy of it and its scripts.
  // The QR reader is loaded now, while there is signal: loading it only when the camera is turned on fails offline.
  useEffect(() => {
    if (process.env.NODE_ENV === "production" && "serviceWorker" in navigator) navigator.serviceWorker.register("/scanner-sw.js", { scope: "/scanner/" }).catch(() => {});
    import("html5-qrcode").catch(() => {});
  }, []);

  const sync = useCallback(async () => {
    const pending = [...checkinsRef.current.values()].filter((c) => !c.synced);
    if (busy.current || pending.length === 0 || !navigator.onLine) return;
    busy.current = true;
    setSyncing(true);
    try {
      for (let i = 0; i < pending.length; i += 200) {
        const batch = pending.slice(i, i + 200);
        const { results } = await api<{ results: SyncResult[] }>("/api/scanner/sync", { method: "POST", body: { eventId, checkins: batch.map((c) => ({ regId: c.regId, checkedInAt: c.checkedInAt })) } });
        const byId = new Map(results.map((r) => [r.regId, r]));
        const updated = batch.map((c) => {
          const r = byId.get(c.regId);
          return r ? { ...c, synced: true, earlierAt: r.result === "ALREADY_CHECKED_IN" ? r.checkedInAt : null, rejected: r.result === "NOT_FOUND" } : c;
        });
        await putCheckins(updated);
        remember(updated);
      }
      setLastSync(new Date().toISOString());
      setNotice(undefined);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) setNotice({ tone: "error", text: "Sesi login habis. Check-in tetap tersimpan di perangkat ini; masuk lagi agar bisa terkirim." });
      else if (!(error instanceof ApiError && error.code === "OFFLINE")) setNotice({ tone: "error", text: error instanceof ApiError ? error.message : "Sinkronisasi gagal. Dicoba lagi otomatis." });
    } finally {
      busy.current = false;
      setSyncing(false);
    }
  }, [eventId, remember]);

  // Send waiting check-ins as soon as signal comes back, and every 15 seconds while there is signal.
  useEffect(() => {
    if (!isOnline) return;
    const soon = setTimeout(() => void sync(), 0);
    const timer = setInterval(() => void sync(), 15_000);
    return () => { clearTimeout(soon); clearInterval(timer); };
  }, [isOnline, sync]);

  const download = async () => {
    setDownloading(true);
    try {
      const stored = await saveManifest(await api<Manifest>(`/api/scanner/${eventId}/manifest`));
      setManifest(stored);
      setNotice({ tone: "info", text: `Manifest tersimpan: ${stored.participants.length} pelari. Scanner sekarang bisa dipakai tanpa internet.` });
    } catch (error) {
      setNotice({ tone: "error", text: error instanceof ApiError ? error.message : "Manifest tidak bisa disimpan di perangkat ini." });
    } finally {
      setDownloading(false);
    }
  };

  const participants = useMemo(() => new Map((manifest?.participants ?? []).map((p) => [p.regId, p])), [manifest]);

  /** The duplicate check runs on the device: this desk's own check-ins, then what the server knew at download. */
  const checkIn = useCallback(async (person: Person, method: LocalCheckin["method"], note?: string) => {
    const mine = checkinsRef.current.get(person.regId);
    const known = participants.get(person.regId)?.checkedInAt;
    if (mine || known) {
      buzz([60, 60, 60]);
      return setResult({ tone: "wait", person, at: mine?.earlierAt ?? mine?.checkedInAt ?? known! });
    }
    const record: LocalCheckin = { ...person, eventId, checkedInAt: new Date().toISOString(), method, synced: false, earlierAt: null, rejected: false };
    await putCheckins([record]);
    remember([record]);
    buzz([80]);
    setResult({ tone: "pass", person, note });
    void sync();
  }, [eventId, participants, remember, sync]);

  const onScan = useCallback(async (text: string) => {
    // The camera reads the same code many times a second: one result per code every few seconds is enough.
    const now = Date.now();
    if (text === lastScan.current.text && now - lastScan.current.at < 3000) return;
    lastScan.current = { text, at: now };
    if (!manifest) return setResult({ tone: "fail", title: "Manifest belum diunduh", detail: "Unduh manifest dulu selagi masih ada internet." });
    const check = await verifyPass(text, manifest.publicKey, eventId);
    if (!check.ok) {
      buzz([200, 80, 200]);
      return setResult({ tone: "fail", ...FAILURES[check.reason] });
    }
    const { claims } = check;
    const listed = participants.get(claims.regId);
    await checkIn(
      { regId: claims.regId, bib: claims.bib, name: claims.name, category: claims.cat, jerseySize: listed?.jerseySize ?? null },
      "QR",
      listed ? undefined : "Pelari ini mendaftar setelah manifest diunduh. Tanda tangannya sah, jadi tetap diterima.",
    );
  }, [manifest, eventId, participants, checkIn]);

  const matches = useMemo(() => {
    const q = query.trim();
    if (q.length < 2 || !manifest) return [];
    const bib = normalizeBib(q);
    const name = q.toLowerCase();
    return manifest.participants.filter((p) => normalizeBib(p.bib).includes(bib) || p.name.toLowerCase().includes(name)).slice(0, 6);
  }, [query, manifest]);

  const all = [...checkins.values()];
  const pending = all.filter((c) => !c.synced).length;
  const checkedIn = new Set([...(manifest?.participants ?? []).filter((p) => p.checkedInAt).map((p) => p.regId), ...all.filter((c) => !c.rejected).map((c) => c.regId)]).size;
  const recent = all.toSorted((a, b) => b.checkedInAt.localeCompare(a.checkedInAt)).slice(0, 12);
  const statusOf = (p: Participant) => checkins.get(p.regId)?.checkedInAt ?? p.checkedInAt;

  if (manifest === undefined) return <p className="flex items-center gap-2 text-muted"><LoaderCircle className="size-4 animate-spin" aria-hidden />Membuka data di perangkat ini</p>;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="text-muted">Scanner race pack</p>
          <h1 className="font-bib text-4xl font-bold sm:text-5xl">{title}</h1>
        </div>
        <p className={cn("inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-semibold", isOnline ? "bg-pass-soft text-pass" : "bg-wait-soft text-wait")} role="status">
          {isOnline ? <CircleCheck className="size-4" aria-hidden /> : <CloudOff className="size-4" aria-hidden />}{isOnline ? "Online" : "Offline"}
        </p>
      </div>

      <section className="grid gap-x-6 gap-y-3 rounded-lg border bg-paper p-5 sm:grid-cols-[1fr_auto] sm:items-center" aria-label="Manifest offline">
        {manifest ? (
          <dl className="grid grid-cols-3 gap-4">
            <div><dt className="text-sm text-muted">Sudah check-in</dt><dd className="font-bib text-4xl font-bold num">{checkedIn}<span className="text-xl text-muted">/{manifest.participants.length}</span></dd></div>
            <div><dt className="text-sm text-muted">Menunggu dikirim</dt><dd className={cn("font-bib text-4xl font-bold num", pending > 0 && "text-wait")}>{pending}</dd></div>
            <div><dt className="text-sm text-muted">Manifest</dt><dd className="pt-1.5 font-semibold num">{stamp(manifest.downloadedAt, timezone)}</dd></div>
          </dl>
        ) : (
          <p className="text-muted">Belum ada manifest di perangkat ini. Unduh selagi masih ada internet: isinya daftar pelari terkonfirmasi dan kunci publik untuk memeriksa race pass tanpa sinyal.</p>
        )}
        <div className="flex flex-wrap gap-2 sm:justify-end">
          <Button variant={manifest ? "outline" : "default"} disabled={downloading || !isOnline} onClick={download}>
            {downloading ? <LoaderCircle className="animate-spin" aria-hidden /> : <Download aria-hidden />}{manifest ? "Perbarui manifest" : "Unduh manifest offline"}
          </Button>
          {pending > 0 && <Button variant="ghost" disabled={syncing || !isOnline} onClick={() => void sync()}><RefreshCw className={cn(syncing && "animate-spin")} aria-hidden />Kirim sekarang</Button>}
        </div>
        {(notice || lastSync) && <p role={notice?.tone === "error" ? "alert" : "status"} className={cn("text-sm sm:col-span-2", notice?.tone === "error" ? "font-medium text-fail" : "text-muted")}>{notice?.text ?? `Terakhir dikirim ke server pukul ${clock(lastSync!, timezone)}.`}</p>}
      </section>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:items-start">
        <div className="space-y-4">
          <ResultPanel result={result} timezone={timezone} />
          <section className="space-y-3 rounded-lg border bg-paper p-5" aria-label="Kamera">
            {camera && <Camera onScan={(text) => void onScan(text)} />}
            <Button className="w-full" size="lg" variant={camera ? "outline" : "default"} disabled={!manifest} onClick={() => setCamera((on) => !on)}>
              {camera ? <CameraOff aria-hidden /> : <CameraIcon aria-hidden />}{camera ? "Matikan kamera" : "Pindai race pass"}
            </Button>
          </section>
        </div>

        <div className="space-y-4">
          <section className="space-y-3 rounded-lg border bg-paper p-5" aria-labelledby="lookup-title">
            <h2 id="lookup-title" className="font-semibold">Cari lewat BIB atau nama</h2>
            <p className="text-sm text-muted">Untuk pelari yang ponselnya mati. Cocokkan dengan kartu identitas sebelum check-in.</p>
            <div className="relative">
              <Search className="pointer-events-none absolute top-3.5 left-3 size-4 text-muted" aria-hidden />
              <Input className="pl-9" placeholder="100K-0012 atau Sari" value={query} onChange={(e) => setQuery(e.target.value)} disabled={!manifest} aria-label="BIB atau nama pelari" />
            </div>
            {query.trim().length >= 2 && (
              matches.length === 0 ? <p className="text-sm text-muted">Tidak ada pelari dengan BIB atau nama itu di manifest.</p> : (
                <ul className="divide-y rounded-md border">
                  {matches.map((p) => {
                    const at = statusOf(p);
                    return (
                      <li key={p.regId} className="flex items-center justify-between gap-3 px-3 py-2.5">
                        <div className="min-w-0">
                          <p className="font-bib text-xl font-bold">{p.bib}</p>
                          <p className="truncate text-sm">{p.name} · {p.category}</p>
                        </div>
                        {at ? <span className="shrink-0 text-sm text-wait">Check-in {clock(at, timezone)}</span> : (
                          <Button size="sm" onClick={() => { void checkIn(p, "MANUAL"); setQuery(""); }}>Check-in</Button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )
            )}
          </section>

          <section className="rounded-lg border bg-paper" aria-labelledby="log-title">
            <h2 id="log-title" className="border-b px-5 py-3 font-semibold">Check-in di perangkat ini</h2>
            {recent.length === 0 ? <p className="px-5 py-4 text-sm text-muted">Belum ada.</p> : (
              <ul className="divide-y">
                {recent.map((c) => (
                  <li key={c.regId} className="flex items-center justify-between gap-3 px-5 py-2.5 text-sm">
                    <span className="min-w-0 truncate"><span className="font-bib text-lg font-bold">{c.bib}</span> {c.name}</span>
                    <span className={cn("shrink-0 text-right", c.rejected ? "text-fail" : c.earlierAt ? "text-wait" : c.synced ? "text-pass" : "text-muted")}>
                      {clock(c.checkedInAt, timezone)}{c.method === "MANUAL" && " · manual"} · {c.rejected ? "ditolak server" : c.earlierAt ? `meja lain ${clock(c.earlierAt, timezone)}` : c.synced ? "terkirim" : "menunggu sinyal"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

function ResultPanel({ result, timezone }: { result: Result | undefined; timezone: string }) {
  if (!result) return <div className="rounded-lg border-2 border-dashed bg-paper p-5 text-center text-muted">Hasil pindaian muncul di sini.</div>;
  if (result.tone === "fail") {
    return (
      <div role="alert" className="rounded-lg border-2 border-fail bg-fail-soft p-5 text-fail">
        <p className="flex items-center gap-2 font-bib text-3xl font-bold"><CircleAlert className="size-7" aria-hidden />{result.title}</p>
        <p className="mt-1 text-ink">{result.detail}</p>
      </div>
    );
  }
  const { person } = result;
  const pass = result.tone === "pass";
  return (
    <div role="status" className={cn("rounded-lg border-2 p-5", pass ? "border-pass bg-pass-soft" : "border-wait bg-wait-soft")}>
      <p className={cn("flex items-center gap-2 font-semibold", pass ? "text-pass" : "text-wait")}>
        {pass ? <CircleCheck className="size-5" aria-hidden /> : <TriangleAlert className="size-5" aria-hidden />}
        {pass ? "Sah. Serahkan race pack." : `Sudah check-in pukul ${clock(result.at, timezone)}`}
      </p>
      <p className="mt-1 font-bib text-6xl leading-none font-bold num">{person.bib}</p>
      <p className="mt-1 text-lg font-semibold">{person.name}</p>
      <p className="text-ink">{person.category}{person.jerseySize && <> · jersey <span className="font-bold">{person.jerseySize}</span></>}</p>
      {pass && result.note && <p className="mt-2 text-sm text-ink">{result.note}</p>}
      {!pass && <p className="mt-2 text-sm text-ink">Race pack untuk BIB ini sudah diambil. Jangan serahkan lagi tanpa memeriksa ke koordinator.</p>}
    </div>
  );
}
