import { importJWK, jwtVerify, type JWK } from "jose";
import { z } from "zod";

/**
 * Runs in the browser and on the server. The scanner checks a race pass with the public key alone, so it works at a
 * basecamp with no signal: a valid signature proves the server issued this pass and nobody changed the BIB or name.
 */
export const passClaims = z.object({
  regId: z.uuid(),
  eventId: z.uuid(),
  bib: z.string().min(1).max(20),
  name: z.string().min(1).max(80),
  cat: z.string().min(1).max(80),
});
/** What a race pass QR code carries. Short claim names keep the code small enough to scan in poor light. */
export type PassClaims = z.infer<typeof passClaims>;

export type PassCheck =
  | { ok: true; claims: PassClaims; issuedAt: number }
  | { ok: false; reason: "NOT_A_PASS" | "BAD_SIGNATURE" | "WRONG_EVENT" };

const imported = new Map<string, CryptoKey | Uint8Array>();

async function keyFor(jwk: JWK) {
  const id = jwk.kid ?? JSON.stringify(jwk);
  let key = imported.get(id);
  if (!key) imported.set(id, (key = await importJWK(jwk, "ES256")));
  return key;
}

export async function verifyPass(token: string, publicKey: JWK, eventId: string): Promise<PassCheck> {
  // A JWT has three base64url parts. Anything else (a URL, a product barcode) is not a pass at all.
  if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token.trim())) return { ok: false, reason: "NOT_A_PASS" };
  let payload: unknown;
  try {
    ({ payload } = await jwtVerify(token.trim(), await keyFor(publicKey), { algorithms: ["ES256"], issuer: "racegate" }));
  } catch {
    return { ok: false, reason: "BAD_SIGNATURE" };
  }
  const claims = passClaims.safeParse(payload);
  if (!claims.success) return { ok: false, reason: "NOT_A_PASS" };
  // Signed by us, but for another race: a runner of last year's event cannot collect this year's race pack.
  if (claims.data.eventId !== eventId) return { ok: false, reason: "WRONG_EVENT" };
  return { ok: true, claims: claims.data, issuedAt: Number((payload as { iat?: number }).iat ?? 0) };
}
