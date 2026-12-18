import "server-only";
import type { Redis } from "@upstash/redis";

/*
 * Every change to a slot counter happens inside one of these Lua scripts. Redis runs a script from start to end
 * before it looks at the next command, so "check, then decrement" cannot be interleaved by another request: with
 * 3 places left and 50 requests arriving together, exactly 3 see a counter of at least 1.
 *
 * Keys:
 *   category:{id}:available   places that can still be locked (exists only while the event is published)
 *   category:{id}:holds       sorted set of unpaid holds, scored by expiry time in ms; member "{registrationId}|{promoKey}"
 *   hold:{registrationId}     the hold itself, expiring after 10 minutes
 *   promo:{eventId}:{CODE}:remaining   uses left of a promo code (exists only while the code is active)
 */

// Gives back the places of holds whose time ran out, then locks one place (and one promo use, if any).
// Returns {places left after the lock, holds reclaimed}, or a negative code: -1 sold out, -2 not open,
// -3 unknown or inactive promo, -4 promo used up.
const LOCK = `
local now = tonumber(ARGV[1])
local reclaimed = 0
for _, member in ipairs(redis.call('ZRANGEBYSCORE', KEYS[2], '-inf', now, 'LIMIT', 0, 100)) do
  if redis.call('ZREM', KEYS[2], member) == 1 then
    if redis.call('EXISTS', KEYS[1]) == 1 then redis.call('INCR', KEYS[1]) end
    local promo = string.sub(member, string.find(member, '|', 1, true) + 1)
    if promo ~= '' and redis.call('EXISTS', promo) == 1 then redis.call('INCR', promo) end
    reclaimed = reclaimed + 1
  end
end
local available = redis.call('GET', KEYS[1])
if not available then return {-2, reclaimed} end
if tonumber(available) < 1 then return {-1, reclaimed} end
if ARGV[4] ~= '' then
  local remaining = redis.call('GET', ARGV[4])
  if not remaining then return {-3, reclaimed} end
  if tonumber(remaining) < 1 then return {-4, reclaimed} end
  redis.call('DECR', ARGV[4])
end
local left = redis.call('DECR', KEYS[1])
redis.call('ZADD', KEYS[2], now + tonumber(ARGV[2]), ARGV[3])
redis.call('SET', KEYS[3], ARGV[3], 'PX', ARGV[2])
return {left, reclaimed}
`;

// Ends a hold. "release" gives its place (and promo use) back; "consume" keeps it, for a paid registration.
// Only the call that actually removes the member from the set changes a counter, so releasing twice (QStash retry,
// sweep and cancel racing each other, or a hold already reclaimed by the lock script) gives the place back once.
const RELEASE = `
local removed = redis.call('ZREM', KEYS[2], ARGV[1])
redis.call('DEL', KEYS[3])
if removed == 1 and ARGV[2] == 'release' then
  if redis.call('EXISTS', KEYS[1]) == 1 then redis.call('INCR', KEYS[1]) end
  local promo = string.sub(ARGV[1], string.find(ARGV[1], '|', 1, true) + 1)
  if promo ~= '' and redis.call('EXISTS', promo) == 1 then redis.call('INCR', promo) end
end
return removed
`;

// Moves a live counter by a delta when the organizer changes a quota during a sale. Refuses to go below zero, which
// would mean more places are already locked than the new quota allows. Returns {1, new value}, {0, -1} when there is
// no counter (nothing on sale), or {-1, current value}.
const ADJUST = `
local current = redis.call('GET', KEYS[1])
if not current then return {0, -1} end
local nextValue = tonumber(current) + tonumber(ARGV[1])
if nextValue < 0 then return {-1, tonumber(current)} end
redis.call('SET', KEYS[1], nextValue)
return {1, nextValue}
`;

// Takes one place for a payment whose hold was already given back (it expired, then the money arrived anyway).
// Returns 1 when a place was free, 0 when the category is full or no longer on sale.
const TAKE = `
local available = redis.call('GET', KEYS[1])
if not available or tonumber(available) < 1 then return 0 end
redis.call('DECR', KEYS[1])
return 1
`;

export const keys = {
  available: (categoryId: string) => `category:${categoryId}:available`,
  holds: (categoryId: string) => `category:${categoryId}:holds`,
  hold: (registrationId: string) => `hold:${registrationId}`,
  promo: (eventId: string, code: string) => `promo:${eventId}:${code}:remaining`,
  member: (registrationId: string, promoKey = "") => `${registrationId}|${promoKey}`,
};

export const LOCK_RESULT = { SOLD_OUT: -1, NOT_OPEN: -2, PROMO_INVALID: -3, PROMO_USED_UP: -4 } as const;

/** Loaded once per client and run with EVALSHA, falling back to EVAL when Redis has not seen the script yet. */
export function slotScripts(client: Redis) {
  const lock = client.createScript<[number, number]>(LOCK);
  const release = client.createScript<number>(RELEASE);
  const adjust = client.createScript<[number, number]>(ADJUST);
  const take = client.createScript<number>(TAKE);
  return {
    lock: (a: { categoryId: string; registrationId: string; promoKey: string; now: number; holdMs: number }) =>
      lock.exec([keys.available(a.categoryId), keys.holds(a.categoryId), keys.hold(a.registrationId)],
        [String(a.now), String(a.holdMs), keys.member(a.registrationId, a.promoKey), a.promoKey]),
    release: (a: { categoryId: string; registrationId: string; promoKey: string; mode: "release" | "consume" }) =>
      release.exec([keys.available(a.categoryId), keys.holds(a.categoryId), keys.hold(a.registrationId)], [keys.member(a.registrationId, a.promoKey), a.mode]),
    adjust: (key: string, delta: number) => adjust.exec([key], [String(delta)]),
    take: (categoryId: string) => take.exec([keys.available(categoryId)], []),
  };
}
