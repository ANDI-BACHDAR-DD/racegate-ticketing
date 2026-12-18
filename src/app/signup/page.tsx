import type { Metadata } from "next";
import Link from "next/link";
import { AuthCard } from "@/components/auth-card";
import { GoogleButton, SignupForm } from "@/components/auth-forms";

export const metadata: Metadata = { title: "Daftar" };

export default function SignupPage() {
  return (
    <AuthCard title="Daftar sebagai penyelenggara">
      <p className="text-muted">Pelari tidak perlu akun. Akun ini untuk race director yang membuat event dan kategori lomba.</p>
      <GoogleButton />
      <SignupForm />
      <p className="text-muted">Sudah punya akun? <Link href="/login" className="font-medium underline underline-offset-4">Masuk</Link></p>
    </AuthCard>
  );
}
