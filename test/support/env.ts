import { generateKeyPairSync } from "node:crypto";

process.env.DATABASE_URL = (process.env.TEST_DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/racegate_test").replace(/\/\/[^@]*@/, "//racegate_app:test@");
process.env.NEXT_PUBLIC_SUPABASE_URL = "http://localhost:54321";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "test";
process.env.APP_URL = "https://racegate.test";
// The Upstash-compatible endpoint started by global-setup.ts.
process.env.UPSTASH_REDIS_REST_URL = "http://127.0.0.1:8379";
process.env.UPSTASH_REDIS_REST_TOKEN = "test";
// A fresh signing key per run: nothing may depend on a particular key.
process.env.QR_PRIVATE_KEY = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ format: "der", type: "pkcs8" }).toString("base64url");
delete process.env.VERCEL;
// Fake sandbox keys. Tests never call Midtrans; they sign notifications with the same key the handler checks.
process.env.MIDTRANS_SERVER_KEY = "SB-Mid-server-test-key";
process.env.MIDTRANS_SIGNATURE_KEY = "test-signature-secret";
process.env.NEXT_PUBLIC_MIDTRANS_CLIENT_KEY = "SB-Mid-client-test-key";
process.env.MIDTRANS_IS_PRODUCTION = "false";
