import { ApiError } from "./api-client";

export type SnapCallbacks = { onSuccess?: () => void; onPending?: () => void; onError?: () => void; onClose?: () => void };
declare global {
  interface Window { snap?: { pay: (token: string, callbacks: SnapCallbacks) => void } }
}

/** Loads Midtrans' Snap script once, with the public client key it expects on the tag. */
export function loadSnap(scriptUrl: string, clientKey: string): Promise<void> {
  if (window.snap) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = scriptUrl;
    script.dataset.clientKey = clientKey;
    script.onload = () => resolve();
    script.onerror = () => reject(new ApiError(0, "SNAP_LOAD", "Halaman pembayaran Midtrans tidak bisa dimuat. Coba lagi."));
    document.head.append(script);
  });
}
