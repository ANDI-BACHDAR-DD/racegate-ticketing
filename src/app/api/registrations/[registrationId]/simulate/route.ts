import { z } from "zod";
import { notFound } from "@/lib/errors";
import { route } from "@/lib/http";
import { simulateSettlement } from "@/lib/payments";

export const dynamic = "force-dynamic";

/** The demo's one-click payment. Sandbox and demo events only. */
export const POST = route("registrations.simulate", async (_request, { params }: RouteContext<"/api/registrations/[registrationId]/simulate">) => {
  const { registrationId } = await params;
  if (!z.uuid().safeParse(registrationId).success) throw notFound("Pendaftaran");
  const result = await simulateSettlement(registrationId);
  return { confirmed: result.confirmation?.confirmed ?? false, bibNumber: result.confirmation?.bibNumber ?? null };
});
