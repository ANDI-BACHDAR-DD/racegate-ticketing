import { z } from "zod";
import { requireUserId } from "@/lib/auth";
import { getManifest } from "@/lib/checkin";
import { notFound } from "@/lib/errors";
import { route } from "@/lib/http";

export const dynamic = "force-dynamic";

/** F-11: the offline manifest for the scanner. Only the event's organizer gets it. */
export const GET = route("scanner.manifest", async (_request, { params }: RouteContext<"/api/scanner/[eventId]/manifest">) => {
  const { eventId } = await params;
  if (!z.uuid().safeParse(eventId).success) throw notFound("Event");
  return getManifest(await requireUserId(), eventId);
});
