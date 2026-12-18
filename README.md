# RaceGate

Pendaftaran lomba lari trail yang tahan war tiket. Saat ratusan pelari menekan **Daftar** di detik yang sama, RaceGate memastikan kuota 60 berarti 60 pelari, bukan 61. Proyek portofolio oleh **Andi Bachdar DD**.

**Status:** Fase 1 dari 4 selesai.

| Fase | Isi | Status |
| --- | --- | --- |
| 1 | Skema, RLS, login, demo 1 klik, seeder event trail, sinkronisasi kuota ke Redis | Selesai |
| 2 | Kelola event, kategori, dan promo; kunci slot atomik dengan Lua; pelepasan hold 10 menit lewat QStash; halaman event publik | Berikutnya |
| 3 | Midtrans Snap, webhook idempoten, nomor BIB berurutan, simulator 50 bot vs 3 slot | |
| 4 | Race pass QR, scanner offline dengan IndexedDB, deploy akhir | |

## Coba demo

Buka halaman depan lalu tekan **Masuk ke demo penyelenggara**. Kamu masuk sebagai *Nusantara Ultra Trail Series* dengan tiga event yang dibuat ulang mengikuti tanggal hari ini:

| Event | Status | Isi |
| --- | --- | --- |
| Rinjani Skyrun | Pendaftaran dibuka | 21K (86 slot sisa), 50K (22 sisa), 100K (**3 sisa** dari 60), 3 kode promo |
| Merapi Merbabu Traverse | Draf | 25K dan 42K, belum ada pendaftar |
| Bromo Midnight Trail | Selesai | 298 pelari, 287 sudah mengambil race pack |

Dashboard membandingkan sisa slot menurut PostgreSQL dengan counter di Redis. Tombol **Kembalikan data demo** membangun ulang semuanya dan menyamakan counter Redis.

## Teknologi

| Bagian | Pilihan |
| --- | --- |
| Web | Next.js 16 (App Router), React 19, TypeScript strict, Tailwind CSS 4, komponen Radix ala shadcn |
| Database | PostgreSQL 17 di Supabase, row-level security, Drizzle ORM |
| Kuota real-time | Upstash Redis (`@upstash/redis`), skrip Lua untuk penguncian atomik |
| Race pass | JWT ES256 dengan `jose` |
| Login | Supabase Auth (email, Google opsional) |
| Tes | Vitest terhadap PostgreSQL dan Redis sungguhan, GitHub Actions |
| Hosting | Vercel (region Singapura) |

## Arsitektur

```mermaid
flowchart LR
  Runner[Pelari] -->|Amankan slot| Next[Next.js di Vercel]
  Organizer[Penyelenggara] -->|cookie sesi| Next
  Next -->|EVAL skrip Lua| Redis[(Upstash Redis<br/>category:id:available)]
  Next -->|role racegate_app lewat pooler| PG[(PostgreSQL)]
  Next -->|getClaims| Auth[Supabase Auth]
  QStash[Upstash QStash] -->|10 menit kemudian| Next
  Midtrans -->|webhook bertanda tangan| Next
  subgraph PG [PostgreSQL]
    App[racegate_app<br/>server] -->|SET LOCAL ROLE| Member[racegate_member<br/>dibatasi RLS]
  end
```

Redis memutuskan siapa yang dapat slot saat war tiket, karena skrip Lua di Redis berjalan satu per satu tanpa jeda. PostgreSQL menyimpan catatan resminya dan punya pagar terakhir sendiri: `check (confirmed_count between 0 and total_quota)`. Kalau suatu saat counter Redis salah, database tetap menolak pelari ke-61.

Setiap query untuk penyelenggara yang login berjalan di transaksi yang memanggil `set_config('app.user_id', …)` lalu `SET LOCAL ROLE racegate_member`. Kebijakan RLS membaca `app.user_id`, jadi data medis pelari di event orang lain tidak terbaca walau query-nya lupa menyaring. Role `anon` dan `authenticated` milik Supabase tidak diberi akses apa pun.

## Alur kunci slot dan pembayaran

Rancangan alur yang dibangun di fase 2 dan 3:

```mermaid
sequenceDiagram
  participant P as Pelari
  participant A as Next.js
  participant R as Redis
  participant D as PostgreSQL
  participant Q as QStash
  participant M as Midtrans
  P->>A: POST /api/registrations/lock
  A->>R: EVAL lock.lua (available >= 1 ? DECR : -1)
  alt slot habis
    R-->>A: -1
    A-->>P: 409 SOLD_OUT (PostgreSQL tidak disentuh)
  else dapat slot
    R-->>A: sisa slot
    A->>D: insert registrasi PENDING_PAYMENT, expires_at = now + 10 menit
    A->>Q: jadwalkan release-hold, delay 600 detik
    A-->>P: 200 LOCKED, hitung mundur 10:00
    P->>M: bayar lewat Snap (QRIS atau VA)
    M->>A: webhook settlement + signature SHA-512
    A->>D: satu transaksi: catat webhook, CONFIRMED, confirmed_count + 1 = nomor BIB, tanda tangani race pass
    Q->>A: release-hold (setelah 10 menit)
    A->>D: masih PENDING_PAYMENT? jadikan EXPIRED
    A->>R: INCR, slot kembali ke publik
  end
```

## Model data

```mermaid
erDiagram
  profiles ||--o{ events : menyelenggarakan
  events ||--|{ race_categories : punya
  events ||--o{ promo_codes : punya
  race_categories ||--o{ registrations : diisi
  promo_codes |o--o{ registrations : dipakai
  registrations ||--o{ webhook_events : "order_id = ticket_code"
```

Aturan yang dijaga database:

- `registrations (category_id, event_id)` menunjuk ke `race_categories (id, event_id)`, jadi pendaftaran tidak bisa memakai kategori dari event lain. Kode promo dijaga dengan cara yang sama.
- Nomor BIB unik per event, formatnya `100K-0042`.
- Registrasi `CONFIRMED` wajib punya nomor BIB, race pass, data pelari, kontak darurat, golongan darah, dan ukuran jersey.
- `used_count` kode promo tidak bisa melewati `max_uses`, dan diskon persen tidak bisa di atas 100.
- Penyelenggara tidak bisa mengubah `confirmed_count` dan `used_count` sendiri. Kolom itu hanya diubah server saat pembayaran dikonfirmasi.

## Menjalankan secara lokal

Butuh Node.js 22, PostgreSQL 17 (atau Supabase CLI), dan redis-server untuk tes.

```bash
npm install
cp .env.example .env.local   # isi nilainya
# Jalankan supabase/migrations/*.sql berurutan, lalu supabase/demo.sql dengan hash bcrypt DEMO_PASSWORD
npm run dev
```

Tes membangun ulang database `racegate_test` dari migrasi yang sama dengan produksi, lalu menjalankan redis-server sungguhan di belakang tiruan kecil REST API Upstash. Jadi klien `@upstash/redis` dan skrip Lua yang dites sama dengan yang berjalan di produksi.

```bash
TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5432/racegate_test npm test
```

## Environment variable

| Nama | Wajib | Keterangan |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | ya | URL proyek Supabase |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | ya | Publishable key Supabase, hanya untuk login |
| `DATABASE_URL` | ya | Role `racegate_app` lewat transaction pooler (port 6543) |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | ya | Counter slot. Tanpa ini halaman tetap tampil, tapi slot tidak bisa dikunci |
| `QR_PRIVATE_KEY` | ya | Kunci privat ES256 untuk race pass (lihat `.env.example`) |
| `DEMO_PASSWORD` | untuk demo | Kata sandi akun `demo@racegate.id` |
| `APP_URL` | tidak | Alamat publik. Di Vercel, domain produksi dipakai jika kosong |
| `NEXT_PUBLIC_GOOGLE_LOGIN` | tidak | `true` untuk menampilkan tombol login Google |

## Beda dari PRD

- **Tanpa `SUPABASE_SERVICE_ROLE_KEY`.** Server terhubung sebagai role `racegate_app` dengan hak terbatas, lalu berpindah ke `racegate_member` untuk penyelenggara. Service role key melewati semua RLS, jadi kalau bocor, seluruh proyek Supabase terbuka, termasuk aplikasi lain di proyek yang sama.
- **Race pass ditandatangani ES256, bukan HMAC.** Dengan HMAC, scanner offline harus menyimpan secret yang sama dengan yang dipakai untuk membuat pass, jadi HP panitia yang hilang bisa dipakai memalsukan pass. Dengan ES256, scanner hanya memegang kunci publik.
- **`webhook_events` unik per (transaksi, status), bukan per transaksi.** Midtrans mengirim notifikasi `pending` lalu `settlement` dengan `transaction_id` yang sama. Kalau kuncinya hanya `transaction_id`, notifikasi settlement dianggap duplikat dan pembayaran tidak pernah terkonfirmasi.
- **Tanpa trigger pendaftaran di `auth.users`.** Supabase Auth proyek ini dipakai bersama aplikasi lain, jadi profil penyelenggara dibuat oleh `racegate_private.ensure_profile()` saat dashboard pertama kali dibuka.
- **Tahun di nama event demo mengikuti tanggalnya.** Event demo selalu dibuat beberapa bulan ke depan dari hari reset, jadi "Rinjani Skyrun 2026" dari PRD menjadi Rinjani Skyrun dengan tahun yang sesuai.
- **Next.js 16**, versi stabil terbaru, memenuhi syarat "Next.js 15+".

## Catatan belajar

Pertanyaan wawancara beserta petunjuk dan jawabannya ada di [docs/BELAJAR.md](docs/BELAJAR.md).
