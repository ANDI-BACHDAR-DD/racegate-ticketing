/**
 * The hero picture: the demo's scarce category printed like a race bib. The numbers match the seeded demo, where the
 * 100K category of Rinjani Skyrun has 3 of 60 places left when a visitor arrives.
 */
export function BibCard() {
  return (
    <figure className="relative mx-auto w-full max-w-md -rotate-1 rounded-xl border bg-paper shadow-[0_18px_40px_-24px_rgb(22_32_43/0.45)]">
      <div className="flex items-center justify-between rounded-t-xl bg-ribbon px-5 py-2.5 text-white">
        <span className="font-bib text-xl font-semibold">Rinjani Skyrun</span>
        <span className="font-bib text-xl font-semibold">100K Extreme</span>
      </div>
      {/* The four safety-pin holes of a real bib. */}
      {["left-3 top-14", "right-3 top-14", "left-3 bottom-3", "right-3 bottom-3"].map((at) => <span key={at} aria-hidden className={`absolute ${at} size-2.5 rounded-full border border-line bg-fog`} />)}
      <div className="px-7 pt-4 pb-6">
        <p className="flex items-end gap-3">
          <span className="font-bib text-[8.5rem] leading-[0.8] font-bold tracking-tight num">03</span>
          <span className="pb-2 text-lg leading-snug text-muted">slot tersisa<br />dari 60</span>
        </p>
        <svg viewBox="0 0 320 70" preserveAspectRatio="none" className="mt-6 h-16 w-full" role="img" aria-label="Profil elevasi lintasan: tiga tanjakan panjang, puncak di kilometer 45">
          <path d="M0 62 L22 58 L40 44 L58 46 L80 24 L96 30 L118 12 L132 8 L150 20 L170 40 L190 34 L210 50 L232 28 L250 32 L272 52 L296 58 L320 62 L320 70 L0 70 Z" fill="#fbe3ec" />
          <path d="M0 62 L22 58 L40 44 L58 46 L80 24 L96 30 L118 12 L132 8 L150 20 L170 40 L190 34 L210 50 L232 28 L250 32 L272 52 L296 58 L320 62" fill="none" stroke="#16202b" strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          <circle cx="132" cy="8" r="3.5" fill="#c81e5b" />
        </svg>
        <dl className="mt-4 grid grid-cols-3 gap-3 border-t pt-4 text-sm">
          <div><dt className="text-muted">Naik</dt><dd className="font-semibold num">7.200 m</dd></div>
          <div><dt className="text-muted">Cut-off</dt><dd className="font-semibold num">32 jam</dd></div>
          <div><dt className="text-muted">Harga</dt><dd className="font-semibold num">Rp 2.200.000</dd></div>
        </dl>
      </div>
      <figcaption className="sr-only">Kategori 100K di event demo: 3 dari 60 slot tersisa.</figcaption>
    </figure>
  );
}
