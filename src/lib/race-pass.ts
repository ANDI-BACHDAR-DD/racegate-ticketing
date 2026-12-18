import "server-only";
import { createPrivateKey, createPublicKey, type KeyObject } from "node:crypto";
import { calculateJwkThumbprint, exportJWK, SignJWT, type JWK } from "jose";
import { env } from "./env";

/** What a race pass QR code carries. Short claim names keep the code small enough to scan in poor light. */
export type PassClaims = { regId: string; eventId: string; bib: string; name: string; cat: string };

let keys: { privateKey: KeyObject; publicJwk: JWK & { kid: string } } | undefined;

/**
 * Passes are signed with ES256 (ECDSA P-256), not a shared HMAC secret. The scanner at the basecamp only ever holds
 * the public key: a lost or copied staff phone can check passes but cannot make new ones.
 */
async function signingKeys() {
  if (keys) return keys;
  const encoded = env().QR_PRIVATE_KEY;
  if (!encoded) throw new Error("QR_PRIVATE_KEY is not set");
  const privateKey = createPrivateKey({ key: Buffer.from(encoded, "base64url"), format: "der", type: "pkcs8" });
  const jwk = await exportJWK(createPublicKey(privateKey));
  return (keys = { privateKey, publicJwk: { ...jwk, alg: "ES256", use: "sig", kid: await calculateJwkThumbprint(jwk) } });
}

export async function signRacePass(claims: PassClaims, issuedAt = new Date()): Promise<string> {
  const { privateKey, publicJwk } = await signingKeys();
  return new SignJWT(claims)
    .setProtectedHeader({ alg: "ES256", kid: publicJwk.kid })
    .setIssuedAt(Math.floor(issuedAt.getTime() / 1000))
    .setIssuer("racegate")
    .sign(privateKey);
}

/** Safe to publish: it can only verify. */
export async function passPublicKey(): Promise<JWK> {
  return (await signingKeys()).publicJwk;
}
