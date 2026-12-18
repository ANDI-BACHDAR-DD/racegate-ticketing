import { z } from "zod";
import { notFound } from "@/lib/errors";
import { readJson, route } from "@/lib/http";
import { paymentStatus } from "@/lib/payments";
import { runnerInput, saveRunnerDetails } from "@/lib/registration";

export const dynamic = "force-dynamic";

/** F-06: the runner's details for a running hold. */
export const PATCH = route("registrations.details", async (request, { params }: RouteContext<"/api/registrations/[registrationId]">) => {
  const { registrationId } = await params;
  if (!z.uuid().safeParse(registrationId).success) throw notFound("Pendaftaran");
  return saveRunnerDetails(registrationId, await readJson(request, runnerInput));
});

/** Polled by the checkout while Midtrans confirms the payment. */
export const GET = route("registrations.status", async (_request, { params }: RouteContext<"/api/registrations/[registrationId]">) => {
  const { registrationId } = await params;
  if (!z.uuid().safeParse(registrationId).success) throw notFound("Pendaftaran");
  return paymentStatus(registrationId);
});
