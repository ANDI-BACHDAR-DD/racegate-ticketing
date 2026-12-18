"use client";

import { QRCodeSVG } from "qrcode.react";

/** The signed pass as a QR code. Level M survives a cracked screen or a smudged print without growing too dense. */
export function RacePassQr({ token, label }: { token: string; label: string }) {
  return <QRCodeSVG value={token} level="M" marginSize={2} size={256} className="h-auto w-full" role="img" aria-label={label} />;
}
