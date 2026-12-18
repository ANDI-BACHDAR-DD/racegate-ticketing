import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { env } from "./env";
import { AppError } from "./errors";
import { log } from "./log";

export type MidtransConfig = { serverKey: string; signatureKey: string; clientKey: string; production: boolean };

/** Null when Midtrans is not set up. Online payment is then switched off, and the rest of the app still works. */
export function midtransConfig(): MidtransConfig | null {
  const { MIDTRANS_SERVER_KEY, MIDTRANS_SIGNATURE_KEY, NEXT_PUBLIC_MIDTRANS_CLIENT_KEY, MIDTRANS_IS_PRODUCTION } = env();
  if (!MIDTRANS_SERVER_KEY || !NEXT_PUBLIC_MIDTRANS_CLIENT_KEY) return null;
  return { serverKey: MIDTRANS_SERVER_KEY, signatureKey: MIDTRANS_SIGNATURE_KEY ?? MIDTRANS_SERVER_KEY, clientKey: NEXT_PUBLIC_MIDTRANS_CLIENT_KEY, production: MIDTRANS_IS_PRODUCTION };
}

export const snapScriptUrl = (production: boolean) => (production ? "https://app.midtrans.com/snap/snap.js" : "https://app.sandbox.midtrans.com/snap/snap.js");
const snapApiUrl = (production: boolean) => (production ? "https://app.midtrans.com/snap/v1/transactions" : "https://app.sandbox.midtrans.com/snap/v1/transactions");

/** Midtrans signs a notification with SHA-512 over these four values, as strings exactly as sent, and the Signature Secret Key. */
export function signatureFor(orderId: string, statusCode: string, grossAmount: string, secret: string): string {
  return createHash("sha512").update(orderId + statusCode + grossAmount + secret).digest("hex");
}

/** Compared in constant time, so the response time says nothing about how much of a forged signature was right. */
export function verifySignature(input: { orderId: string; statusCode: string; grossAmount: string; signature: string }, secret: string): boolean {
  const expected = Buffer.from(signatureFor(input.orderId, input.statusCode, input.grossAmount, secret), "utf8");
  const given = Buffer.from(input.signature.toLowerCase(), "utf8");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export type SnapRequest = {
  orderId: string;
  grossAmount: number;
  expiryMinutes: number;
  /** Midtrans refuses a request whose lines do not add up to grossAmount, so these are the receipt lines as stored. */
  items: { id: string; name: string; price: number; quantity: number }[];
  customer: { name: string; phone: string | null; email: string | null };
  finishUrl: string;
  /** Where Midtrans sends this transaction's notifications. The merchant account's default URL may belong to another app. */
  notificationUrl: string;
};

/** Asks Midtrans for a Snap token, which opens the payment popup on the page. */
export async function createSnapToken(config: MidtransConfig, request: SnapRequest): Promise<string> {
  const body = {
    transaction_details: { order_id: request.orderId, gross_amount: request.grossAmount },
    item_details: request.items.map((i) => ({ id: i.id, name: i.name.slice(0, 50), price: i.price, quantity: i.quantity })),
    customer_details: {
      first_name: request.customer.name.slice(0, 50),
      ...(request.customer.phone && { phone: request.customer.phone }),
      ...(request.customer.email && { email: request.customer.email }),
    },
    enabled_payments: ["other_qris", "bca_va", "bni_va", "bri_va", "permata_va", "cimb_va"],
    // Midtrans stops taking the payment before the hold ends, so nobody pays for a place they no longer hold.
    expiry: { unit: "minute", duration: Math.max(1, request.expiryMinutes) },
    callbacks: { finish: request.finishUrl },
  };
  let response: Response;
  try {
    response = await fetch(snapApiUrl(config.production), {
      method: "POST",
      headers: {
        "Content-Type": "application/json", Accept: "application/json", Authorization: `Basic ${Buffer.from(`${config.serverKey}:`).toString("base64")}`,
        "X-Override-Notification": request.notificationUrl,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
  } catch (error) {
    log("error", "midtrans.unreachable", { error });
    throw new AppError(502, "PAYMENT_UNAVAILABLE", "Layanan pembayaran tidak bisa dihubungi. Coba lagi sebentar lagi.");
  }
  const data = (await response.json().catch(() => ({}))) as { token?: string; error_messages?: string[] };
  if (!response.ok || !data.token) {
    log("error", "midtrans.snap_failed", { status: response.status, messages: data.error_messages });
    throw new AppError(502, "PAYMENT_UNAVAILABLE", "Pembayaran belum bisa dibuat. Coba lagi sebentar lagi.");
  }
  return data.token;
}
