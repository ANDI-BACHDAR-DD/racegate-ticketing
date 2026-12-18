import Link from "next/link";

/** A course marker: the ribbon tied to a post, the sign runners follow on a trail. */
export const Logo = ({ href = "/" }: { href?: string }) => (
  <Link href={href} className="inline-flex items-center gap-2 rounded-sm text-ink">
    <svg viewBox="0 0 32 32" className="size-8" aria-hidden>
      <rect width="32" height="32" rx="7" fill="#16202b" />
      <path d="M11 6v21" stroke="#fff" strokeWidth="2.5" strokeLinecap="round" />
      <path d="M12.5 8h11l-3 4 3 4h-11z" fill="#c81e5b" />
    </svg>
    <span className="font-bib text-2xl font-bold tracking-wide">RaceGate</span>
  </Link>
);
