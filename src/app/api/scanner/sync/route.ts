import { requireUserId } from "@/lib/auth";
import { syncCheckins, syncInput } from "@/lib/checkin";
import { readJson, route } from "@/lib/http";

export const dynamic = "force-dynamic";

/** F-11: check-ins the scanner recorded offline. Safe to send twice; the earliest scan of a runner wins. */
export const POST = route("scanner.sync", async (request) => {
  const userId = await requireUserId();
  const input = await readJson(request, syncInput);
  return { results: await syncCheckins(userId, input), serverTime: new Date().toISOString() };
});
