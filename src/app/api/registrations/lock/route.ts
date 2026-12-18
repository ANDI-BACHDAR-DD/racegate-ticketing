import { headers } from "next/headers";
import { readJson, route } from "@/lib/http";
import { clientIp } from "@/lib/rate-limit";
import { lockInput, lockSlot } from "@/lib/registration";

export const dynamic = "force-dynamic";

/** F-05. 200 with the hold when a place was locked, 409 SOLD_OUT the moment the Redis counter is at zero. */
export const POST = route("registrations.lock", async (request) => lockSlot(await readJson(request, lockInput), clientIp(await headers())));
