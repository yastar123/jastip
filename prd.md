# Product Requirements Document — Jastip Anggun Jaya

| Metadata           | Nilai                                                           |
| ------------------ | --------------------------------------------------------------- |
| Jenis dokumen      | Dokumentasi produk _as-built_ (fitur yang benar-benar tersedia) |
| Tanggal verifikasi | 30 November 2026                                                |
| Versi              | 2.0                                                             |
| Website produksi   | <https://jastipanggun.com>                                      |

> Dokumen ini mencatat perilaku website yang terlihat dan implementasi pada repository, bukan rencana fitur. Konten produksi dapat berubah melalui CMS. Nilai/tarif yang tampil di website adalah konten CMS saat diakses; nilai default di source code bukan jaminan sama dengan konten produksi.

## 1. Ringkasan

Jastip Anggun Jaya adalah website layanan jasa titip dan pengiriman paket menuju Manokwari, Papua Barat. Website menyediakan informasi layanan dan tarif, kanal kontak WhatsApp, serta pelacakan paket berdasarkan nama konsumen atau nomor resi. Staf mengelola konten melalui dashboard `/admin`; Owner juga memperoleh alat pengelolaan sumber data dan audit.

Website terdiri dari:

- **Situs publik:** Beranda, Layanan & Tarif, Lacak Paket, dan Kontak.
- **Dashboard privat:** login admin, editor CMS, pratinjau halaman, pencarian dan ekspor daftar paket, serta pengaturan operasional khusus Owner.
- **Backend:** API HTTP untuk CMS, autentikasi, pelacakan, dan administrasi.
- **Penyimpanan:** PostgreSQL untuk CMS/operasional jika dikonfigurasi, fallback berkas JSON lokal, database PostgreSQL pelacakan terpisah yang dibaca secara read-only, dan sumber Google Sheets yang dikonfigurasi.

Tidak ada alur checkout, pembuatan pesanan konsumen, pembayaran online, akun konsumen, atau portal registrasi publik di website yang diverifikasi.

## 2. Pengguna dan akses

| Aktor               | Yang dapat dilakukan                                                                                                              |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Pengunjung/konsumen | Membaca halaman publik, melihat tarif, melacak paket dengan nama/resi, dan menghubungi admin melalui WhatsApp.                    |
| `ADMIN`             | Login dashboard, mengedit konten website, mengelola data shipment CMS, mencari paket operasional, dan menyaring/mengekspor paket. |
| `OWNER`             | Seluruh akses `ADMIN`, ditambah pengaturan operasional, sumber data, sinkronisasi, dan riwayat audit.                             |

Dashboard tidak menyediakan pendaftaran akun admin. Akun diperoleh dari konfigurasi server atau tabel `admin_users`. Pengunjung tanpa sesi tetap dapat membaca konten CMS, tetapi respons publik menyembunyikan array `shipments`.

## 3. Website publik

Semua halaman publik menggunakan header/footer bersama dan tombol WhatsApp mengambang. Header responsif memuat logo/nama brand serta navigasi Beranda, Layanan & Tarif, Lacak Paket, dan Kontak. Tombol WhatsApp membuka `wa.me` dengan pesan dari konten website. Footer memuat deskripsi, navigasi, alamat, jam layanan, copyright, dan rute.

### 3.1 Beranda — `/`

Halaman produksi yang diverifikasi menampilkan:

1. **Hero:** rute Jakarta, Surabaya, Makassar menuju Manokwari, judul tentang pengiriman paket/kendaraan ke Papua, ringkasan layanan, tombol Lacak Paket dan Hubungi Admin, poin kepercayaan, serta statistik pilihan layanan/kota/tujuan.
2. **Informasi terbaru:** carousel informasi jadwal kapal dan pengiriman.
3. **Layanan:** kartu untuk empat layanan, rute, ringkasan, harga mulai dari, dan tautan ke bagian tarif.
4. **Cara kerja:** mengirim paket ke gudang, proses/pemantauan, lalu paket tiba dan siap diambil.
5. **Keunggulan:** keamanan, transparansi tarif, pelacakan, dan bantuan admin.
6. **Jangkauan:** kota asal dan tujuan Manokwari.
7. **CTA pelacakan**, informasi gudang/jam layanan/WhatsApp, dan footer.

Isi hero, carousel, teks langkah, fitur, kota, gambar, dan CTA bersumber dari CMS. Carousel dapat kosong pada data default repository, meskipun informasi jadwal tampil pada website produksi saat diverifikasi.

### 3.2 Layanan & Tarif — `/layanan`

Memuat header dan tautan lompat ke setiap layanan, kartu detail layanan, tabel harga, opsi/highlight/catatan, harga mulai dari, tombol konsultasi WhatsApp dengan nama layanan/rute pada pesan, serta tautan pelacakan.

Empat layanan yang tampil:

| Layanan        | Rute yang ditampilkan        | Model tarif                                                          |
| -------------- | ---------------------------- | -------------------------------------------------------------------- |
| Jastip Hemat   | Surabaya → Manokwari         | Flat per kg                                                          |
| Jastip Pesawat | Jakarta → Manokwari          | Tingkat berdasarkan berat                                            |
| Jastip Kargo   | Jakarta/Surabaya → Manokwari | Berdasarkan kubikasi/tonase, tanpa minimum sesuai keterangan halaman |
| Jastip Pelni   | Jakarta/Surabaya → Manokwari | Tarif bertingkat per kg; tabel Jakarta dan Surabaya terpisah         |

Kartu, angka harga, satuan, tabel dan teks berasal dari data layanan CMS. Nilai `startingFrom` default di kode adalah Rp10.000 (Hemat), Rp15.800 (Pesawat), Rp7.000 (Kargo), dan Rp15.500 (Pelni); konten produksi dapat mengubah nilai maupun baris yang ditampilkan.

### 3.3 Lacak Paket — `/lacak`

- Form menyediakan dua metode: **Cari Nama** dan **Cari Resi**. Input wajib dan dikirim ke `POST /api/public/track`.
- Pencarian nama menampilkan hasil yang cocok dan filter Semua Paket, Bisa Diambil, Sudah Diambil, serta Dalam Perjalanan.
- Pencarian resi menampilkan satu kartu hasil. Badge/status yang ditampilkan: Dalam Perjalanan, Bisa Diambil, atau Sudah Diambil.
- Ringkasan dapat menampilkan lokasi terakhir dan tanggal. Untuk paket yang belum tiba/terverifikasi di Manokwari, nama, berat dan ongkir tidak ditampilkan; halaman memberi keterangan bahwa paket masih dalam perjalanan.
- Untuk paket yang sudah tiba, hasil dapat menampilkan nama, layanan, berat real/volume, ongkir, dan status pembayaran/pengambilan. Tersedia tautan ke Kontak.
- Input kosong, tidak ditemukan, dan layanan tidak tersedia menghasilkan pesan yang berbeda. Tidak ada daftar paket dummy di halaman publik.

Pencarian nama bersifat _exact match_ tanpa membedakan kapitalisasi. Pencarian resi juga menormalisasi kapitalisasi. Resi yang ambigu antar konsumen tidak dipublikasikan sebagai satu hasil.

### 3.4 Kontak — `/kontak`

Memuat header, kartu alamat gudang, jam layanan dan WhatsApp admin, dua panel informasi tentang pengelolaan data dan pelacakan, serta tautan untuk melacak. Nilai default yang tertera di kode adalah alamat **Jln. Merpati SP 4 JlR 8 (Depan SMKN 4), Manokwari, Papua Barat** dan jam **Senin–Sabtu, 08.00–20.00 WIT**; semua konten dapat diedit lewat CMS.

### 3.5 SEO dan tampilan

Halaman publik menetapkan metadata halaman, canonical URL, Open Graph/Twitter metadata; Beranda dan Layanan juga menghasilkan structured data schema.org. Aset logo, hero, pelabuhan, foto layanan, dan foto gudang dapat diatur di CMS.

## 4. Dashboard admin — `/admin`

Tanpa sesi valid, route menampilkan form login dengan email, kata sandi, tombol untuk menampilkan/menyembunyikan kata sandi, tautan kembali ke website, dan indikator koneksi aman. Setelah login, dashboard memiliki sidebar, indikator status PostgreSQL/storage, status perubahan, tombol simpan/keluar dan tautan website.

### 4.1 Tab dashboard

Dashboard memiliki 12 tab; dua tab Owner-only:

1. Ringkasan.
2. Cari Paket.
3. Daftar & Export Paket.
4. Pengaturan Sumber Data — Owner.
5. Riwayat Perubahan — Owner.
6. Halaman Beranda.
7. Halaman Layanan.
8. Halaman Lacak.
9. Halaman Kontak.
10. Galeri & Gambar.
11. Header, Footer & Brand.
12. Live Preview Penuh.

Editor konten menyediakan draft, simpan/batal dan shortcut `Ctrl+S`/`Cmd+S`. Live Preview merender halaman publik dari draft serta menyediakan pilihan halaman dan ukuran Desktop/Tablet/HP. Penyimpanan konten dilakukan melalui API CMS; dashboard juga menggunakan local storage untuk cache/fallback sisi browser.

### 4.2 Pengelolaan CMS

- **Beranda:** teks hero dan statistik, galeri, langkah, keunggulan, gambar, CTA, dan kota jangkauan.
- **Layanan:** teks halaman, konfigurasi layanan, rute, tarif, pilihan, highlight, catatan, gambar dan tabel harga.
- **Lacak/Kontak:** teks halaman, label, informasi dan gambar yang didukung oleh tipe CMS.
- **Galeri & Gambar:** mengatur gambar hero, pelabuhan, logo, gudang, dan layanan; kontrol gambar mendukung file lokal, URL, preset, dan reset.
- **Brand global:** nama, tagline, kota/rute, alamat, nomor/pesan WhatsApp, jam layanan, copyright, logo/favicon.
- **Data shipment CMS lama:** dashboard dapat mengelola entri `shipments` melalui API tersendiri. Data ini berbeda dari sumber pelacakan paket operasional; halaman publik `/lacak` tidak membaca array CMS tersebut.

Model CMS (`AppCMSData`) mencakup `site`, `home`, `layananPage`, `lacakPage`, `kontakPage`, `services`, dan `shipments`.

### 4.3 Operasional paket dan ekspor

- **Cari Paket:** mencari resi di data pelacakan operasional, menampilkan data administratif tanpa penyensoran publik dan dapat memperlihatkan beberapa kandidat bila resi cocok ke beberapa pelanggan. Pencarian mengikuti jendela tanggal kecuali pengguna meminta seluruh riwayat.
- **Daftar & Export Paket:** filter layanan, tanggal kedatangan, lokasi gudang, status dan kata kunci; hasil dapat dipaginasi dan diekspor sebagai PDF.
- Ekspor menyediakan kolom pelanggan, resi, tanggal, layanan, berat, status, lokasi dan catatan. Nilai ongkir/harga ditandai internal dan membutuhkan konfirmasi sebelum disertakan. Preferensi kolom disimpan lokal di browser.
- File PDF dibuat di sisi klien menggunakan jsPDF/autotable. Catatan aktivitas ekspor dikirim ke endpoint audit ekspor.
- **Sumber Data (Owner):** mengelola sumber, mapping kolom, pengaturan sinkronisasi dan pencarian, melakukan tes koneksi serta sinkronisasi ke cache. Untuk Sheet ekspedisi pilih tipe `google_sheets_csv` dan GID tab, isi layanan/lokasi secara eksplisit di sumber, serta jangan memetakan kolom layanan dari Sheet. Setel jendela pencarian 2 bulan dan aktifkan penerapan ke publik.
- **Riwayat Perubahan (Owner):** melihat log tindakan admin/Owner dan informasi aktor, target, waktu serta perubahan yang telah disanitasi.

## 5. Arsitektur aplikasi dan aliran data

- **Frontend/SSR:** React 19, TanStack Start dan TanStack Router; route berbasis file berada di `src/routes/`. TanStack React Query tersedia sebagai dependency. UI memakai Tailwind CSS v4, Radix UI, lucide-react, Sonner dan Plus Jakarta Sans.
- **Server:** Node.js, TanStack Start/Nitro; `src/server.ts` meneruskan permintaan `/api/*` ke `handleFetchApi` di `src/server/api.ts`. API juga mendefinisikan route Express. Payload JSON Express dibatasi 10 MB.
- **Konten publik:** CMS dibaca server untuk render awal, kemudian dapat disegarkan melalui `GET /api/cms`. Array shipment disembunyikan untuk permintaan tanpa autentikasi.
- **CMS:** disimpan sebagai satu objek JSONB dengan ID `main` di tabel `cms_content`, serta fallback `data/cms-data.json`.
- **Operasional:** settings, sumber data, paket hasil sinkronisasi, dan audit disimpan di PostgreSQL ketika tersedia; fallback lokalnya `data/ops-store.json`.
- **Pelacakan produksi:** layer `package-service.ts` menormalisasi dan menggabungkan data dari tabel `packages` pada koneksi tracking, `package_cache` hasil sinkronisasi sumber, dan integrasi Google Sheets lama untuk paket yang belum muncul di data tujuan. Ketersediaan tiap sumber tergantung konfigurasi server dan konektivitas.
- **Database resi utama:** `TRACKING_DATABASE_URL` dibuat dengan mode transaksi read-only dan pool maksimum lima koneksi. Aplikasi tidak melakukan penulisan ke database ini.
- **CMS `shipments` vs tabel SQL `shipments`:** endpoint `/api/shipments` membaca/menulis properti `shipments` di objek `cms_content`, bukan tabel SQL `shipments`. Tabel SQL tersebut dibuat dan di-seed oleh `db-push.ts` untuk kompatibilitas/legacy, bukan sumber data yang dipakai endpoint tersebut.

### 5.1 Normalisasi dan privasi pelacakan

- Query tracking PostgreSQL menoleransi variasi nama kolom Indonesia/Inggris melalui pembacaan JSON row. Pencarian database nama menggunakan kecocokan tepat tanpa membedakan huruf besar/kecil.
- Baris dikelompokkan untuk menghasilkan ringkasan per resi/konsumen. Status tiba/pengambilan dihitung dari nilai status sumber; paket yang sudah diambil juga dianggap tiba.
- Pencarian resi publik menolak hasil yang ambigu. Nilai personal/berat/ongkir disensor saat paket belum dinyatakan tiba di tujuan.
- Data dari sumber Sheet untuk perjalanan hanya mengembalikan resi dan status Dalam Perjalanan; detail pelanggan dan biaya tidak diisi.
- Sinkronisasi Sheet memakai batas tanggal efektif terbaru antara tanggal mulai global/per-sumber dan cutoff jendela pencarian (default 2 bulan). Tanggal tanpa tahun (`d-MMM`, `d MMM`, atau `d/M`) diinferensikan menurut urutan baris menaik, termasuk pergantian tahun. Baris tanpa tanggal yang dapat ditentukan tetap dipertahankan; jika jumlahnya melebihi 5% baris ber-resi, ringkasan sync memberi peringatan. Baris sebelum batas tanggal dihitung sebagai dilewati. Placeholder resi `PRIBADI`, `GOJEK`, `RESI TIDAK JELAS`, `TIDAK JELAS`, dan `-` dilewati.
- Jendela pencarian publik hanya membatasi paket yang sudah diambil. Paket yang belum diambil selalu dapat dilacak meski lebih lama dari 2 bulan; paket yang sudah diambil tetap mengikuti jendela. Admin juga mempertahankan semua paket belum diambil, kecuali `includeAllHistory` meminta seluruh riwayat.
- Sync CSV Sheet mengatur status admin **Sudah Diterima di Gudang** dengan `arrivedAtDestination=false` dan `pickedUp=false`; pelacakan publik tetap menampilkan **Dalam Perjalanan** dan menyensor detail nama/berat/ongkir. Sumber memakai layanan eksplisit dari pengaturan. Bila resi yang sama ada di database tracking, data database tetap menjadi sumber utama. Satuan berat diatur per sumber (Gram, Kg, atau Otomatis: nilai < 10 dianggap kg, selain itu gram) lalu dikonversi ke kg maksimal 3 desimal saat sync. Gunakan Otomatis untuk sumber campuran Manokwari; tab Surabaya `ANGGUN` dan `AGJT` memakai Gram. Sumber lama default ke kg; Owner perlu menjalankan sinkronisasi sekali setelah deploy agar cache lama ikut terkonversi, atau menunggu scheduler.
- Sinkronisasi otomatis berjalan setiap 30 menit secara default; `SYNC_INTERVAL_MINUTES=0` menonaktifkannya. Penjadwal hanya satu per proses. Untuk lebih dari satu instance server, setel `SYNC_INTERVAL_MINUTES=0` di semua instance dan gunakan cron eksternal yang memanggil endpoint sinkronisasi Owner.

## 6. API

Semua endpoint memakai JSON. Token dashboard dikirim sebagai `Authorization: Bearer <token>`. `ADMIN` dan `OWNER` memakai endpoint bertanda Admin; hanya `OWNER` yang dapat memakai endpoint Owner. Endpoint yang tidak disebut di sini bukan bagian API aplikasi yang ditemukan.

| Method dan path                                  | Akses          | Tujuan dan catatan                                                                                                                                                                                                                                                                   |
| ------------------------------------------------ | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /api/health`                                | Publik         | Mengembalikan `status`, `ready`, `timestamp`, status database CMS, `trackingDatabaseConnected`, dan `adminAuthConfigured`. HTTP 200 secara default; `?strict=1`/`true` menghasilkan 503 jika belum siap. `ready` bergantung pada koneksi tracking dan konfigurasi autentikasi admin. |
| `POST /api/public/track`                         | Publik         | Body `{ "searchBy": "name" \| "resi", "name"?: string, "resi"?: string }`. Sukses `{ success, data }`; input invalid 400, hasil kosong 404, sumber tidak tersedia 503. Nama dibatasi 255 karakter dan resi 64 karakter.                                                              |
| `POST /api/auth/login`                           | Publik         | Body email/password. Mengembalikan `{ success, token, user }` atau error; token sesi berlaku 8 jam.                                                                                                                                                                                  |
| `GET /api/auth/me`                               | Bearer         | Memvalidasi sesi dan mengembalikan `{ authenticated, user }`; sesi invalid/expired 401.                                                                                                                                                                                              |
| `POST /api/auth/logout`                          | Publik         | Mengembalikan konfirmasi sukses. Token bersifat stateless dan tidak dicabut server; klien menghapus token lokal.                                                                                                                                                                     |
| `GET /api/cms`                                   | Publik / Admin | Mengembalikan `{ success, data }`; `shipments` kosong untuk pemanggil tanpa sesi valid.                                                                                                                                                                                              |
| `PUT /api/cms`                                   | Admin          | Menyimpan objek CMS.                                                                                                                                                                                                                                                                 |
| `POST /api/cms/reset`                            | Admin          | Mengganti CMS dengan `DEFAULT_CMS_DATA`.                                                                                                                                                                                                                                             |
| `GET /api/shipments`                             | Admin          | Mengambil properti shipment CMS.                                                                                                                                                                                                                                                     |
| `POST /api/shipments`                            | Admin          | Menambah atau mengganti shipment berdasarkan resi; resi dan nama wajib.                                                                                                                                                                                                              |
| `PUT /api/shipments/:resi`                       | Admin          | Memperbarui shipment CMS; 404 bila tidak ditemukan.                                                                                                                                                                                                                                  |
| `DELETE /api/shipments/:resi`                    | Admin          | Menghapus shipment CMS.                                                                                                                                                                                                                                                              |
| `GET /api/admin/packages/search?resi=...`        | Admin          | Pencarian operasional berdasarkan resi; `includeAllHistory=1` meminta riwayat penuh. Error koneksi tracking dikembalikan sebagai 503.                                                                                                                                                |
| `GET /api/admin/packages`                        | Admin          | Filter `service`, `from`, `to`, `warehouse`, `status`, `search`; parameter `page`, `pageSize` untuk paginasi, `all=1` untuk hasil tanpa paginasi, dan `includeAllHistory=1` untuk mengabaikan jendela pencarian.                                                                     |
| `POST /api/admin/packages/export-log`            | Admin          | Mencatat metadata ekspor seperti filter, kolom, jumlah baris, orientasi dan apakah kolom internal disertakan.                                                                                                                                                                        |
| `GET /api/admin/settings`                        | Owner          | Membaca tanggal mulai sinkronisasi, jendela pencarian, flag penerapan jendela ke publik, serta metadata perubahan.                                                                                                                                                                   |
| `PUT /api/admin/settings`                        | Owner          | Mengubah pengaturan operasional; tanggal harus `YYYY-MM-DD`, jendela 1–120 bulan.                                                                                                                                                                                                    |
| `GET /api/admin/data-sources?includeArchived=1`  | Owner          | Daftar konfigurasi sumber data; token tidak dikembalikan sebagai plaintext.                                                                                                                                                                                                          |
| `POST /api/admin/data-sources`                   | Owner          | Membuat sumber data dan mapping kolom.                                                                                                                                                                                                                                               |
| `PUT /api/admin/data-sources/:id`                | Owner          | Memperbarui konfigurasi sumber data.                                                                                                                                                                                                                                                 |
| `DELETE /api/admin/data-sources/:id`             | Owner          | Mengarsipkan (soft-delete) sumber data.                                                                                                                                                                                                                                              |
| `POST /api/admin/data-sources/:id/test`          | Owner          | Menguji sumber dan format/mapping-nya.                                                                                                                                                                                                                                               |
| `POST /api/admin/data-sources/:id/sync`          | Owner          | Menarik data ke `package_cache` dan menyimpan ringkasan sinkronisasi.                                                                                                                                                                                                                |
| `GET /api/admin/audit-logs?limit=...&action=...` | Owner          | Mengambil log (limit default 100, maksimum 500) dengan filter action opsional.                                                                                                                                                                                                       |

## 7. Database dan penyimpanan

`npm run db:push` membutuhkan `DATABASE_URL`, membuat tabel yang belum ada dan mengisi CMS default jika belum tersedia. **Jangan arahkan `DATABASE_URL` ke database pelacakan read-only.**

| Tabel           | Kolom/data utama                                                                                                                 | Penggunaan                                                                                     |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `cms_content`   | `id` (record utama `main`), `data JSONB`, `updated_at`                                                                           | Objek CMS penuh, termasuk daftar shipment CMS.                                                 |
| `shipments`     | `resi`, `name`, `service`, `route`, `weight`, `price`, `status`, `stage`, `updated`, `timeline JSONB`                            | Tabel legacy yang dibuat/di-seed oleh script DB; endpoint saat ini tidak menggunakannya.       |
| `app_settings`  | tanggal mulai sync, bulan jendela pencarian, flag publik, sync terakhir, pembaruan oleh/waktu                                    | Pengaturan operasional satu record `main`.                                                     |
| `data_sources`  | nama, layanan/lokasi, tipe dan URL sumber, spreadsheet/GID, mapping JSONB, token terenkripsi, status aktif/arsip, ringkasan sync | Konfigurasi impor eksternal.                                                                   |
| `package_cache` | ID, resi, nama, layanan/rute, gudang/tanggal, status, berat/harga/catatan, sumber, waktu sync                                    | Data ternormalisasi hasil sinkronisasi. Memiliki indeks untuk resi, nama, tanggal dan layanan. |
| `audit_logs`    | waktu, email/role aktor, action/target, nilai sebelum/sesudah JSONB, IP                                                          | Riwayat tindakan administrasi/ekspor.                                                          |
| `admin_users`   | email, nama, role, `password_hash`, `is_active`, waktu dibuat                                                                    | Akun admin tambahan yang dapat dipakai autentikasi.                                            |

Jika PostgreSQL CMS/operasional tidak tersedia, server menggunakan fallback lokal: `data/cms-data.json` dan `data/ops-store.json` (serta state dalam memori). Fallback tersebut hanya tersedia di filesystem instance aplikasi dan tidak menggantikan database tracking eksternal.

Database pelacakan terpisah diakses sebagai tabel sumber `packages`. Skema tabelnya berada di luar repository; query memakai alias sejumlah nama kolom yang dikenal dan tidak membuat/mengubah tabel tersebut.

## 8. Integrasi sumber data

### 8.1 Sumber data operasional yang dikonfigurasi Owner

Tipe yang diterima: `google_sheets_csv`, `google_sheets_api`, `apps_script`, dan `google_drive`. Untuk sumber ekspedisi di bawah, gunakan `google_sheets_csv` dengan GID tab masing-masing. Jangan gunakan `google_drive` untuk file `.xlsx`, karena file mentah diproses sebagai CSV. Owner mengatur URL/ID, spreadsheet/GID, layanan dan lokasi gudang, mapping kolom, catatan, token opsional, status aktif dan tanggal mulai sinkronisasi. Nama layanan diisi eksplisit per sumber agar sama dengan nama di database tracking; kolom layanan Sheet (termasuk typo) tidak digunakan.

| Sumber | Tab | Lokasi gudang | Layanan | Mapping kolom |
| ------ | --- | ------------- | ------- | ------------- |
| Manokwari/Pelni | `JASTIP ANGGUN` | Manokwari | `Jastip Pelni` | Tanggal masuk ← `Tgl Masuk`; nama pelanggan ← `Penerima`; resi ← `No Resi`; berat ← `Berat Barang` |
| Surabaya/Pelni | `ANGGUN` | Surabaya | `Jastip Pelni` | Tanggal masuk ← `Tanggal Masuk`; nama pelanggan ← `Nama Konsumen`; resi ← `No Resi`; berat ← `Berat (gram)` |
| Surabaya/Hemat | `AGJT` | Surabaya | `Jastip Hemat` | Tanggal masuk ← `Tanggal Masuk`; nama pelanggan ← `Nama Konsumen`; resi ← `No Resi`; berat ← `Berat (gram)` |

Header `Tgl Masuk`, `Berat Barang`, dan `Berat (gram)` dikenali. `Nama Jastip` bukan nama pelanggan; gunakan `Penerima` atau `Nama Konsumen`. Kolom `No.` dapat berulang dan bukan kunci. Baris tanpa resi dan placeholder di atas dilewati. Status admin hasil sinkron Sheet adalah **Sudah Diterima di Gudang**; hasil pelacakan publik tetap **Dalam Perjalanan**. Berat dikonversi ke kg sesuai pengaturan satuan sumber. Nama kapal tidak disimpan dalam model paket saat ini. Sumber Pesawat belum dikonfigurasi karena akses belum tersedia.

Setelan Owner yang disarankan: jendela pencarian **2 bulan** dan **terapkan ke publik** aktif. Batas sinkron mengikuti cutoff berjalan secara otomatis; bila resi sama ditemukan di database tracking, hasil database dipakai. Sinkronisasi menyimpan ringkasan jumlah baris dibaca/valid/dilewati/error dan memperbarui cache.

URL sumber divalidasi terhadap domain Google HTTPS yang diizinkan; token disimpan terenkripsi AES-256-GCM dan dimasking pada respons.

### 8.2 Integrasi tracking Google lama

`src/server/google-sheets.ts` mendukung:

- Google Apps Script Web App untuk pencarian resi/nama saat URL dan token konfigurasi tersedia.
- Google Sheets API v4 untuk spreadsheet privat menggunakan service account.
- CSV ekspor Google Sheets publik, termasuk spreadsheet/tab default dalam konfigurasi aplikasi.

Hasil/akses token tertentu di-cache sementara di memori (lookup Sheet umumnya 30 detik). Data hasil Sheet untuk paket dalam perjalanan tidak mengungkap berat/ongkir. Integrasi lama ini terpisah dari CRUD sumber data Owner, meskipun keduanya dapat membaca Google Sheets.

## 9. Autentikasi, keamanan, dan konfigurasi

- Secret sesi `SESSION_SECRET` harus minimal 32 karakter. Token ditandatangani HMAC-SHA256, berisi role dan masa berlaku 8 jam; server memverifikasi role/akun saat permintaan diterima.
- Kredensial Owner dapat berasal dari `ADMIN_EMAIL`/`ADMIN_PASSWORD`; akun tambahan dapat dikonfigurasi melalui `ADMIN_USERS` atau tabel `admin_users`. Kredensial environment mengikuti validasi minimum pada server.
- Otorisasi ditegakkan server: akses Owner-only mengembalikan 403 untuk akun Admin; sesi invalid mengembalikan 401.
- Kredensial per sumber data dienkripsi dengan `DATA_SOURCE_ENCRYPTION_KEY` atau kunci turunan dari secret sesi. Validasi sumber mencegah URL di luar domain yang diizinkan dan tujuan lokal/private-network.
- Koneksi tracking terpisah menggunakan PostgreSQL `default_transaction_read_only=on` dan query parameterized.
- Token dashboard disimpan di `localStorage` browser dan dikirim sebagai Bearer token. Logout sisi klien menghapus token; endpoint logout sendiri tidak mencabut token server.

Nama environment yang dibaca aplikasi:

| Variabel                                                             | Tujuan                                                                           |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `DATABASE_URL`                                                       | PostgreSQL CMS dan operasional.                                                  |
| `TRACKING_DATABASE_URL`                                              | PostgreSQL read-only untuk tabel paket sumber.                                   |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_USERS`                       | Akun dashboard.                                                                  |
| `SESSION_SECRET`                                                     | Penandatanganan token sesi.                                                      |
| `DATA_SOURCE_ENCRYPTION_KEY`                                         | Kunci enkripsi token sumber data (opsional; tersedia fallback dari secret sesi). |
| `SYNC_INTERVAL_MINUTES`                                               | Interval sinkron otomatis dalam menit (default `30`; `0` menonaktifkan).        |
| `GOOGLE_SHEETS_ID`, `GOOGLE_SHEETS_GID`                              | Sheet CSV publik legacy.                                                         |
| `GOOGLE_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY` | Akses Google Sheets API privat.                                                  |
| `GOOGLE_APPS_SCRIPT_URL`, `GOOGLE_APPS_SCRIPT_TOKEN`                 | Lookup Apps Script legacy.                                                       |

Jangan menyimpan nilai kredensial produksi di PRD atau dokumentasi yang dibagikan.

## 10. Runtime, skrip, dan pengujian

| Perintah             | Fungsi                                                   |
| -------------------- | -------------------------------------------------------- |
| `npm run dev`        | Development server Vite pada port 3001.                  |
| `npm run build`      | Build aplikasi.                                          |
| `npm run build:node` | Build konfigurasi Node.                                  |
| `npm run start`      | Menjalankan server produksi hasil build.                 |
| `npm run db:push`    | Membuat/menyiapkan skema PostgreSQL CMS dan operasional. |
| `npm run test`       | Menjalankan tes Vitest.                                  |
| `npm run lint`       | Menjalankan ESLint.                                      |

Tes di `src/test/` mencakup routing, CMS context, pelacakan publik, Google Sheets, fitur operasional/otorisasi, dan smoke test UI. Aset publik mencakup logo, `robots.txt`, sitemap, serta file verifikasi Search Console. Konfigurasi deployment juga memiliki `ecosystem.config.cjs` untuk PM2.

## 11. Peta kode utama

```text
src/
├── routes/                 # Halaman publik, root, dan dashboard admin
├── components/admin/       # Editor CMS, pencarian/ekspor, sumber data, audit
├── components/ui/          # Komponen UI
├── lib/
│   ├── cms-context.tsx     # State CMS, draft, simpan dan preview
│   ├── cms-defaults.ts     # Konten CMS awal
│   ├── cms-types.ts        # Tipe data CMS
│   ├── services.ts         # Data layanan/tarif default
│   ├── tracking.ts         # Tipe paket, sumber data dan status
│   └── pdf-export.ts       # Generator PDF sisi klien
├── server/
│   ├── api.ts              # Endpoint API, autentikasi, RBAC
│   ├── db.ts               # PostgreSQL CMS dan query tracking read-only
│   ├── db-push.ts          # Setup skema PostgreSQL
│   ├── ops-store.ts        # Settings, sumber data, cache, audit, fallback
│   ├── package-service.ts  # Normalisasi, pencarian dan sinkronisasi paket
│   ├── google-sheets.ts    # Integrasi Google Sheets
│   └── security.ts         # Password, enkripsi, validasi URL, rate limit
└── test/                   # Tes otomatis
```
