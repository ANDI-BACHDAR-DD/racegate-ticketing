import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

const site = process.env.APP_URL ?? (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://localhost:3000");
const description = "Pendaftaran lomba lari trail yang tahan war tiket: slot dikunci atomik, ditahan 10 menit selama pembayaran, dan tidak pernah terjual melebihi kuota.";

export const metadata: Metadata = {
  metadataBase: new URL(site),
  title: { default: "RaceGate: pendaftaran lomba trail tanpa overselling", template: "%s | RaceGate" },
  description,
  openGraph: { type: "website", locale: "id_ID", siteName: "RaceGate", description },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="id"><body>{children}</body></html>;
}
