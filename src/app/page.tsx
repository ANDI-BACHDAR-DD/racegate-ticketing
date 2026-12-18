import Link from "next/link";
import { DemoButton } from "@/components/auth-forms";
import { BibCard } from "@/components/bib-card";
import { Logo } from "@/components/logo";
import { Button } from "@/components/ui/button";

const guarantees = [
  ["Kuota dikunci atomik di Redis", "Pengecekan dan pengurangan slot terjadi dalam satu skrip Lua. Dua ratus klik di milidetik yang sama tetap antre satu per satu, jadi 3 slot terakhir jatuh ke tepat 3 pelari."],
  ["Slot ditahan 10 menit", "Pelari yang berhasil mengunci slot punya 10 menit untuk mengisi data dan membayar. Lewat dari itu, slotnya kembali ke publik tanpa perlu admin."],
  ["Race pass bertanda tangan", "QR code berisi token ES256. Scanner panitia di basecamp memeriksanya dengan kunci publik, bahkan tanpa sinyal."],
  ["Data khusus lomba trail", "Kontak darurat, golongan darah, ukuran jersey, dan bukti lomba sebelumnya untuk kategori ultra. Nomor BIB berurutan per kategori."],
] as const;

export default function HomePage() {
  return (
    <>
      <header className="mx-auto flex max-w-6xl items-center justify-between px-4 py-4 sm:px-6">
        <Logo />
        <nav aria-label="Utama" className="-mr-3 flex">
          <Button asChild variant="ghost" size="sm"><a href="#tentang">Tentang</a></Button>
          <Button asChild variant="ghost" size="sm"><Link href="/login">Masuk</Link></Button>
        </nav>
      </header>

      <main>
        <section className="mx-auto grid max-w-6xl items-center gap-x-12 gap-y-14 px-4 pt-8 pb-20 sm:px-6 lg:grid-cols-[1.15fr_1fr] lg:pt-16">
          <div>
            <h1 className="font-bib text-6xl leading-[0.95] font-bold sm:text-7xl">Kuota 60 berarti 60 pelari. Bukan 61.</h1>
            <p className="mt-6 max-w-xl text-xl leading-relaxed text-muted">RaceGate menangani pendaftaran lomba trail saat ratusan orang menekan Daftar di detik yang sama: slot dikunci atomik, ditahan selama pembayaran, lalu ditukar dengan race pass yang bisa dicek panitia tanpa sinyal.</p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <DemoButton size="lg" />
            </div>
            <p className="mt-4 max-w-xl text-muted">Demo membuka akun Nusantara Ultra Trail Series dengan tiga event. Rinjani Skyrun sedang buka pendaftaran, dan kategori 100K-nya tinggal 3 slot.</p>
          </div>
          <BibCard />
        </section>

        <section className="border-y bg-paper">
          <div className="mx-auto grid max-w-6xl gap-x-16 gap-y-10 px-4 py-20 sm:px-6 lg:grid-cols-[1fr_1.6fr]">
            <h2 className="font-bib text-4xl leading-tight font-bold sm:text-5xl">Yang dijaga saat war tiket</h2>
            <dl className="grid gap-x-10 gap-y-8 sm:grid-cols-2">
              {guarantees.map(([title, text]) => (
                <div key={title} className="border-l-4 border-ribbon pl-4"><dt className="text-lg font-bold">{title}</dt><dd className="mt-1.5 text-muted">{text}</dd></div>
              ))}
            </dl>
          </div>
        </section>

        <section id="tentang" className="scroll-mt-6">
          <div className="mx-auto grid max-w-6xl gap-x-16 gap-y-8 px-4 py-20 sm:px-6 lg:grid-cols-[1fr_1.6fr]">
            <div>
              <h2 className="text-lg text-muted">Tentang pembuat</h2>
              <p className="mt-1 font-bib text-4xl font-bold">ANDI BACHDAR DD</p>
              <p className="mt-1 text-lg text-muted">Back end developer, Yogyakarta</p>
            </div>
            <div className="space-y-4 text-lg leading-relaxed">
              <p>Saya mahasiswa Magister Teknologi Informasi di Universitas Gadjah Mada. Sebelumnya saya membangun API dan basis data sebagai back end developer freelance di PT Stechoq Robotika Indonesia.</p>
              <p>RaceGate adalah proyek portofolio saya tentang konkurensi tinggi: penguncian atomik di Redis, pembayaran dengan webhook idempoten, dan tanda tangan digital yang bisa diverifikasi offline.</p>
              <div className="flex flex-wrap gap-3 pt-2">
                <Button asChild><a href="https://www.linkedin.com/in/andi-bachdar-dd-62084a380" target="_blank" rel="me noopener noreferrer">Profil LinkedIn</a></Button>
                <Button asChild variant="outline"><a href="https://github.com/ANDI-BACHDAR-DD" target="_blank" rel="me noopener noreferrer">Profil GitHub</a></Button>
              </div>
            </div>
          </div>
        </section>
      </main>
      <footer className="border-t bg-paper">
        <p className="mx-auto max-w-6xl px-4 py-6 text-muted sm:px-6">Proyek portofolio oleh Andi Bachdar DD. Semua event, pelari, dan pembayaran di demo fiktif.</p>
      </footer>
    </>
  );
}
