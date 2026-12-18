import { z } from "zod";
import { notFound } from "@/lib/errors";
import { route } from "@/lib/http";
import { releaseHold } from "@/lib/registration";

export const dynamic = "force-dynamic";

/** The runner gives up the place before the 10 minutes are over, so someone else can take it now. */
export const POST = route("registrations.cancel", async (_request, { params }: RouteContext<"/api/registrations/[registrationId]/cancel">) => {
  const { registrationId } = await params;
  if (!z.uuid().safeParse(registrationId).success) throw notFound("Pendaftaran");
  const result = await releaseHold(registrationId, "CANCELLED");
  if (result.reason === "NOT_FOUND") throw notFound("Pendaftaran");
  return { cancelled: result.released };
});
