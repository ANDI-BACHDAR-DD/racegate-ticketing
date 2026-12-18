import { z } from "zod";
import { notFound } from "@/lib/errors";
import { route } from "@/lib/http";
import { startPayment } from "@/lib/payments";

export const dynamic = "force-dynamic";

/** F-08: a Snap token for the running hold (or, for a fully discounted place, the confirmation itself). */
export const POST = route("registrations.pay", async (_request, { params }: RouteContext<"/api/registrations/[registrationId]/pay">) => {
  const { registrationId } = await params;
  if (!z.uuid().safeParse(registrationId).success) throw notFound("Pendaftaran");
  return startPayment(registrationId);
});
