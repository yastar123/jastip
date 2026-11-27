# Product Requirements Document (PRD) — Jastip Anggun Jaya

**Versi Dokumen:** 1.1  
**Tanggal:** November 2026  
**Nama Aplikasi:** Jastip Anggun Jaya (`tanstack_start_ts`)  
**Domain Produksi:** `https://jastipanggun.com`  

---

## 1. Ringkasan Produk

**Jastip Anggun Jaya** adalah aplikasi web full-stack (SSR + API + CMS Dashboard) untuk layanan jasa titip (jastip) dan pengiriman paket, barang kargo, serta kendaraan dengan rute utama dari **Jakarta, Surabaya, dan Makassar menuju Manokwari, Papua Barat**.

Aplikasi ini memiliki dua sisi utama:
1. **Situs Publik Konsumen** — Menyajikan profil usaha, carousel informasi jadwal kapal/pengiriman, daftar layanan dan tabel tarif transparan, halaman kontak gudang dengan integrasi langsung WhatsApp, serta **sistem pelacakan paket real-time** berdasarkan nama konsumen atau nomor resi.
2. **Dashboard Admin & CMS Terintegrasi (`/admin`)** — Pusat kendali konten tanpa kode untuk mengubah teks, tarif, gambar, galeri jadwal, identitas brand, dan data pengiriman di seluruh halaman publik, lengkap dengan fitur **Live Preview multi-perangkat (Desktop, Tablet, Mobile)** secara real-time.

---

## 2. Target Pengguna & Aktor

| Aktor | Deskripsi | Hak Akses |
| :--- | :--- | :--- |
| **Konsumen / Publik** | Pelanggan yang ingin mengirim barang atau mengecek status & ongkir paket ke Manokwari. | Mengakses `/`, `/layanan`, `/lacak`, `/kontak`, menghubungi admin via WhatsApp, serta mencari status paket melalui `/api/public/track` (data sensitif disensor selama paket in-transit). |
| **Admin (`ADMIN`)** | Staf operasional harian jastip (dikonfigurasi via `ADMIN_USERS` atau tabel `admin_users` dengan hash `scrypt`). | Login via `/admin`, mencari paket lengkap berdasarkan nomor resi (**Cari Paket**), memfilter dan mengekspor daftar paket ke **PDF**, serta mengelola konten CMS publik dan gambar/media. Tidak dapat mengakses pengaturan sumber data atau audit log. |
| **Owner (`OWNER`)** | Pemilik usaha / administrator tertinggi (akun utama `.env` `ADMIN_EMAIL` otomatis berperan `OWNER`). | Seluruh hak akses `ADMIN` **ditambah** manajemen **Pengaturan Sumber Data** (CRUD sumber Google Sheets/Apps Script, Tes Koneksi, Sinkronisasi Data, Tanggal Mulai Sinkronisasi, Rentang Pencarian) serta panel **Riwayat Perubahan (Audit Log)** dan ekspor laporan. |

---

## 3. Arsitektur Teknis & Tech Stack

### 3.1 Stack Utama
- **Frontend & SSR Framework:** React 19, TanStack Start (`@tanstack/react-start`), TanStack Router (`@tanstack/react-router` — file-based routing), TanStack React Query (`@tanstack/react-query`), Nitro (`3.0.260603-beta`).
- **Styling & UI:** Tailwind CSS v4 (`@tailwindcss/vite`, OKLCH color tokens pada `src/styles.css`), `lucide-react`, `sonner` (toast notifications), `embla-carousel-react` (carousel galeri), komponen UI berbasis Radix UI (`src/components/ui/*`), font `Plus Jakarta Sans`.
- **Backend & Server Entry:** Node.js + Express (`express`, `cors`) yang dijembatani melalui `handleFetchApi` di `src/server.ts` sehingga semua rute `/api/*` berjalan menyatu dalam server SSR Nitro/Vite.
- **Database & Storage:**
  1. **Database CMS & Operasional (`DATABASE_URL`):** PostgreSQL (`pg`) untuk tabel `cms_content`, `shipments`, `data_sources`, `app_settings`, `package_cache`, `audit_logs`, dan `admin_users`, dengan **fallback otomatis** ke penyimpanan file persisten lokal `data/cms-data.json` dan `data/ops-store.json` jika PostgreSQL belum aktif.
  2. **Database Pelacakan Publik (`TRACKING_DATABASE_URL`):** PostgreSQL read-only terpisah (`-c default_transaction_read_only=on`, max 5 koneksi) yang membaca tabel `packages` (saat ini merujuk ke database `JASTIPNEW`). Tidak pernah dimodifikasi oleh aplikasi.
  3. **Unified Package Layer (`src/server/package-service.ts`):** Satu lapisan normalisasi (`NormalizedPackage`) dan resolusi status yang digunakan bersama oleh **Pencarian Admin**, **Filter/Export Paket**, maupun **Tracking Publik (`/api/public/track`)**. Menggabungkan data dari `TRACKING_DATABASE_URL` (`packages`), `package_cache` (hasil sinkronisasi sumber data mandiri), serta Google Sheets/Apps Script legacy (`src/server/google-sheets.ts`, cache 30 detik).
- **PDF Engine:** `jspdf` + `jspdf-autotable` (client-side via `src/lib/pdf-export.ts`) untuk menghasilkan laporan A4 multi-halaman secara cepat untuk ratusan baris data tanpa beban binary Chromium di server.
- **Testing & Tooling:** TypeScript `5.8.3`, Vite `8.1.5`, Vitest `4.1.10`, JSDOM, ESLint, Prettier, `tsx`.

---

## 4. Fitur & Spesifikasi Halaman Publik

Seluruh halaman publik memakai tata letak global dari `src/routes/__root.tsx`:
- **SSR Loader (`getPublicCMSData`):** Data CMS diambil langsung dari server saat render awal (`Route.loader`), dengan daftar `shipments` CMS disanitasi (`shipments: []`) agar tidak bocor ke publik.
- **Komponen Global:**
  - `SiteHeader` (`src/components/site-header.tsx`): Sticky navbar dengan logo dinamis, menu navigasi (`Beranda`, `Layanan & Tarif`, `Lacak Paket`, `Kontak`), tombol CTA WhatsApp `Hubungi Admin`, serta drawer menu responsif untuk mobile. **Tidak menampilkan tombol CMS/Admin** di navbar.
  - `SiteFooter` (`src/components/site-footer.tsx`): Logo, tagline, deskripsi singkat, daftar menu navigasi publik, alamat gudang Manokwari, jam layanan, tombol `Hubungi Admin` (gradasi emas), copyright dinamis, dan rute kota.
  - `WhatsAppFloat` (`src/components/whatsapp-float.tsx`): Tombol mengambang di kanan bawah menuju `wa.me` dengan nomor dan pesan template dari CMS.

### 4.1 Halaman Beranda (`/`) — `src/routes/index.tsx`
1. **SEO & Structured Data:** Meta tag OpenGraph, Twitter card, canonical URL, dan `<script type="application/ld+json">` (`Organization` & `WebSite` schema.org).
2. **Hero Banner:** Gambar latar penuh (`home.heroImage` fallback `src/assets/hero.jpg`) dengan overlay merah tua gradasi, badge rute (`Jakarta • Surabaya • Makassar → Manokwari`), judul 3 bagian (prefix, highlight teks gradasi emas, suffix), deskripsi, 2 tombol CTA (`Lacak Paket Saya` ke `/lacak` dan `Hubungi Admin` via WhatsApp), 3 poin kepercayaan (`Paket ditangani dengan aman`, `Pilihan layanan beragam`, `Status mudah dilacak`), dan 3 kotak angka statistik hero.
3. **Carousel Informasi Terbaru (Jadwal Kapal & Pengiriman):** Tampil otomatis jika `home.gallerySlides` memiliki minimal 1 slide bergambar. Menggunakan Embla Carousel dengan judul dan deskripsi opsional per slide (maksimal 6 slide di CMS).
4. **Layanan Kami:** Grid kartu untuk seluruh layanan pada CMS (`services`), menampilkan foto/ilustrasi layanan (atau panel gradien fallback + ikon), nama layanan, rute, tagline, harga mulai dari (`formatRupiah`), dan link langsung ke anchor layanan terkait di `/layanan#<id>`.
5. **Cara Kerja:** 3 langkah pengiriman (`01 Kirim & Registrasi`, `02 Proses & Barcode`, `03 Tiba di Manokwari`).
6. **Keunggulan (Kenapa Kami):** 4 kartu keunggulan dengan ikon (`ShieldCheck`, `Wallet`, `ScanBarcode`, `Headset`).
7. **Jangkauan Kiriman:** Banner gambar pelabuhan (`home.portImage` fallback `src/assets/port.jpg`) dengan daftar kota asal (`Jakarta`, `Surabaya`, `Makassar`) menuju `Manokwari` dan jam layanan.
8. **Banner CTA Bawah:** Ajakan melacak paket dengan tombol ke `/lacak`.

### 4.2 Halaman Layanan & Tarif (`/layanan`) — `src/routes/layanan.tsx`
1. **Header Halaman:** Badge, judul, deskripsi, serta tombol anchor jump ke masing-masing layanan.
2. **Daftar Kartu Layanan Lengkap:**
   Setiap layanan menampilkan foto banner opsional (`service.image`), ikon kategori (`hemat`, `pesawat`, `kargo`, `pelni`), nama, rute, badge opsi (`1 Paket`, `Grup Paket`, `Tanpa minimum`, `Barcode per paket`), tagline, **tabel tarif** (bisa 1 atau multi-tabel seperti rute Jakarta vs Surabaya pada Pelni), highlights/keunggulan, catatan tambahan, harga mulai dari, tombol `Tanya layanan ini` (WhatsApp dengan pesan otomatis berisi nama & rute layanan), dan tombol `Lacak paket`.
3. **Data Layanan Default (`src/lib/services.ts`):**
   - **Jastip Hemat** (`Surabaya → Manokwari`): Flat Rp 10.000/kg.
   - **Jastip Pesawat** (`Jakarta → Manokwari`): Bracket berat bertingkat mulai 1–200 gram (Rp 15.800) hingga 10 kg (Rp 770.000).
   - **Jastip Kargo** (`Jakarta / Surabaya → Manokwari`): Flat Rp 7.000 per M³ / Ton, tanpa minimum, barcode per paket.
   - **Jastip Pelni** (`Jakarta / Surabaya → Manokwari`): Tarif berjenjang per kg (2 tabel terpisah: Jakarta mulai Rp 20.000–17.000/kg dan Surabaya mulai Rp 18.000–15.500/kg).
4. **Banner Konsultasi Bawah:** Ajakan konsultasi langsung ke WhatsApp Admin.

### 4.3 Halaman Lacak Paket (`/lacak`) — `src/routes/lacak.tsx`
*Catatan: Seluruh data dummy/demo resi telah dihapus dari halaman publik (`shipments: []`); pelacakan sepenuhnya memanggil endpoint real-time backend `POST /api/public/track`.*
1. **Form Pelacakan:**
   - Tab pemilihan metode pencarian: **Cari Nama** (`searchBy: "name"`) atau **Cari Resi** (`searchBy: "resi"`).
   - Validasi input wajib diisi + state loading (`Mencari Paket...`) + pesan error informatif jika tidak ditemukan (404) atau layanan tidak tersedia (503).
2. **Hasil Pencarian Berdasarkan Nama (`NameSearchResults`):**
   - Menampilkan jumlah total paket yang cocok.
   - **Filter Status Interaktif:** `Semua Paket`, `Bisa Diambil`, `Sudah Diambil`, `Dalam Perjalanan`.
   - Daftar kartu hasil per resi.
3. **Hasil Pencarian Berdasarkan Resi (`ResiSearchResult`):**
   - Header kartu dengan jenis layanan, nomor resi (monospace), dan `StatusBadge` berwarna:
     - *Sudah Diambil* (amber)
     - *Bisa Diambil* (emerald/hijau)
     - *Dalam Perjalanan* (biru)
4. **Aturan Privasi & Tampilan Data Paket:**
   - **Jika Paket Masih Dalam Perjalanan (`arrivedAtDestination === false`):**
     - Menampilkan lokasi terakhir (`Gudang Jastip / Dalam Perjalanan ke Manokwari`), tanggal paket tiba di gudang asal, jenis layanan, dan notice bahwa berat & ongkir baru tampil setelah paket tiba & diverifikasi di gudang Manokwari.
     - Data sensitif (`customerName`, `realWeight`, `volumeWeight`, `billableWeight`, `totalShipping`) **disensor/redacted (`null`)** di sisi server.
   - **Jika Paket Sudah Tiba di Manokwari / Sudah Diambil (`arrivedAtDestination === true`):**
     - Menampilkan detail lengkap: Nama Konsumen, Jenis Jastip, Berat Real / Berat Volume (`Kg`), Ongkir (`IDR`), serta status pembayaran (`Sudah Dibayar` jika `pickedUp`, selain itu `Belum Dibayar`).
   - Tersedia tautan `Hubungi Admin` menuju `/kontak`.

### 4.4 Halaman Kontak (`/kontak`) — `src/routes/kontak.tsx`
1. **Header Halaman:** Badge, judul, dan deskripsi kontak.
2. **3 Kartu Informasi Utama:**
   - **Alamat Gudang:** Opsional menampilkan foto fisik gudang (`kontakPage.warehouseImage`), judul kartu, dan alamat lengkap (`Jln. Merpati SP 4 JlR 8 (Depan SMKN 4), Manokwari, Papua Barat`).
   - **Jam Layanan:** Jadwal operasional dari CMS (`Senin – Sabtu, 08.00 – 20.00 WIT`).
   - **WhatsApp Admin:** Menampilkan nomor WhatsApp terformat dan tombol CTA chat langsung.
3. **2 Kotak Informasi Bawah:** Informasi pengelolaan data oleh admin & ajakan cepat melacak resi di `/lacak`.

---

## 5. Fitur & Spesifikasi Dashboard Admin (`/admin`)

### 5.1 Halaman Login Dashboard (`AdminLoginView`)
- **Layout:** Full-width dan full-height **split-screen 50:50** (`flex h-screen w-screen overflow-hidden`) tanpa dibungkus floating card.
  - **Sisi Kiri (Desktop):** Panel visual brand merah gradasi dengan latar `hero.jpg`, logo, highlight fitur Dashboard Admin, dan indikator `.env Session Auth`.
  - **Sisi Kanan:** Header navigasi kembali ke website utama, indikator koneksi aman, judul **"Login Dashboard"**, serta form input **Email Admin** dan **Kata Sandi** (dengan toggle tampilkan/sembunyikan password).
- **Autentikasi:** Token disimpan di `localStorage` (`jastip_anggun_auth_token` & `jastip_anggun_auth_user`) dan divalidasi saat mount melalui `GET /api/auth/me`.

### 5.2 Tata Letak & Kontrol Global Dashboard
- **Header Atas:** Nama `Dashboard Admin`, badge role aktif (`OWNER` / `ADMIN`), badge `Editor Realtime`, indikator status database (`PostgreSQL Aktif` / `Storage Aktif`), indikator `Perubahan belum disimpan`, kontrol Preview/Simpan (pada tab CMS), info email user aktif, tombol **Keluar (Logout)**, dan tautan **Website** (tab baru).
- **Sidebar Navigasi (12 Tab — 10 untuk `ADMIN`, 12 untuk `OWNER`):**
  1. `Ringkasan Dashboard` (`overview`)
  2. `Cari Paket` (`package-search`) — Operasional admin
  3. `Daftar & Export Paket` (`package-export`) — Operasional admin & PDF
  4. `Pengaturan Sumber Data` (`data-sources`) — **Khusus OWNER**
  5. `Riwayat Perubahan` (`audit-logs`) — **Khusus OWNER**
  6. `Halaman Beranda (/)` (`home`)
  7. `Halaman Layanan (/layanan)` (`services`)
  8. `Halaman Lacak (/lacak)` (`lacak`)
  9. `Halaman Kontak (/kontak)` (`contact`)
  10. `Galeri & Gambar` (`media`)
  11. `Header, Footer & Brand` (`global`)
  12. `Live Preview Penuh` (`preview`)
- **Live Preview Real-Time:**
  - Tersedia dalam mode **Split View** (sisi kanan saat mengedit form) maupun **Full Preview**.
  - **Preview Toolbar:** Pengalih halaman publik (`/`, `/layanan`, `/lacak`, `/kontak`) dan simulasi ukuran perangkat (**Desktop** full width, **Tablet** 768px, **Mobile** 390px) yang langsung merender komponen halaman publik (`HomePageView`, `LayananPageView`, `LacakPageView`, `KontakPageView`) menggunakan `draftData`.
- **Sistem Penyimpanan Perubahan:**
  - `FloatingSaveBar` (`src/components/admin/save-bars.tsx`): Bar melayang di bagian bawah layar menampilkan status perubahan, tombol **Batal**, tombol **Simpan Perubahan Sekarang**, serta waktu simpan terakhir (`lastSavedAt`).
  - `TabSaveFooter`: Panel tombol simpan di bagian bawah setiap tab editor.
  - **Keyboard Shortcut:** `Ctrl + S` / `Cmd + S` untuk langsung menyimpan ke server.

### 5.3 Rincian Kemampuan Edit Per Tab
1. **Ringkasan Dashboard:** Statistik jumlah layanan, jumlah resi CMS, status engine database, serta kartu shortcut menuju semua editor halaman.
2. **Halaman Beranda (`home`):**
   - Hero: Badge rute, judul (awalan, highlight emas, akhiran), deskripsi, dan 3 kotak angka & label statistik.
   - **Galeri Informasi Terbaru (`gallerySlides`):** Tambah (maks 6), edit judul, deskripsi, upload/ganti foto, hapus slide.
   - Cara Kerja (3 langkah), Keunggulan (4 kartu), Gambar Hero & Gambar Pelabuhan, serta Banner CTA bawah.
3. **Halaman Layanan & Tarif (`services`):**
   - Header halaman (badge, judul, deskripsi) & Banner konsultasi bawah.
   - **Manajemen Layanan:** Tambah layanan baru, pilih layanan, hapus layanan, edit nama, rute, harga mulai dari, satuan, mode tarif, tagline, foto armada (`ImageUploaderControl`), serta **edit baris tabel tarif** (tambah baris harga, edit label/harga, hapus baris).
4. **Halaman Lacak Paket (`lacak`):**
   - Edit teks header (badge, judul, deskripsi), teks box disclaimer, judul & pesan kondisi kosong.
   - Manajemen resi internal CMS (tambah resi baru, edit resi, ubah tahap `diterima` / `perjalanan` / `tiba`, tanggal update, ongkir, berat, dan hapus resi).
5. **Halaman Kontak (`contact`):**
   - Edit teks header, judul 3 kartu utama (Gudang, Jam Layanan, WA), 2 kotak informasi bawah, dan foto gudang Manokwari.
6. **Galeri & Manajemen Gambar (`media` — `MediaCMSPanel`):**
   - Pusat pengelolaan seluruh aset gambar: Hero Banner, Gambar Pelabuhan, Logo Resmi, Foto Gudang Manokwari, serta foto masing-masing armada layanan.
   - Komponen `ImageUploaderControl` mendukung:
     1. **Upload file lokal** (PNG, JPG, WebP, SVG) dengan kompresi otomatis berbasis HTML5 Canvas (`readFileAsCompressedDataUrl` maks 1400×1000 px, kualitas 0.82) menjadi Data URL.
     2. **Input URL gambar langsung**.
     3. **Pemilihan dari 8 foto preset logistik** (`PRESET_LOGISTICS_IMAGES` di `src/lib/cms-images.ts`).
     4. **Reset ke gambar default**.
7. **Header, Footer & Brand (`global`):**
   - Nama brand, tagline utama, rute kota, nomor WhatsApp admin, jam layanan, alamat gudang, template pesan WhatsApp otomatis, teks hak cipta footer, dan logo resmi website.

### 5.4 Fitur Operasional Admin & Owner (v1.1)
1. **Cari Paket (`package-search` — `PackageSearchPanel`):**
   - Pencarian cepat berdasarkan nomor resi dengan debounce + tombol Enter, menampilkan indikator **Terakhir sinkron** dan status database tracking.
   - Menampilkan **data lengkap tanpa sensor**: nomor resi, nama pelanggan, jenis layanan, tanggal paket tiba/diterima di gudang, lokasi gudang (`Jakarta` / `Surabaya` / `Manokwari`), status kanonik (`Sudah Diterima di Gudang`, `Dalam Perjalanan`, `Tiba di Manokwari`, `Sudah Diambil`, `Belum Diambil`), berat, nominal ongkir/harga internal, informasi tambahan, dan sumber data.
   - **Dukungan Resi Ambigu:** Jika satu nomor resi cocok dengan lebih dari satu pelanggan, seluruh kandidat ditampilkan agar admin dapat memverifikasi secara akurat (tidak dibuang diam-diam).
   - **Rentang Pencarian:** Menghormati jendela pencarian default (3 bulan terakhir) dengan hint di UI dan tombol **"Perluas pencarian ke semua data (sekali ini)"** jika dibutuhkan.
2. **Daftar & Export Paket (`package-export` — `PackageExportPanel`):**
   - Filter berdasarkan layanan, rentang tanggal tiba di gudang, lokasi gudang, status paket, dan kata kunci opsional, dengan opsi perluasan riwayat.
   - Tabel hasil dengan paginasi rapi dan ringkasan jumlah paket.
   - **Pemilih Kolom PDF + Preferensi:** Checkbox kolom ekspor (`Nama Pelanggan`, `Nomor Resi`, `Tanggal Tiba di Gudang`, `Jenis Layanan`, `Berat Paket`, `Status Paket`, `Lokasi Gudang`, `Informasi Tambahan`), tombol `Pilih Semua` & `Kosongkan`, penyimpanan preferensi otomatis di `localStorage`.
   - **Proteksi Kolom Internal:** Kolom nominal ongkir/pembayaran berada di bagian terpisah berlabel **"Internal — jangan dibagikan"**, nonaktif secara default, dan memerlukan dialog konfirmasi sebelum dimasukkan ke PDF.
   - **Spesifikasi PDF (`src/lib/pdf-export.ts`):** Kertas A4, judul besar **JASTIP ANGGUN JAYA** + logo CMS (jika berupa URL/data URI aman), metadata layanan & periode tanggal, nomor urut otomatis, header berulang di setiap halaman, zebra row, total paket, tanggal & jam cetak zona **WIT (`Asia/Jayapura`)**, orientasi otomatis (`Portrait` untuk `<= 5` kolom, `Landscape` untuk `>= 6` kolom, dapat di-override manual), footer `Halaman X dari Y`, serta nama file otomatis (mis. `Jastip-Pelni_2026-11-05_sd_2026-11-06.pdf`). Setiap ekspor PDF dicatat ke `audit_logs`.
3. **Pengaturan Sumber Data (`data-sources` — Khusus `OWNER`, `DataSourcesPanel`):**
   - **Pengaturan Global:** Tanggal Mulai Sinkronisasi global (`syncStartDate`, default `2026-09-01` untuk melewati paket lama sebelum September 2026), Rentang Pencarian (`searchWindowMonths`, default `3` bulan), dan saklar `applySearchWindowToPublic` (default nonaktif agar perilaku publik tidak berubah kecuali diaktifkan Owner).
   - **CRUD Sumber Data Mandiri:** Tambah, ubah, aktif/nonaktifkan, dan arsipkan (soft-delete) sumber data untuk layanan spesifik (`Google Sheets CSV Publik`, `Google Sheets API v4`, `Google Apps Script`, `Google Drive Link`) lengkap dengan ID/URL, GID/Tab, **Column Mapping** dinamis ke `NormalizedPackage`, serta token/credential opsional per sumber (disimpan terenkripsi AES-256-GCM dan selalu dimasker di respons API).
   - **Tes Koneksi & Sinkronisasi:** Memvalidasi URL (proteksi SSRF domain Google), memeriksa keberadaan kolom wajib, menampilkan contoh baris, dan menarik data ke `package_cache` dengan ringkasan (dibaca, valid, dilewati sebelum tanggal mulai, error) serta waktu sinkron terakhir.
4. **Riwayat Perubahan (`audit-logs` — Khusus `OWNER`, `AuditLogsPanel`):**
   - Menampilkan catatan audit immutable untuk login, perubahan pengaturan, CRUD sumber data, tes koneksi, sinkronisasi data, dan ekspor PDF lengkap dengan aktor, role, target, payload sebelum/sesudah yang dimasker, serta IP.

---

## 6. Spesifikasi API Backend (`src/server/api.ts`)

Seluruh endpoint tersedia melalui Express (`app`) maupun SSR fetch handler (`handleFetchApi`), dengan limit payload JSON `10mb`.

| Method & Endpoint | Autentikasi | Fungsi |
| :--- | :--- | :--- |
| `GET /api/health` | Publik | Mengecek kesiapan sistem (`ready`, `trackingDatabaseConnected`, `adminAuthConfigured`, `database` engine status). Mengembalikan HTTP `200` (atau `503` jika `?strict=1` dan DB CMS tidak aktif). |
| `POST /api/public/track` | Publik | Body `{ searchBy: "name" \| "resi", name?: string, resi?: string }`. Menggunakan `package-service.ts` terpadu sambil tetap menyensor data sensitif saat paket in-transit. |
| `POST /api/auth/login` | Publik | Memverifikasi `email` & `password` terhadap akun `.env` (`OWNER` + `ADMIN_USERS`) dan tabel `admin_users` (`scrypt`). Mengembalikan token HMAC-SHA256 berisi `role` berlaku 8 jam. |
| `GET /api/auth/me` | Bearer Token | Memvalidasi token dan mengembalikan `{ email, role }`. |
| `POST /api/auth/logout` | Publik | Endpoint konfirmasi logout (`{ success: true }`). |
| `GET /api/cms` | Publik / Admin | Mengambil seluruh konten CMS. Jika bukan admin terautentikasi, field `shipments` dikembalikan sebagai array kosong `[]`. |
| `PUT /api/cms` | Admin (`requireAdmin`) | Menyimpan seluruh objek `AppCMSData` ke PostgreSQL (`cms_content`) dan fallback `data/cms-data.json`. |
| `POST /api/cms/reset` | Admin (`requireAdmin`) | Mereset konten CMS kembali ke `DEFAULT_CMS_DATA`. |
| `GET /api/shipments` | Admin (`requireAdmin`) | Mengambil daftar `shipments` dari penyimpanan CMS. |
| `POST /api/shipments` | Admin (`requireAdmin`) | Menambah atau memperbarui data shipment berdasarkan nomor `resi`. |
| `PUT /api/shipments/:resi` | Admin (`requireAdmin`) | Memperbarui data shipment tertentu berdasarkan parameter `:resi`. |
| `DELETE /api/shipments/:resi` | Admin (`requireAdmin`) | Menghapus shipment tertentu berdasarkan parameter `:resi`. |
| `GET /api/admin/packages/search` | Admin (`requireAdmin`) | Mencari paket by `?resi=...` (unredacted, mendukung resi ambigu, menghormati `searchWindowMonths` kecuali `includeAllHistory=1`). |
| `GET /api/admin/packages` | Admin (`requireAdmin`) | Memfilter paket berdasarkan layanan, rentang tanggal tiba, gudang, status, dan halaman untuk tabel & PDF. |
| `POST /api/admin/packages/export-log` | Admin (`requireAdmin`) | Mencatat aktivitas ekspor PDF (filter, kolom, jumlah baris) ke tabel `audit_logs`. |
| `GET /api/admin/settings` | Owner (`requireOwner`) | Mengambil `syncStartDate`, `searchWindowMonths`, `applySearchWindowToPublic`, dan daftar user admin/role. |
| `PUT /api/admin/settings` | Owner (`requireOwner`) | Memperbarui pengaturan global sinkronisasi & rentang pencarian + mencatat audit log. |
| `GET /api/admin/data-sources` | Owner (`requireOwner`) | Mengambil seluruh sumber data (dengan token/credential ter-masking) termasuk yang diarsipkan (`?includeArchived=1`). |
| `POST /api/admin/data-sources` | Owner (`requireOwner`) | Membuat konfigurasi sumber data baru (validasi `zod` + validasi URL Google anti-SSRF + enkripsi token). |
| `PUT /api/admin/data-sources/:id` | Owner (`requireOwner`) | Mengubah konfigurasi/link/mapping kolom atau status aktif sumber data tanpa ubah kode. |
| `DELETE /api/admin/data-sources/:id` | Owner (`requireOwner`) | Mengarsipkan sumber data (*soft-delete*). |
| `POST /api/admin/data-sources/:id/test` | Owner (`requireOwner`) | Menjalankan **Tes Koneksi** sumber data (rate-limited, cek header/kolom wajib & contoh baris). |
| `POST /api/admin/data-sources/:id/sync` | Owner (`requireOwner`) | Menarik data dari sumber ke `package_cache` dengan filter `syncStartDate`, menghasilkan ringkasan sinkronisasi. |
| `GET /api/admin/audit-logs` | Owner (`requireOwner`) | Mengambil riwayat perubahan (`audit_logs`) terbaru. |

---

## 7. Skema Database & Logika Pelacakan (`src/server/db.ts` & `db-push.ts`)

### 7.1 Database CMS & Operasional (`DATABASE_URL`)
Dijalankan dan disinkronkan melalui `npm run db:push` (`src/server/db-push.ts`, memanggil `ensureOpsSchema`):
1. **Tabel `cms_content`:** `id VARCHAR(64) PRIMARY KEY` (`'main'`), `data JSONB NOT NULL`, `updated_at TIMESTAMP`.
2. **Tabel `shipments`:** `resi VARCHAR(64) PRIMARY KEY`, `name`, `service`, `route`, `weight`, `price`, `status`, `stage`, `updated`, `timeline JSONB`.
3. **Tabel `app_settings`:** Pengaturan global operasional (`sync_start_date`, `search_window_months`, `apply_search_window_to_public`, `updated_at`, `updated_by`).
4. **Tabel `data_sources`:** Konfigurasi sumber data mandiri (`id`, `name`, `service_type`, `warehouse_location`, `source_type`, `url_or_id`, `sheet_gid`, `column_mapping JSONB`, `sync_start_date`, `notes`, `is_active`, `is_archived`, `encrypted_token`, `token_hint`, statistik sinkronisasi terakhir).
5. **Tabel `package_cache`:** Salinan paket ternormalisasi (`NormalizedPackage`) hasil sinkronisasi dari sumber data eksternal (`cache_key`, `source_id`, `resi`, `customer_name`, `service_type`, `warehouse_location`, `warehouse_arrival_date`, `status`, `weight`, `price`, `notes`, `source_name`, `synced_at`). **Menjaga sumber asli dan tabel `packages` tetap read-only.**
6. **Tabel `audit_logs`:** Catatan audit (`id`, `created_at`, `actor_email`, `actor_role`, `action`, `target`, `before_json`, `after_json`, `ip_address`).
7. **Tabel `admin_users`:** Opsional akun tambahan dengan `password_hash` berbasis `scrypt` dan `role` (`OWNER` / `ADMIN`).

*Catatan:* Jika koneksi PostgreSQL gagal/tidak aktif, aplikasi otomatis membaca dan menulis ke `data/cms-data.json` dan `data/ops-store.json`.

### 7.2 Database Pelacakan Publik (`TRACKING_DATABASE_URL`)
- Mengakses tabel `packages` dalam mode transaksi read-only (`default_transaction_read_only=on`).
- Menggunakan konversi `to_jsonb(packages)` agar tahan terhadap variasi penamaan kolom (misal: `customer_name` / `nama_konsumen` / `nama_pelanggan` / `nama`; `resi_number` / `barcode_number` / `no_resi` / `awb`; `total_ongkir` / `total_shipping` / `ongkir`, dll.).
- **Aturan Pencarian & Agregasi:**
  - Pencarian nama bersifat **exact match** case-insensitive (`LOWER(BTRIM(...)) = LOWER(BTRIM($1))`, tanpa `ILIKE`).
  - Baris paket dikelompokkan berdasarkan `(resi_key, customer_key)`.
  - Jika suatu resi ditemukan di lebih dari 1 pelanggan berbeda (ambigu), hasil resi tunggal ditolak (`null`).
  - Status `pickedUp` aktif jika status pengambilan/pembayaran bernilai `SUDAH_DIAMBIL`, `SUDAH_DIBAYAR`, `SUDAH_DI_BAYAR`, `LUNAS`, atau `PAID`.
  - Status `arrivedAtDestination` aktif jika `status_verifikasi` / kedatangan bernilai `SUDAH_DIVERIFIKASI` atau `TIBA_DI_MANOKWARI`, atau jika `pickedUp` sudah bernilai true.

### 7.3 Integrasi Google Sheets / Apps Script (`src/server/google-sheets.ts`)
Digunakan sebagai sumber pelacakan **paket yang sedang dalam perjalanan (in-transit)** apabila nomor resi atau nama belum tercatat di database Manokwari (`JASTIPNEW`):
- Mendukung 3 mode konfigurasi:
  1. **Google Apps Script Web App** (`GOOGLE_APPS_SCRIPT_URL` + `GOOGLE_APPS_SCRIPT_TOKEN`) — mendukung pencarian berdasarkan resi maupun nama konsumen exact-match lintas beberapa spreadsheet (`scripts/google-apps-script.gs`).
  2. **Google Sheets API v4 Private Sheet** (`GOOGLE_SERVICE_ACCOUNT_EMAIL` + `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY`) — autentikasi JWT RS256 OAuth2 read-only.
  3. **Public Google Sheet CSV Export** (`GOOGLE_SHEETS_ID` + `GOOGLE_SHEETS_GID`).
- Hasil dari Google Sheets di-cache di memori selama 30 detik (`SHEET_CACHE_TTL_MS = 30_000`) dan selalu dikembalikan dengan status `"Dalam Perjalanan"` serta data berat/ongkir disembunyikan (`null`).

---

## 8. Keamanan, RBAC & Autentikasi

- **Multi-Role RBAC (`OWNER` vs `ADMIN`):**
  - Akun utama `.env` (`ADMIN_EMAIL` / `ADMIN_PASSWORD`) otomatis menjadi `OWNER`.
  - Akun tambahan `ADMIN` dapat didaftarkan melalui `ADMIN_USERS` di `.env` (`email:password:ROLE` atau hash `scrypt:...`) maupun tabel `admin_users`.
  - Token sesi HMAC-SHA256 (`SESSION_SECRET` min 32 karakter, masa berlaku 8 jam) menyertakan payload `role` dan diverifikasi dengan `timingSafeEqual`.
  - Middleware `requireAdmin` mengizinkan `ADMIN` & `OWNER`; middleware `requireOwner` secara tegas menolak `ADMIN` dengan HTTP `403 Forbidden` di sisi server.
- **Keamanan Sumber Data & Operasional:**
  - **Validasi URL Anti-SSRF (`validateGoogleDataSourceUrl`):** Hanya mengizinkan protokol `https://` pada domain resmi Google (`docs.google.com`, `sheets.googleapis.com`, `script.google.com`, `script.googleusercontent.com`, `drive.google.com`); menolak `localhost`, `127.0.0.1`, IP privat (`10.x`, `172.16-31.x`, `192.168.x`), serta metadata cloud.
  - **Enkripsi & Masking Token:** Credential/token per sumber dienkripsi memakai AES-256-GCM (`DATA_SOURCE_ENCRYPTION_KEY` atau derivasi `SESSION_SECRET`) dan tidak pernah dikembalikan dalam bentuk plaintext ke klien maupun audit log.
  - **Rate Limiting & Validasi Input:** Endpoint tes koneksi & sinkronisasi dibatasi frekuensinya per user; seluruh body request divalidasi dengan `zod`.
  - **Perlindungan Data Publik & Read-Only DB:** Data sensitif paket tetap disensor untuk paket in-transit pada tracking publik; database pelacakan publik dipisahkan dan berjalan strictly `default_transaction_read_only=on` dengan parameterized queries (`$1`).

---

## 9. Konfigurasi Environment, Scripts & Deployment

### 9.1 Variabel Environment (`.env` & `.env.example`)
| Variabel | Kegunaan |
| :--- | :--- |
| `DATABASE_URL` | URL koneksi PostgreSQL untuk database CMS & operasional. |
| `TRACKING_DATABASE_URL` | URL koneksi PostgreSQL read-only untuk database paket (`packages`). |
| `ADMIN_EMAIL` | Email login `OWNER` utama Dashboard Admin. |
| `ADMIN_PASSWORD` | Kata sandi login `OWNER` (minimal 10 karakter). |
| `ADMIN_USERS` | *(Opsional)* Daftar akun staf tambahan dipisah `;` dengan format `email:passwordOrScryptHash:ADMIN`. |
| `SESSION_SECRET` | Secret key HMAC-SHA256 untuk penandatanganan token sesi (minimal 32 karakter). |
| `DATA_SOURCE_ENCRYPTION_KEY` | *(Opsional)* Kunci enkripsi AES-256-GCM untuk token per sumber data (fallback derivasi `SESSION_SECRET`). |
| `GOOGLE_SHEETS_ID` / `GOOGLE_SHEETS_GID` | *(Opsional)* ID & GID tab Google Sheets sumber resi asal bawaan `.env`. |
| `GOOGLE_SERVICE_ACCOUNT_EMAIL` / `_PRIVATE_KEY` | *(Opsional)* Kredensial Service Account untuk membaca Google Sheet privat. |
| `GOOGLE_APPS_SCRIPT_URL` / `_TOKEN` | *(Opsional)* Endpoint Apps Script Web App dan token otorisasi pelacakan. |

### 9.2 NPM Scripts (`package.json`)
- `npm run dev` — Menjalankan dev server Vite (`--host 0.0.0.0 --port 3001`).
- `npm run build` — Build produksi aplikasi web/SSR.
- `npm run build:node` — Build produksi dengan konfigurasi Node (`vite.node.config.ts`).
- `npm run start` — Menjalankan server produksi melalui `node scripts/start-server.mjs` (`.output/server/index.mjs`, default host `0.0.0.0`, port `3001`).
- `npm run db:push` — Membuat tabel `cms_content` & `shipments` di PostgreSQL dan melakukan seeding awal CMS.
- `npm run test` — Menjalankan seluruh unit/integration test dengan Vitest.
- `npm run lint` — Pemeriksaan kode dengan ESLint.
- `npm run format` — Pemformatan kode dengan Prettier.

### 9.3 Konfigurasi Produksi (`ecosystem.config.cjs` & `public/`)
- **PM2 (`ecosystem.config.cjs`):** Menjalankan aplikasi `company` dari `.output/server/index.mjs` pada `127.0.0.1:3001` dengan `NODE_ENV=production`.
- **Aset & SEO Statis (`public/`):** `logo.png`, `robots.txt`, `sitemap.xml`, dan file verifikasi Google Search Console `google4dfae9546e319b9f.html`.

---

## 10. Pengujian Otomatis (`src/test/`)

Terdapat 5 suite pengujian otomatis berbasis Vitest:
1. `src/test/app-routing.test.tsx`: Memastikan route root `/` cocok dengan tree TanStack Router dan tidak fallback ke not found.
2. `src/test/cms-context.test.tsx`: Memastikan data CMS yang di-render dari server (`initialData`) diprioritaskan dibanding cache lama di `localStorage`.
3. `src/test/public-tracking.test.ts`: Menguji logika resolusi rute layanan, pencarian paket by nama & resi, redaksi data saat *in-transit*, penandaan otomatis tiba jika sudah diambil, penolakan resi ambigu lintas konsumen, serta fallback pencarian ke Google Sheets.
4. `src/test/google-sheets.test.ts`: Menguji parsing CSV (termasuk BOM, sel multiline, multi-header), autentikasi JWT RS256 Service Account, serta lookup resi dan nama konsumen via Google Apps Script.
5. `src/test/operational-features.test.ts`: Menguji normalisasi `NormalizedPackage`, aturan `syncStartDate` (skip data sebelum September 2026), jendela `searchWindowMonths`, dukungan kandidat resi ambigu di pencarian admin, penolakan `403` untuk `ADMIN` pada endpoint `OWNER`, validasi URL anti-SSRF, masking token rahasia pada audit log, pengecualian default kolom internal PDF, dan penentuan orientasi A4 otomatis.

---

## 11. Struktur Direktori Utama

```text
/
├── .env / .env.example          # Konfigurasi environment database, auth admin, & Google Sheets
├── ecosystem.config.cjs         # Konfigurasi PM2 produksi
├── package.json                 # Dependensi & npm scripts
├── public/                      # Aset publik statis (logo.png, robots.txt, sitemap.xml, verifikasi Google)
├── scripts/
│   ├── google-apps-script.gs    # Script Google Apps Script untuk lookup resi & nama konsumen
│   └── start-server.mjs         # Entry point server produksi Nitro
├── data/
│   ├── cms-data.json            # Persistent storage lokal fallback untuk CMS
│   └── ops-store.json           # Persistent storage lokal fallback untuk sumber data, cache paket, & audit log
└── src/
    ├── assets/                  # Gambar default (hero.jpg, port.jpg, logo.png.asset.json)
    ├── components/
    │   ├── admin/               # Panel dashboard (package-search, package-export, data-sources, audit-logs, media-cms, save-bars)
    │   ├── ui/                  # Komponen UI Shadcn / Radix
    │   ├── site-header.tsx      # Navbar publik
    │   ├── site-footer.tsx      # Footer publik
    │   └── whatsapp-float.tsx   # Tombol WhatsApp mengambang
    ├── lib/
    │   ├── auth-context.tsx     # State autentikasi admin, role OWNER/ADMIN, & token
    │   ├── cms-context.tsx      # State global CMS, draft, save, & preview
    │   ├── cms-defaults.ts      # Konten awal bawaan seluruh halaman
    │   ├── cms-images.ts        # Preset gambar logistik & utilitas kompresi upload gambar
    │   ├── cms-server.ts        # Server function loader data CMS publik
    │   ├── cms-types.ts         # Tipe data TypeScript seluruh struktur CMS
    │   ├── pdf-export.ts        # Generator laporan PDF A4 (jspdf + jspdf-autotable)
    │   ├── services.ts          # Data & tipe layanan pengiriman (Hemat, Pesawat, Kargo, Pelni)
    │   ├── site.ts              # Helper logo, URL, formatRupiah, & generator link WhatsApp
    │   └── tracking.ts          # Tipe data Shipment, NormalizedPackage, DataSource, & PublicTrackingResult
    ├── routes/
    │   ├── __root.tsx           # Root shell, head meta, providers, & kondisional header/footer
    │   ├── index.tsx            # Halaman Beranda (/)
    │   ├── layanan.tsx          # Halaman Layanan & Tarif (/layanan)
    │   ├── lacak.tsx            # Halaman Lacak Paket (/lacak)
    │   ├── kontak.tsx           # Halaman Kontak (/kontak)
    │   └── admin.tsx            # Halaman Login Split-Screen & Dashboard Admin/Owner (/admin)
    ├── server/
    │   ├── api.ts               # Express API & Web Fetch handler (/api/*) dengan RBAC requireAdmin/requireOwner
    │   ├── db.ts                # Koneksi PostgreSQL CMS & Read-Only Tracking + query terpadu
    │   ├── db-push.ts           # Script CLI npm run db:push untuk migrasi tabel CMS & operasional
    │   ├── google-sheets.ts     # Integrasi Google Sheets CSV, Service Account, & Apps Script
    │   ├── ops-store.ts         # Penyimpanan sumber data, cache sinkronisasi, pengaturan, & audit log
    │   ├── package-service.ts   # Layer terpadu normalisasi paket, filter, sinkronisasi, & tracking
    │   └── security.ts          # Enkripsi AES-256-GCM, hashing scrypt, SSRF check, & rate limiting
    ├── server.ts                # Entry server SSR TanStack Start + API dispatcher
    ├── styles.css               # Konfigurasi tema Tailwind CSS v4 & palet warna OKLCH
    └── test/                    # Unit & integration test suite (Vitest)
```
