import type { ReactNode } from "react";
import { Logo } from "./logo";

export const AuthCard = ({ title, children }: { title: string; children: ReactNode }) => (
  <main className="min-h-dvh px-4 py-10">
    <div className="mx-auto max-w-md">
      <Logo />
      <div className="mt-8 space-y-6 rounded-lg border border-t-4 border-t-ribbon bg-paper p-6 sm:p-8">
        <h1 className="font-bib text-4xl font-bold">{title}</h1>
        {children}
      </div>
    </div>
  </main>
);
