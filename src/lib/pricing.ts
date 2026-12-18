/**
 * Early bird until that many runners are confirmed, then regular. Based on confirmed runners, not on locked slots,
 * so a hold that expires never uses up an early-bird place.
 */
export function currentPrice(c: { confirmedCount: number; earlyBirdQuota: number; earlyBirdPriceIdr: number; regularPriceIdr: number }) {
  const earlyBird = c.confirmedCount < c.earlyBirdQuota;
  return { earlyBird, priceIdr: earlyBird ? c.earlyBirdPriceIdr : c.regularPriceIdr, earlyBirdLeft: Math.max(0, c.earlyBirdQuota - c.confirmedCount) };
}
