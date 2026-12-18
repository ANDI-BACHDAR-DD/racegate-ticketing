"use server";

import { revalidatePath } from "next/cache";
import { requireOrganizer } from "@/lib/auth";
import { resetDemo } from "@/lib/demo/reset";
import { log } from "@/lib/log";

/** Only the shared demo account can rebuild the demo. Anyone else gets nothing. */
export async function resetDemoEvents(): Promise<{ error?: string }> {
  const { user } = await requireOrganizer();
  if (!user.isDemo) return { error: "Hanya akun demo yang bisa mengembalikan data demo." };
  try {
    await resetDemo({ organizerId: user.id });
  } catch (error) {
    log("error", "demo.reset_failed", { error });
    return { error: "Data demo gagal dikembalikan. Coba lagi sebentar lagi." };
  }
  revalidatePath("/dashboard", "layout");
  return {};
}
