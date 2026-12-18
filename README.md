# RaceGate

Pendaftaran lomba lari trail yang tahan war tiket. Saat ratusan pelari menekan **Daftar** di detik yang sama, RaceGate memastikan kuota 60 berarti 60 pelari, bukan 61. Proyek portofolio oleh **Andi Bachdar DD**.

**Live:** https://racegate-ticketing.vercel.app

**Status:** keempat fase selesai.

> **In English:** a ticketing platform for trail races that sells exactly the places it has during a flash sale. Atomic Redis Lua scripts hold each place for 10 minutes, Midtrans payments are confirmed by an idempotent webhook that issues sequential bib numbers, race passes are ES256-signed QR codes, and the race pack desk checks runners in offline with IndexedDB. 67 tests run against real PostgreSQL and Redis on every push.

## Sorotan

| | |
| --- | --- |
| **Nol oversell** | 50 bot berebut 3 slot di situs live: tepat 3 mendapat `200 LOCKED`, 47 mendapat `409 SOLD_OUT`, dalam 1,5 detik. Cek dan pengurangan kuota terjadi dalam satu skrip Lua di Redis. |
| **Hold 10 menit yang pasti berakhir** | Tiga jalan melepas slot yang tidak dibayar: QStash setelah 10 menit, notifikasi `expire` dari Midtrans, dan skrip lock yang mengambil kembali hold kedaluwarsa. Pelepasan bersifat idempoten, jadi slot tidak pernah bertambah dua kali. |
| **Webhook pembayaran yang aman diulang** | Tanda tangan SHA-512 dicek dalam waktu konstan, nominal harus sama persis, dan notifikasi yang sama tidak pernah menghasilkan dua nomor BIB. Diuji dengan 5 salinan yang datang bersamaan. |
| **Race pass anti-palsu** | QR berisi JWT ES256. Scanner hanya memegang kunci publik, jadi HP panitia yang hilang tidak bisa dipakai membuat pass. |
| **Check-in tanpa sinyal** | Manifest dan antrean check-in di IndexedDB, halaman disimpan service worker. Dua meja yang memindai pelari yang sama secara offline diselesaikan dengan aturan "pindaian paling awal menang". |
| **Keamanan berlapis di database** | Tanpa service role key. Penyelenggara bekerja lewat role dengan row-level security dan hak per kolom, sehingga query yang lupa filter pun tidak bisa melihat event orang lain. |

| Simulator war tiket | Race pass | Scanner offline |
| --- | --- | --- |
| ![Simulator: 50 bot berebut 3 slot, 3 menang dan 47 ditolak](docs/screenshots/simulator.png) | ![Race pass dengan nomor BIB dan kode QR bertanda tangan](docs/screenshots/race-pass.png) | ![Scanner tanpa internet menandai BIB yang dipindai dua kali](docs/screenshots/scanner-duplicate.png) |

| Fase | Isi | Status |
| --- | --- | --- |
| 1 | Skema, RLS, login, demo 1 klik, seeder event trail, sinkronisasi kuota ke Redis | Selesai |
| 2 | Kelola event, kategori, dan promo; kunci slot atomik dengan Lua; pelepasan hold 10 menit lewat QStash; halaman event publik dan formulir pelari | Selesai |
| 3 | Midtrans Snap, webhook idempoten, nomor BIB berurutan, simulator 50 bot vs 3 slot | Selesai |
| 4 | Race pass QR bertanda tangan, scanner race pack offline dengan IndexedDB dan service worker, sinkronisasi check-in | Selesai |

## Coba demo

Buka halaman depan lalu tekan **Masuk ke demo penyelenggara**. Kamu masuk sebagai *Nusantara Ultra Trail Series* dengan tiga event yang dibuat ulang mengikuti tanggal hari ini:

| Event | Status | Isi |
| --- | --- | --- |
| Rinjani Skyrun | Pendaftaran dibuka | 21K (86 slot sisa), 50K (22 sisa), 100K (**3 sisa** dari 60), 3 kode promo |
| Merapi Merbabu Traverse | Draf | 25K dan 42K, belum ada pendaftar |
| Bromo Midnight Trail | Selesai | 298 pelari, 287 sudah mengambil race pack |

Dashboard membandingkan sisa slot menurut PostgreSQL dengan counter di Redis. Tombol **Kembalikan data demo** membangun ulang semuanya dan menyamakan counter Redis.

**Sebagai pelari:** buka [`/events/rinjani-skyrun`](https://racegate-ticketing.vercel.app/events/rinjani-skyrun), tekan **Amankan slot** di kategori 100K, lalu isi data pelari dalam 10 menit. Sisa slot di halaman event turun saat itu juga, dan naik lagi kalau kamu menekan **Batalkan dan lepas slot** atau waktunya habis. Kode promo `RINJANI10` masih bisa dipakai; `TEMANLARI` sudah habis.

**Simulator war tiket:** dari dashboard demo, buka **Simulator war tiket** di Rinjani Skyrun ([`/dashboard/events/5f0c6a2e-1b7d-4c3a-9e21-7a4d2b8c1001/simulator`](https://racegate-ticketing.vercel.app/dashboard/events/5f0c6a2e-1b7d-4c3a-9e21-7a4d2b8c1001/simulator)), lalu tekan **Jalankan 50 bot sekaligus**. Browser-mu mengirim 50 permintaan kunci ke endpoint yang sama dengan pelari. Hasilnya: 3 bot mendapat `200 LOCKED`, 47 mendapat `409 SOLD_OUT`, lengkap dengan waktu tiap permintaan. Setelah itu slot ketiga pemenang dikembalikan, jadi simulasi bisa diulang.

**Bayar:** setelah data pelari disimpan, tekan **Bayar dengan QRIS atau VA** untuk membuka Snap sandbox Midtrans, atau **Simulasikan pembayaran lunas** di event demo. Halaman lalu menampilkan nomor BIB berikutnya, misalnya `100K-0058`, dan tombol **Buka race pass**: halaman `/tickets/{kode tiket}` berisi BIB, data lomba, dan kode QR bertanda tangan, siap dicetak atau disimpan sebagai PDF.

**Scanner race pack:** dari dashboard demo, buka **Scanner race pack** di Rinjani Skyrun, tekan **Unduh manifest offline**, lalu matikan internet (mode pesawat). Pindai race pass dengan kamera, atau cari pelari lewat BIB atau nama. Scanner tetap memeriksa tanda tangan QR, menolak pass palsu atau pass event lain, dan memberi tanda **Sudah check-in** untuk BIB yang dipindai dua kali. Begitu internet kembali, check-in terkirim sendiri ke server.

**Sebagai penyelenggara:** klik nama event di dashboard untuk mengubah kategori, kuota, harga early bird, dan kode promo, atau membuka dan menutup pendaftaran. Event baru dibuat lewat **Buat event**.

## Teknologi

| Bagian | Pilihan |
| --- | --- |
| Web | Next.js 16 (App Router), React 19, TypeScript strict, Tailwind CSS 4, komponen Radix ala shadcn |
| Database | PostgreSQL 17 di Supabase, row-level security, Drizzle ORM |
| Kuota real-time | Upstash Redis (`@upstash/redis`), skrip Lua untuk penguncian atomik |
| Race pass | JWT ES256 dengan `jose`, kode QR `qrcode.react` |
| Scanner offline | `html5-qrcode` untuk kamera, IndexedDB lewat `idb`, service worker untuk membuka halaman tanpa sinyal |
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

Semua langkah di bawah sudah berjalan. Race pass yang bisa dipindai menyusul di fase 4; tokennya sudah dibuat dan ditandatangani sekarang.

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

## Kunci di Redis

| Key | Isi |
| --- | --- |
| `category:{id}:available` | Slot yang masih bisa dikunci. Hanya ada selama event berstatus dibuka |
| `category:{id}:holds` | Sorted set hold yang belum dibayar, skornya waktu habis (ms), anggotanya `{registrationId}\|{promoKey}` |
| `hold:{registrationId}` | Hold itu sendiri, kedaluwarsa setelah 10 menit |
| `promo:{eventId}:{KODE}:remaining` | Sisa pemakaian kode promo. Hanya ada selama kodenya aktif dan event dibuka |

Tiga skrip Lua di `src/lib/slots/scripts.ts` adalah satu-satunya yang mengubah counter selama penjualan:

- **lock**: mengembalikan dulu slot dari hold yang sudah lewat 10 menit, lalu memeriksa dan mengurangi slot (dan kode promo) dalam satu langkah.
- **release**: menghapus hold dari sorted set, dan hanya kalau penghapusan itu berhasil, mengembalikan slotnya. Dipanggil QStash, tombol batal, atau sweep, berapa kali pun, slot hanya kembali sekali.
- **adjust**: menggeser counter saat penyelenggara mengubah kuota di tengah penjualan, dan menolak kalau hasilnya di bawah nol.

Karena skrip lock sendiri mengambil kembali hold yang kedaluwarsa, slot tetap kembali walau pesan QStash hilang. QStash dan sweep di dashboard hanya menyusulkan status `EXPIRED` di PostgreSQL.

## Pembayaran dan nomor BIB

Webhook Midtrans bekerja dalam satu transaksi PostgreSQL:

1. Tanda tangan `SHA512(order_id + status_code + gross_amount + kunci)` diperiksa dalam waktu konstan. Nominal harus sama persis dengan `amount_paid_idr`.
2. Baris registrasi dikunci `FOR UPDATE`, jadi salinan notifikasi yang sama diproses satu per satu.
3. Notifikasi dicatat di `webhook_events`. Kalau (transaksi, status) itu sudah pernah tercatat, prosesnya berhenti dan Midtrans tetap mendapat 200.
4. Hold dikeluarkan dari sorted set Redis tanpa mengembalikan slotnya ("consume").
5. `confirmed_count` kategori dinaikkan satu. Nilai barunya menjadi nomor urut BIB, sehingga BIB selalu berurutan dan unik. Check constraint menolak pelari di atas kuota.
6. Race pass ES256 ditandatangani, lalu registrasi menjadi `CONFIRMED`.

Kalau uang datang setelah hold habis, webhook mengambil slot yang masih kosong lewat skrip Lua. Kalau kategori sudah penuh, pelari tidak dikonfirmasi dan log mencatat `payment.paid_after_slot_lost` untuk refund manual. Redis selalu diubah sebelum database commit. Jadi kalau commit gagal, akibat terburuknya satu slot tidak terjual, bukan terjual dua kali.

## Race pass dan scanner offline

Race pass adalah JWT ES256 berisi `regId`, `eventId`, `bib`, `name`, `cat`, dan `iat`, ditandatangani server saat pembayaran dikonfirmasi. Scanner hanya memegang kunci publik, jadi bisa memeriksa pass tanpa internet tetapi tidak bisa membuatnya.

```mermaid
sequenceDiagram
    autonumber
    participant S as Scanner (HP panitia)
    participant I as IndexedDB
    participant A as API RaceGate
    participant P as PostgreSQL

    Note over S,A: Masih ada sinyal
    S->>A: GET /api/scanner/{eventId}/manifest
    A->>P: Pelari CONFIRMED (RLS: hanya event milik penyelenggara)
    A-->>S: Daftar pelari + kunci publik ES256
    S->>I: Simpan manifest

    Note over S,I: Basecamp tanpa sinyal
    S->>S: Pindai QR, verifikasi tanda tangan ES256 di browser
    alt Tanda tangan salah atau event lain
        S-->>S: Tolak (merah)
    else Sudah ada di IndexedDB atau manifest
        S-->>S: ALREADY_CHECKED_IN (kuning) dengan jamnya
    else Pertama kali
        S->>I: Catat check-in, belum terkirim
        S-->>S: Serahkan race pack (hijau)
    end

    Note over S,A: Sinyal kembali
    S->>A: POST /api/scanner/sync (check-in yang belum terkirim)
    A->>P: UPDATE checked_in_at kalau kosong atau lebih lambat
    A-->>S: CHECKED_IN / ALREADY_CHECKED_IN (meja lain lebih dulu) / NOT_FOUND
    S->>I: Tandai terkirim
```

Dua meja bisa memindai pelari yang sama saat sama-sama offline. Server menyimpan pindaian **paling awal**, dan meja yang kalah melihat jam meja lain di daftarnya. Mengirim batch yang sama dua kali tidak mengubah apa pun, jadi sinkronisasi aman diulang setelah koneksi putus. Halaman scanner sendiri disimpan service worker (`public/scanner-sw.js`), sehingga bisa dibuka ulang tanpa sinyal.

## API

| Method dan path | Fungsi |
| --- | --- |
| `POST /api/registrations/lock` | Kunci satu slot. `200` dengan hold, `409 SOLD_OUT` tanpa menyentuh PostgreSQL, `422 PROMO_INVALID`, `409 PROMO_USED_UP`, `429` lebih dari 120 percobaan per menit per IP |
| `PATCH /api/registrations/{id}` | Simpan data pelari selama hold berjalan, `410` kalau sudah habis |
| `POST /api/registrations/{id}/cancel` | Lepas slot sebelum 10 menit |
| `GET /api/events/{id}/availability` | Counter live dari Redis, diambil halaman event setiap 3 detik |
| `POST /api/workers/release-hold` | Dipanggil QStash setelah 10 menit, wajib bertanda tangan QStash |
| `POST /api/registrations/{id}/pay` | Token Snap untuk hold yang datanya lengkap (disimpan di Redis selama hold), atau konfirmasi langsung kalau harganya Rp 0 |
| `POST /api/registrations/{id}/simulate` | Pembayaran satu klik untuk event demo di mode sandbox |
| `GET /api/registrations/{id}` | Status, nomor BIB, dan kode tiket, dipantau halaman checkout setelah membayar |
| `POST /api/webhooks/midtrans` | Notifikasi Midtrans: cek SHA-512, catat ke `webhook_events`, konfirmasi, nomor BIB, tanda tangan race pass, semua dalam satu transaksi |
| `GET /api/scanner/{eventId}/manifest` | Manifest offline: pelari terkonfirmasi (BIB, nama, kategori, ukuran jersey, waktu check-in) dan kunci publik race pass. Hanya untuk penyelenggara event itu |
| `POST /api/scanner/sync` | Check-in dari scanner, maksimal 200 per permintaan. Pindaian paling awal yang dipakai; aman dikirim ulang |
| `GET /api/health` | Cek koneksi PostgreSQL dan Redis |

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
| `QSTASH_TOKEN`, `QSTASH_CURRENT_SIGNING_KEY`, `QSTASH_NEXT_SIGNING_KEY` | disarankan | Menjadwalkan pelepasan hold 10 menit. Tanpa ini, skrip lock tetap mengambil kembali hold yang kedaluwarsa |
| `QSTASH_URL` | tidak | Alamat QStash sesuai region akun, misalnya `https://qstash-us-east-1.upstash.io` |
| `MIDTRANS_SERVER_KEY`, `NEXT_PUBLIC_MIDTRANS_CLIENT_KEY` | untuk bayar | Midtrans sandbox, Settings > Access Keys |
| `MIDTRANS_SIGNATURE_KEY` | untuk akun baru | Signature Secret Key. Akun lama boleh kosong: nilainya sama dengan server key |
| `MIDTRANS_IS_PRODUCTION` | tidak | `false` (bawaan). Simulasi pembayaran hanya jalan di sandbox |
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
- **Key promo `promo:{eventId}:{KODE}:remaining`, bukan `promo:{code}:remaining`.** Kode promo unik per event, jadi dua event boleh punya kode `EARLYBIRD` masing-masing.
- **Permintaan lock menyertakan `eventId`.** Dengan begitu kunci promo bisa dibentuk tanpa membaca PostgreSQL. Kalau kategori ternyata bukan milik event itu, database menolak, dan slot serta promo dikembalikan ke Redis.
- **Early bird dihitung dari pelari terkonfirmasi ditambah hold early bird yang masih berjalan.** Kalau hanya dari `confirmed_count` seperti di PRD, 50 orang yang mengunci bersamaan saat early bird tinggal 1 akan semuanya mendapat harga early bird.
- **Kolom tambahan `registrations.early_bird` dan `events.timezone`.** Yang pertama untuk aturan di atas, yang kedua supaya jam start ditampilkan sesuai lokasi (05.00 WITA di Lombok, bukan 04.00 WIB).
- **Notifikasi Midtrans diarahkan per transaksi** dengan header `X-Override-Notification`. Satu akun merchant Midtrans hanya punya satu Notification URL, dan di akun ini URL itu dipakai aplikasi lain.
- **Signature Secret Key.** Sejak 28 Oktober 2026 Midtrans menandatangani notifikasi dengan kunci tersendiri, bukan server key. `MIDTRANS_SIGNATURE_KEY` dipakai kalau diisi.
- **Simulasi pembayaran memanggil handler webhook langsung**, tidak lewat HTTP ke `/api/webhooks/midtrans`. Payload-nya tetap ditandatangani SHA-512 dan melewati pemeriksaan yang sama persis, termasuk notifikasi `pending` lalu `settlement`. Bedanya hanya tidak ada perjalanan jaringan ke server sendiri.
- **Simulator mengembalikan slot pemenang setelah selesai**, supaya pengunjung berikutnya tetap menemukan 3 slot di kategori 100K.
- **Panitia check-in memakai akun penyelenggara.** PRD menyebut "staff" tanpa peran tersendiri. Hak mereka dibatasi RLS: role `racegate_member` hanya boleh mengubah kolom `checked_in_at`, hanya di event miliknya.
- **Manifest tidak berisi nomor HP, email, atau data medis.** Meja race pack hanya butuh BIB, nama, kategori, dan ukuran jersey. HP panitia lebih mudah hilang daripada server.
- **Pindaian paling awal yang menang** saat dua meja offline memindai pelari yang sama. PRD tidak mengatur kasus ini.
- **Kamera diizinkan untuk halaman situs ini sendiri** (`Permissions-Policy: camera=(self)`); mikrofon dan lokasi tetap ditolak.
- **Next.js 16**, versi stabil terbaru, memenuhi syarat "Next.js 15+".

## Catatan belajar

Pertanyaan wawancara beserta petunjuk dan jawabannya ada di [docs/BELAJAR.md](docs/BELAJAR.md).
