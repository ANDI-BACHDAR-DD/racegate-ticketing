import "server-only";
import { Redis } from "@upstash/redis";
import { env } from "./env";

let client: Redis | null | undefined;

/** Null when Upstash is not configured, so pages that only read can still render. */
export function redis(): Redis | null {
  if (client !== undefined) return client;
  const { UPSTASH_REDIS_REST_URL: url, UPSTASH_REDIS_REST_TOKEN: token } = env();
  return (client = url && token ? new Redis({ url, token, automaticDeserialization: false }) : null);
}

/** How many slots of a category can still be locked. The counter the flash-sale lock decrements atomically. */
export const availableKey = (categoryId: string) => `category:${categoryId}:available`;
