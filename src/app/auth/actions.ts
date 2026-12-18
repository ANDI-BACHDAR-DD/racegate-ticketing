"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { currentUser, ensureProfile } from "@/lib/auth";
import { DEMO_EMAIL } from "@/lib/demo/data";
import { resetDemo } from "@/lib/demo/reset";
import { appUrl, env } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { fieldErrors } from "@/lib/http";
import { log } from "@/lib/log";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { APP_HOME, safeNext } from "@/lib/safe-next";
import { supabaseForUser } from "@/lib/supabase/server";

export type FormState = { error?: string; success?: string; fields?: Record<string, string> };

const credentials = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email("Alamat email tidak valid.")),
  password: z.string().min(8, "Kata sandi minimal 8 karakter.").max(72, "Kata sandi terlalu panjang."),
});
const registration = credentials.extend({
  name: z.string().trim().min(2, "Nama minimal 2 huruf.").max(80, "Nama terlalu panjang."),
});

export async function login(_: FormState, form: FormData): Promise<FormState> {
  const parsed = credentials.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fields: fieldErrors(parsed.error) };
  const { error } = await (await supabaseForUser()).auth.signInWithPassword(parsed.data);
  if (error?.code === "email_not_confirmed") return { error: "Emailmu belum dikonfirmasi. Buka tautan di email pendaftaran dulu." };
  if (error) return { error: "Email atau kata sandi salah." };
  redirect(safeNext(form.get("next")));
}

export async function signup(_: FormState, form: FormData): Promise<FormState> {
  const parsed = registration.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fields: fieldErrors(parsed.error) };
  const { email, password, name } = parsed.data;
  const { data, error } = await (await supabaseForUser()).auth.signUp({ email, password, options: { data: { full_name: name }, emailRedirectTo: appUrl("/auth/callback") } });
  if (error) {
    log("warn", "auth.signup_failed", { code: error.code });
    if (error.code === "weak_password") return { fields: { password: "Kata sandi ini terlalu mudah ditebak. Pilih yang lain." } };
    return { error: "Akun belum bisa dibuat. Coba lagi nanti, atau pakai demo untuk melihat aplikasinya." };
  }
  if (data.session) redirect(APP_HOME);
  // The same answer whether or not the address already has an account.
  return { success: "Cek emailmu dan buka tautan konfirmasi untuk menyelesaikan pendaftaran." };
}

export async function loginWithGoogle() {
  const { data, error } = await (await supabaseForUser()).auth.signInWithOAuth({ provider: "google", options: { redirectTo: appUrl("/auth/callback") } });
  redirect(error || !data.url ? "/login?error=google" : data.url);
}

/** One click into the seeded organizer. The password never reaches the browser. */
export async function loginAsDemo(): Promise<void> {
  const problem = await openDemo();
  redirect(problem ? `/login?error=${problem}` : APP_HOME);
}

/** Returns the message to show on the login page, so a server problem never ends in a blank error page. */
async function openDemo(): Promise<"demo" | "busy" | null> {
  try {
    const password = env().DEMO_PASSWORD;
    if (!password) throw new Error("DEMO_PASSWORD is not set");
    await rateLimit("demo-login", clientIp(await headers()), 20, 3600);
    const { error } = await (await supabaseForUser()).auth.signInWithPassword({ email: DEMO_EMAIL, password });
    if (error) throw error;
    const user = await currentUser();
    if (!user?.isDemo) throw new Error("The demo login is not marked as the RaceGate demo");
    await ensureProfile(user);
    // Rebuilt at most every 6 hours, so a visitor's test registrations survive while others look around.
    await resetDemo({ organizerId: user.id, olderThanHours: 6 });
    return null;
  } catch (error) {
    if (error instanceof AppError) return "busy";
    log("error", "demo.login_failed", { error });
    return "demo";
  }
}

export async function logout() {
  // "local": other visitors sharing the demo account stay signed in.
  await (await supabaseForUser()).auth.signOut({ scope: "local" });
  redirect("/");
}
