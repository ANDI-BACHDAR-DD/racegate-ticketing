"use client";

import { useActionState, useState } from "react";
import { login, loginAsDemo, loginWithGoogle, signup, type FormState } from "@/app/auth/actions";
import { Field, FormMessage, Input } from "./ui/field";
import { SubmitButton } from "./ui/submit-button";

export function LoginForm({ next }: { next?: string | undefined }) {
  // Controlled, because React clears a form after its action and a typo in the password should not cost the email.
  const [email, setEmail] = useState("");
  const [state, action] = useActionState<FormState, FormData>(login, {});
  return (
    <form action={action} className="space-y-4" noValidate>
      <input type="hidden" name="next" value={next ?? ""} />
      <Field id="email" label="Email" error={state.fields?.email}>{(p) => <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required {...p} />}</Field>
      <Field id="password" label="Kata sandi" error={state.fields?.password}>{(p) => <Input type="password" autoComplete="current-password" required {...p} />}</Field>
      <FormMessage>{state.error}</FormMessage>
      <SubmitButton pendingText="Memeriksa" className="w-full" variant="outline">Masuk</SubmitButton>
    </form>
  );
}

export function SignupForm() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [state, action] = useActionState<FormState, FormData>(signup, {});
  if (state.success) return <FormMessage tone="success">{state.success}</FormMessage>;
  return (
    <form action={action} className="space-y-4" noValidate>
      <Field id="name" label="Nama penyelenggara" hint="Nama kamu atau nama organisasi race. Tampil di halaman event." error={state.fields?.name}>{(p) => <Input value={name} onChange={(e) => setName(e.target.value)} autoComplete="organization" required {...p} />}</Field>
      <Field id="email" label="Email" error={state.fields?.email}>{(p) => <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required {...p} />}</Field>
      <Field id="password" label="Kata sandi" hint="Minimal 8 karakter." error={state.fields?.password}>{(p) => <Input type="password" autoComplete="new-password" required {...p} />}</Field>
      <FormMessage>{state.error}</FormMessage>
      <SubmitButton pendingText="Membuat akun" className="w-full">Buat akun penyelenggara</SubmitButton>
    </form>
  );
}

export const GoogleButton = () =>
  process.env.NEXT_PUBLIC_GOOGLE_LOGIN === "true" ? (
    <form action={loginWithGoogle}><SubmitButton pendingText="Membuka Google" variant="outline" className="w-full">Lanjutkan dengan Google</SubmitButton></form>
  ) : null;

export const DemoButton = ({ size, className, children = "Masuk ke demo penyelenggara" }: { size?: "default" | "lg"; className?: string; children?: string }) => (
  <form action={loginAsDemo}><SubmitButton pendingText="Menyiapkan demo" {...(size && { size })} {...(className && { className })}>{children}</SubmitButton></form>
);
