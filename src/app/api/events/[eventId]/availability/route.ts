import { eq } from "drizzle-orm";
import { z } from "zod";
import { asServer } from "@/lib/db/client";
import { categories } from "@/lib/db/schema";
import { notFound } from "@/lib/errors";
import { route } from "@/lib/http";
import { readQuotas } from "@/lib/quota";

export const dynamic = "force-dynamic";

/** The live counters the public event page polls. Read from Redis, the same numbers the lock script decides on. */
export const GET = route("events.availability", async (_request, { params }: RouteContext<"/api/events/[eventId]/availability">) => {
  const { eventId } = await params;
  if (!z.uuid().safeParse(eventId).success) throw notFound("Event");
  const ids = (await asServer((tx) => tx.select({ id: categories.id }).from(categories).where(eq(categories.eventId, eventId)))).map((c) => c.id);
  const live = await readQuotas(ids);
  return { at: new Date().toISOString(), categories: Object.fromEntries(ids.map((id) => [id, live.get(id) ?? null])) };
});
