"use client";

import { useEffect, useEffectEvent, useId, useState } from "react";

/**
 * The phone camera as a QR reader (html5-qrcode). The library is a separate file that the scanner page fetches in the
 * background while there is signal, so the first page load stays light and the camera still starts offline.
 */
export function Camera({ onScan }: { onScan: (text: string) => void }) {
  const id = `camera-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const [error, setError] = useState<string>();
  const scanned = useEffectEvent((text: string) => onScan(text));

  useEffect(() => {
    let stopped = false;
    let stop: (() => Promise<void>) | undefined;
    (async () => {
      const { Html5Qrcode, Html5QrcodeSupportedFormats } = await import("html5-qrcode");
      if (stopped) return;
      const reader = new Html5Qrcode(id, { formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE], verbose: false });
      const started = reader.start(
        { facingMode: "environment" },
        { fps: 10, qrbox: (width, height) => { const side = Math.floor(Math.min(width, height) * 0.75); return { width: side, height: side }; } },
        (text) => scanned(text),
        () => {},
      );
      // Turning the camera off while it is still starting must wait for the start, or the stream stays open.
      stop = () => started.then(() => reader.stop()).then(() => reader.clear()).catch(() => {});
      await started;
      if (stopped) await stop();
    })().catch((e: unknown) => {
      const name = e instanceof Error ? e.name : String(e);
      setError(/NotAllowed|Permission/i.test(name) ? "Izin kamera ditolak. Izinkan kamera di pengaturan browser, atau cari pelari lewat BIB." : "Kamera tidak bisa dibuka di perangkat ini. Cari pelari lewat BIB.");
    });
    return () => {
      stopped = true;
      void stop?.();
    };
  }, [id]);

  return (
    <div>
      <div id={id} className="min-h-48 w-full overflow-hidden rounded-lg bg-ink [&_video]:w-full" />
      {error && <p role="alert" className="mt-2 text-sm font-medium text-fail">{error}</p>}
    </div>
  );
}
