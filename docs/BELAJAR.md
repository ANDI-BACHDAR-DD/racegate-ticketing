# Catatan belajar RaceGate

Pertanyaan yang mungkin muncul saat wawancara, dengan petunjuk dulu dan jawabannya di bawah. Coba jawab sendiri sebelum membuka jawabannya.

## 1. Kenapa `SELECT stock` lalu `UPDATE stock = stock - 1` bisa menjual tiket melebihi kuota?

**Petunjuk:** dua permintaan datang hampir bersamaan saat stok tinggal 1. Apa yang dibaca masing-masing di langkah pertama?

<details><summary>Jawaban</summary>

Keduanya membaca stok 1, keduanya lolos pengecekan, lalu keduanya mengurangi stok. Hasilnya dua tiket terjual untuk satu slot. Ini race condition, karena pengecekan dan pengurangan adalah dua langkah terpisah dan permintaan lain bisa menyelip di antaranya. Solusinya membuat cek dan kurangi menjadi satu operasi yang tidak bisa diselipi: skrip Lua di Redis, atau `UPDATE ... SET stock = stock - 1 WHERE stock > 0` yang dicek jumlah barisnya.
</details>

## 2. Kalau Redis sudah atomik, kenapa database masih punya `check (confirmed_count <= total_quota)`?

**Petunjuk:** bayangkan counter Redis terhapus, atau sinkronisasi menulis angka yang salah. Siapa yang menolak pelari ke-61?

<details><summary>Jawaban</summary>

Redis adalah gerbang cepat, PostgreSQL adalah catatan resmi. Counter Redis bisa salah karena bug, data hilang, atau sinkronisasi di waktu yang salah. Check constraint di database adalah pertahanan terakhir: transaksi yang menaikkan `confirmed_count` melewati kuota akan gagal, apa pun kata Redis. Ini prinsip defense in depth.
</details>

## 3. Kenapa sinkronisasi kuota ke Redis tidak boleh dijalankan saat war tiket berlangsung?

**Petunjuk:** `syncQuotas` membaca angka dari database, lalu menulisnya ke Redis dengan `SET`. Apa yang terjadi kalau di antara baca dan tulis itu ada 5 pelari yang berhasil mengunci slot?

<details><summary>Jawaban</summary>

`SET` menimpa counter dengan angka lama, jadi 5 slot yang baru saja dikunci kembali tersedia. Pelari lain bisa mengambilnya, dan saat semua membayar, check constraint di database menolak sebagian. Karena itu sinkronisasi hanya dipakai saat kategori dibuat, kuotanya diubah, atau demo di-reset. Selama penjualan, counter hanya diubah oleh skrip kunci (DECR) dan worker pelepas hold (INCR).
</details>

## 4. Kenapa race pass ditandatangani ES256, bukan HMAC-SHA256?

**Petunjuk:** scanner panitia harus bisa memeriksa pass tanpa internet, jadi kunci verifikasinya disimpan di HP panitia. Dengan HMAC, kunci apa yang tersimpan di HP itu?

<details><summary>Jawaban</summary>

HMAC memakai satu secret yang sama untuk membuat dan memeriksa tanda tangan. Kalau secret itu ada di HP panitia dan HP-nya hilang atau disalin, siapa pun bisa membuat pass palsu yang lolos scanner. ES256 memakai pasangan kunci: kunci privat hanya ada di server untuk menandatangani, kunci publik dibagikan ke scanner untuk memeriksa. Kunci publik tidak bisa dipakai membuat tanda tangan.
</details>

## 5. Kenapa kunci unik `webhook_events` memasukkan status transaksi?

**Petunjuk:** satu pembayaran QRIS di Midtrans menghasilkan notifikasi `pending` lalu `settlement`. Apa `transaction_id` keduanya?

<details><summary>Jawaban</summary>

`transaction_id` keduanya sama. Kalau kunci uniknya hanya `transaction_id`, notifikasi `pending` tersimpan duluan dan `settlement` dianggap duplikat, sehingga pembayaran yang sudah lunas tidak pernah dikonfirmasi. Dengan kunci (transaksi, status), notifikasi yang benar-benar berulang tetap ditolak, tetapi perubahan status tetap diproses.
</details>

## 6. Kenapa server tidak memakai service role key Supabase?

**Petunjuk:** apa yang dilewati service role key? Dan proyek Supabase ini dipakai aplikasi apa saja?

<details><summary>Jawaban</summary>

Service role key melewati semua RLS di seluruh proyek. Proyek ini juga dipakai Rutekita dan FlowForge, jadi kebocoran satu key membuka data ketiga aplikasi. RaceGate memakai role PostgreSQL sendiri (`racegate_app`) yang hanya punya hak di skema `racegate`, dan berpindah ke `racegate_member` untuk penyelenggara supaya RLS berlaku.
</details>

## 7. Kenapa id event demo selalu sama setiap reset?

**Petunjuk:** apa saja yang menyimpan id kategori di luar database? Lihat nama key di Redis dan alamat halaman simulator.

<details><summary>Jawaban</summary>

Counter Redis memakai key `category:{id}:available`, dan halaman seperti simulator atau scanner memakai id event di URL. Kalau id berubah setiap reset, key Redis lama menumpuk dan tautan demo di README rusak. Dengan id tetap, reset cukup menimpa key yang sama dan semua tautan tetap jalan.
</details>

## 8. Apa yang terjadi kalau pesan QStash untuk melepas hold tidak pernah datang?

**Petunjuk:** lihat apa yang dikerjakan skrip lock sebelum memeriksa sisa slot.

<details><summary>Jawaban</summary>

Skrip lock selalu memeriksa sorted set `category:{id}:holds` lebih dulu. Hold yang skornya (waktu habis) sudah lewat dihapus dan slotnya dikembalikan, semua di dalam skrip yang sama. Jadi slot tetap kembali ke publik pada percobaan berikutnya, tanpa worker. QStash dan sweep hanya menyusulkan status `EXPIRED` di PostgreSQL. Ini yang disebut self-healing stock.
</details>

## 9. QStash, sweep, dan tombol batal bisa melepas hold yang sama hampir bersamaan. Kenapa slotnya tidak bertambah dua kali?

**Petunjuk:** apa yang dikembalikan `ZREM` kalau anggotanya sudah tidak ada?

<details><summary>Jawaban</summary>

`ZREM` mengembalikan 1 hanya untuk pemanggil yang benar-benar menghapus anggota itu, dan 0 untuk yang datang belakangan. Skrip release hanya menaikkan counter kalau `ZREM` mengembalikan 1, dan semuanya terjadi di dalam satu skrip Lua. Di PostgreSQL, baris registrasi dikunci `FOR UPDATE` dan statusnya diperiksa, jadi hanya satu pemanggil yang mengubah `PENDING_PAYMENT` menjadi `EXPIRED` atau `CANCELLED`. Ini idempotensi di dua tempat.
</details>

## 10. Kenapa permintaan yang kehabisan slot tidak menyentuh PostgreSQL sama sekali?

**Petunjuk:** dalam war tiket, berapa banyak permintaan yang kalah dibanding yang menang?

<details><summary>Jawaban</summary>

Dengan 3 slot dan 500 permintaan, 497 pasti kalah. Kalau semuanya membuka transaksi di PostgreSQL, koneksi pooler habis dan pelari yang menang ikut melambat. Skrip Lua menjawab `-1` dalam hitungan mikrodetik, dan server langsung membalas `409 SOLD_OUT`. Hanya 3 pemenang yang menulis ke database. Batas 120 percobaan per menit per IP juga dihitung di Redis.
</details>

## 11. Penyelenggara menambah kuota 100K dari 60 menjadi 70 saat war tiket berlangsung. Kenapa counter Redis tidak di-`SET` ulang dari database?

**Petunjuk:** ingat pertanyaan 3. Apa beda `SET` dengan menambah selisihnya?

<details><summary>Jawaban</summary>

`SET` menimpa counter dengan angka hasil hitungan yang mungkin sudah basi, sehingga slot yang baru dikunci bisa dijual dua kali. Skrip adjust menambahkan selisihnya saja (+10) secara atomik, jadi kunci yang terjadi di saat yang sama tetap terhitung. Kalau kuota dikurangi dan hasilnya di bawah nol, skrip menolak dan transaksi database ikut dibatalkan.
</details>

## 12. Bagaimana nomor BIB dijamin berurutan dan tidak pernah dobel, padahal banyak pelari membayar bersamaan?

**Petunjuk:** apa yang dikembalikan `update ... set confirmed_count = confirmed_count + 1 ... returning confirmed_count`? Apa yang terjadi pada transaksi kedua yang mengubah baris yang sama?

<details><summary>Jawaban</summary>

`UPDATE` mengunci baris kategori sampai transaksinya selesai. Transaksi kedua menunggu, lalu membaca nilai yang sudah dinaikkan transaksi pertama. Nilai yang dikembalikan `RETURNING` adalah nomor urut milik transaksi itu sendiri: 58, lalu 59, lalu 60. Tidak perlu `SELECT max(bib)`, yang justru bisa dibaca dua transaksi sekaligus. Tesnya membayar tiga pelari di saat yang sama dan mendapat `10K-0001`, `10K-0002`, `10K-0003`. Check constraint `confirmed_count <= total_quota` menolak pelari ke-61.
</details>

## 13. Kenapa Redis diubah sebelum database commit, bukan sesudahnya?

**Petunjuk:** bandingkan dua kemungkinan gagal. Mana yang lebih mahal: satu slot tidak terjual, atau satu slot terjual dua kali?

<details><summary>Jawaban</summary>

Kalau database commit duluan lalu Redis gagal di-"consume", hold itu tetap ada di sorted set. Setelah kedaluwarsa, skrip lock mengembalikan slotnya, padahal pelarinya sudah terkonfirmasi. Akibatnya slot itu bisa dijual lagi. Kalau Redis diubah duluan lalu commit gagal, slotnya hilang dari Redis tanpa ada pelari, jadi satu slot tidak terjual. Kegagalan kedua jauh lebih murah, jadi urutannya dipilih ke arah itu.
</details>

## 14. Pelari membayar 30 detik setelah 10 menitnya habis. Apa yang terjadi?

**Petunjuk:** apakah slotnya masih di sorted set? Apakah kategorinya masih punya slot kosong?

<details><summary>Jawaban</summary>

Saat waktunya habis, slotnya sudah dikembalikan ke publik. Webhook mencoba "consume" dan mendapat 0, lalu mencoba mengambil slot kosong lewat skrip take. Kalau masih ada slot, pelari tetap dikonfirmasi, karena uangnya sudah masuk. Kalau sudah habis, pelari tidak dikonfirmasi dan log mencatat `payment.paid_after_slot_lost` untuk refund. Snap juga ditutup satu menit sebelum hold habis, jadi kasus ini jarang terjadi.
</details>

## 15. Kenapa webhook menjawab 200 untuk notifikasi yang `order_id`-nya tidak dikenal?

**Petunjuk:** apa yang dilakukan Midtrans kalau tidak mendapat 2xx? Dari mana notifikasi dengan order id asing bisa datang?

<details><summary>Jawaban</summary>

Midtrans mengulang notifikasi sampai mendapat jawaban 2xx. Tombol "Test notification URL" di dashboard Midtrans mengirim order id buatan yang tidak ada di database kita. Kalau dijawab 404, Midtrans terus mengulang. Notifikasi itu tetap harus lolos pemeriksaan tanda tangan, jadi menjawab 200 tidak membuka celah. Sebaliknya, tanda tangan salah dijawab 401 dan nominal yang berbeda dijawab 400.
</details>

## 16. Scanner di basecamp tidak punya internet. Bagaimana ia tahu sebuah race pass asli?

**Petunjuk:** apa yang dibawa scanner dari manifest, dan apa yang tidak? Kenapa itu penting kalau HP panitia hilang?

<details><summary>Jawaban</summary>

Race pass adalah JWT yang ditandatangani server dengan kunci privat ES256. Manifest membawa kunci publiknya, dan browser memeriksa tanda tangan dengan `jwtVerify` dari `jose` tanpa menghubungi server. Kalau BIB atau nama di QR diubah, tanda tangannya tidak cocok lagi. Kunci publik hanya bisa memeriksa, tidak bisa membuat tanda tangan, jadi HP panitia yang hilang tidak bisa dipakai membuat pass palsu. Dengan HMAC, scanner harus memegang secret yang sama dengan server, dan secret itu bisa dipakai memalsukan pass.
</details>

## 17. Dua meja race pack sama-sama offline dan memindai pelari yang sama. Apa yang terjadi saat sinyal kembali?

**Petunjuk:** lihat kondisi `WHERE` di `syncCheckins`. Apa yang terjadi kalau batch yang sama terkirim dua kali?

<details><summary>Jawaban</summary>

Server hanya mengisi `checked_in_at` kalau kolomnya masih kosong atau waktu pindaian yang datang lebih awal (`checked_in_at is null or checked_in_at > waktu baru`). Jadi pindaian paling awal yang menang, apa pun urutan sinkronnya. Meja yang kalah mendapat `ALREADY_CHECKED_IN` dengan jam meja lain dan menampilkannya di daftar. Batch yang terkirim dua kali mendapat hasil yang sama dan tidak mengubah data, jadi aman diulang setelah koneksi putus. Jam HP yang maju dipotong ke waktu server, supaya tidak ada check-in "besok".
</details>

## 18. Kenapa check-in ditulis ke IndexedDB dulu, bukan langsung dikirim ke server?

**Petunjuk:** apa yang terjadi kalau tab tertutup atau HP mati sebelum sinyal kembali?

<details><summary>Jawaban</summary>

IndexedDB tersimpan di perangkat dan bertahan walau tab ditutup atau HP dimatikan. Setiap check-in dicatat di sana dengan tanda "belum terkirim", lalu dikirim saat ada sinyal (event `online`, setiap 15 detik, dan sesudah tiap check-in). Status terkirim baru diubah setelah server menjawab. Kalau hanya disimpan di state React, check-in hilang begitu halaman dimuat ulang, dan pelari yang sama bisa mengambil race pack dua kali.
</details>
