import "server-only";
import { Client, Receiver } from "@upstash/qstash";
import { appUrl, env } from "./env";
import { log } from "./log";

/**
 * Asks QStash to call the release worker once the hold has run out. A few seconds of slack, so the worker never
 * arrives before the hold has actually expired. Returns false when QStash is not configured or refuses: the hold
 * then still ends, because the lock script reclaims expired holds and the sweep marks them in PostgreSQL.
 */
export async function scheduleRelease(registrationId: string, expiresAt: Date): Promise<boolean> {
  const { QSTASH_TOKEN: token, QSTASH_URL: baseUrl } = env();
  if (!token) return false;
  try {
    const delay = Math.max(1, Math.ceil((expiresAt.getTime() - Date.now()) / 1000) + 5);
    await new Client({ token, ...(baseUrl && { baseUrl }) }).publishJSON({
      url: appUrl("/api/workers/release-hold"),
      body: { registrationId },
      delay,
      retries: 3,
      // A retried lock request never schedules two releases for the same hold.
      deduplicationId: `release-${registrationId}`,
    });
    return true;
  } catch (error) {
    log("error", "qstash.schedule_failed", { registrationId, error });
    return false;
  }
}

/** Only QStash, signing with our keys, may call the worker. */
export async function verifyQStash(signature: string | null, body: string): Promise<boolean> {
  const { QSTASH_CURRENT_SIGNING_KEY: currentSigningKey, QSTASH_NEXT_SIGNING_KEY: nextSigningKey } = env();
  if (!signature || !currentSigningKey || !nextSigningKey) return false;
  try {
    return await new Receiver({ currentSigningKey, nextSigningKey }).verify({ signature, body, url: appUrl("/api/workers/release-hold") });
  } catch {
    return false;
  }
}
