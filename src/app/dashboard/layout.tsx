import type { ReactNode } from "react";
import { logout } from "@/app/auth/actions";
import { DemoBanner } from "@/components/demo-banner";
import { Logo } from "@/components/logo";
import { requireOrganizer } from "@/lib/auth";

export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const { user, profile } = await requireOrganizer();
  return (
    <>
      <header className="border-b bg-paper">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3 sm:px-6">
          <Logo href="/dashboard" />
          <div className="flex min-w-0 items-center gap-4 text-sm">
            <p className="min-w-0 truncate text-muted"><span className="font-semibold text-ink">{profile.fullName}</span> · Penyelenggara</p>
            <form action={logout}><button className="font-semibold underline-offset-4 hover:underline">Keluar</button></form>
          </div>
        </div>
      </header>
      {user.isDemo && <DemoBanner />}
      <main className="mx-auto max-w-7xl px-4 py-7 sm:px-6 sm:py-9" aria-label={`Dashboard ${profile.fullName}, masuk sebagai ${user.email}`}>{children}</main>
    </>
  );
}
