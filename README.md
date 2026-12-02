# TechLab

Aplikasi praktikum berbasis **React Native, Expo, dan Firebase** untuk Aslab, Asprak, dan Praktikan. Cakupannya meliputi pengelolaan lab dan kelas, jadwal, presensi, izin, notifikasi, serta tagihan denda melalui Midtrans Sandbox.

Repository ini digunakan bersama dari awal pengembangan sampai proyek selesai.

## QR Attendance API

Presensi QR menggunakan Express API, verifikasi Firebase Authentication ID token, dan Cloud Firestore. Petunjuk kredensial server, akses dari HP, serta endpoint ada di [server/README.md](server/README.md). Jalankan dengan `npm run attendance:dev` dari root proyek.

## Ruang Lingkup Sprint 1

Sprint pertama berfokus pada mockup frontend interaktif dengan dua peran:

### Praktikan

- Melihat jadwal dan detail sesi.
- Melakukan presensi ketika sesi dibuka.
- Mendapatkan feedback keberhasilan presensi.
- Melihat riwayat kehadiran pribadi.

### Asisten

- Melihat jadwal dan detail sesi.
- Membuka dan menutup sesi praktikum.
- Melihat jumlah serta daftar peserta yang sudah dan belum hadir.
- Melihat waktu kehadiran praktikan.

## Batasan Sprint 1

- Seluruh identitas, jadwal, dan sesi menggunakan data dummy.
- Perubahan data dikelola menggunakan state selama aplikasi berjalan.
- Kedua peran menggunakan sumber state yang sama.
- Pergantian pengguna tidak menghapus perubahan data.
- Reload penuh mengembalikan data awal.
- Tidak menggunakan backend, API, database, atau sinkronisasi antarperangkat.
- Pengembangan dan build aplikasi menggunakan EAS, tanpa Expo Go.

## Teknologi

| Teknologi | Versi |
|---|---|
| React Native | 0.88.1 |
| Expo | ~58.0.26 |
| React | 19.3.0 |
| TypeScript | ~6.0.3 |
| Firebase JS SDK | ^13.3.0 |

## Persiapan Proyek

Setelah melakukan clone repository, buka terminal pada folder yang berisi `package.json`:

```bash
npm ci
```

Gunakan npm dan `package-lock.json` yang tersedia agar dependency seluruh anggota konsisten.

## Pengembangan dengan EAS

Profil `development`, `preview`, dan `production` tersedia di `eas.json`; semuanya menghasilkan APK Android. `development` adalah *development build* yang membutuhkan Metro saat dijalankan, sedangkan `preview` ditujukan untuk APK uji yang dapat dibuka tanpa Metro. Build yang terpasang di HP tidak otomatis mengikuti perubahan `main`: buat build baru dari commit yang ingin diuji. Pastikan akun Expo memiliki akses ke proyek EAS yang terhubung, serta periksa konfigurasi URL layanan yang diperlukan sebelum build. Push notification perlu diuji pada perangkat Android dengan konfigurasi native yang sesuai; tampilan web saja tidak memvalidasi penerimaan push.

## Software Requirements Specification — Sprint 1

SRS Sprint 1 adalah kebutuhan prototipe presensi berikut. Seluruh kebutuhan menggunakan data dummy dan state lokal, tanpa backend atau sinkronisasi antarperangkat.

| Kode SRS | Kebutuhan | Deskripsi dan Hasil yang Diharapkan |
|---|---|---|
| SRS-01 | Pemilihan peran | Pengguna dapat memilih peran Praktikan atau Asisten untuk mengakses tampilan yang sesuai. |
| SRS-02 | Pemilihan identitas | Pengguna dapat memilih identitas dummy sesuai peran. Tombol masuk hanya aktif setelah identitas dipilih. Nama dan peran aktif ditampilkan pada halaman utama. |
| SRS-03 | Pergantian pengguna | Pengguna dapat berganti peran atau identitas tanpa menghapus perubahan status sesi dan catatan presensi selama aplikasi berjalan. |
| SRS-04 | Navigasi sesuai peran | Praktikan dapat mengakses jadwal, detail sesi, dan riwayat pribadi. Asisten dapat mengakses jadwal, detail sesi, dan rekap. Navigasi kembali tidak mengubah data. |
| SRS-05 | Jadwal praktikan | Praktikan dapat melihat sesi yang diikutinya, meliputi nama praktikum, kelas, lab, tanggal, waktu, dan status sesi. |
| SRS-06 | Jadwal asisten | Asisten dapat melihat sesi yang ditanganinya, meliputi nama praktikum, kelas, lab, tanggal, waktu, dan status sesi. |
| SRS-07 | Detail sesi praktikan | Praktikan dapat melihat nama praktikum, pertemuan, kelas, lab, tanggal, waktu, status sesi, dan status presensi pribadinya. |
| SRS-08 | Detail sesi asisten | Asisten dapat melihat informasi lengkap sesi, ringkasan kehadiran, tombol pengelolaan sesuai status, dan akses menuju rekap. |
| SRS-09 | Pembukaan sesi | Asisten yang menangani sesi dapat mengubah status Belum Dibuka menjadi Dibuka setelah konfirmasi. Sesi yang dibuka dapat menerima presensi. |
| SRS-10 | Penutupan sesi | Asisten dapat mengubah status Dibuka menjadi Ditutup setelah konfirmasi. Presensi baru dinonaktifkan, sedangkan catatan sebelumnya tetap tersedia. |
| SRS-11 | Konfirmasi pengelolaan sesi | Pembukaan dan penutupan sesi menggunakan modal atau bottom sheet yang menampilkan informasi tindakan, tombol konfirmasi, dan tombol batal. Pembatalan tidak mengubah data. |
| SRS-12 | Pelaksanaan presensi | Praktikan terdaftar dapat melakukan presensi ketika sesi Dibuka dan dirinya belum tercatat hadir pada sesi tersebut. |
| SRS-13 | Konfirmasi presensi | Sebelum pencatatan, modal atau bottom sheet menampilkan identitas praktikan dan sesi. Kehadiran hanya dicatat setelah konfirmasi. Pembatalan tidak mencatat kehadiran. |
| SRS-14 | Feedback presensi | Presensi berhasil menampilkan pesan keberhasilan, status Sudah Presensi, dan waktu kehadiran tanpa refresh manual. |
| SRS-15 | Pencegahan presensi ganda | Setiap praktikan hanya memiliki satu catatan kehadiran pada satu sesi. Klik berulang, kunjungan ulang, atau pergantian pengguna tidak menghasilkan duplikasi. |
| SRS-16 | Kondisi tombol presensi | Tombol hanya aktif saat memenuhi syarat. Kondisi lainnya menampilkan Sesi Belum Dibuka, Sudah Presensi, atau Sesi Telah Ditutup dengan aksi nonaktif. |
| SRS-17 | Ringkasan kehadiran | Asisten dapat melihat jumlah seluruh peserta, peserta sudah hadir, dan peserta belum hadir. Total peserta harus sama dengan jumlah hadir ditambah belum hadir. |
| SRS-18 | Daftar kehadiran | Asisten dapat melihat nama, NIM, status kehadiran, dan waktu hadir peserta. Rekap tetap tersedia setelah sesi ditutup. |
| SRS-19 | Filter rekap | Asisten dapat memfilter daftar menjadi Semua, Sudah Hadir, dan Belum Hadir. Filter tidak mengubah data kehadiran. |
| SRS-20 | Riwayat pribadi | Praktikan dapat melihat catatan miliknya sendiri berupa nama sesi, tanggal, status kehadiran, dan waktu hadir jika tersedia. Catatan peserta lain tidak ditampilkan. |
| SRS-21 | Data dummy | Aplikasi menyediakan identitas kedua peran, jadwal, daftar peserta, sesi dengan tiga status, dan contoh catatan kehadiran secara lokal. |
| SRS-22 | State bersama | Kedua peran menggunakan satu sumber state. Perubahan status sesi dan presensi tetap konsisten ketika berganti pengguna dalam aplikasi yang sama. |
| SRS-23 | Kondisi kosong praktikan | Halaman menampilkan pesan yang sesuai ketika praktikan tidak memiliki jadwal atau catatan kehadiran, tanpa menyebabkan error. |
| SRS-24 | Kondisi kosong asisten | Halaman menampilkan pesan ketika asisten tidak memiliki jadwal, sesi tidak memiliki peserta, belum ada peserta hadir, atau filter tidak menghasilkan data. |
| SRS-25 | Validasi perubahan data | Operasi state memeriksa identitas aktif, peran, keterkaitan dengan sesi, status terbaru, dan duplikasi. Tindakan tidak valid ditolak tanpa mengubah data serta memberikan feedback yang jelas. |

### Aturan Status Sesi dan Kehadiran

| Bagian | Aturan |
|---|---|
| Urutan status sesi | Belum Dibuka → Dibuka → Ditutup. |
| Perubahan status | Dilakukan manual oleh asisten yang menangani sesi, bukan otomatis berdasarkan jam. |
| Sesi ditutup | Tidak dapat dibuka kembali pada Sprint 1. |
| Syarat presensi | Praktikan terdaftar, sesi Dibuka, dan belum memiliki catatan pada sesi tersebut. |
| Sudah memiliki catatan | Ditampilkan sebagai Hadir beserta waktu kehadiran, termasuk setelah sesi ditutup. |
| Belum memiliki catatan | Ditampilkan sebagai Belum Presensi selama sesi belum ditutup. |
| Tidak hadir | Setelah sesi ditutup, peserta tanpa catatan ditampilkan sebagai Tidak Hadir pada riwayat. |
| Waktu kehadiran | Menggunakan waktu perangkat saat presensi berhasil dicatat. |
| Pergantian pengguna | Mempertahankan perubahan data selama aplikasi berjalan. |
| Reload penuh | Mengembalikan data dummy ke kondisi awal. |

## Pembagian Tugas — Sprint 1

| Programmer | Tanggung Jawab | Kode SRS |
|---|---|---|
| Arga Yura Danendra | Fondasi aplikasi, pemilihan pengguna, navigasi, data dummy, shared state, dan validasi | SRS-01, SRS-02, SRS-03, SRS-04, SRS-15, SRS-21, SRS-22, SRS-25 |
| Muhammad Zaidaan Ardiyansyah | Jadwal, detail sesi, presensi, feedback, riwayat, dan kondisi kosong praktikan | SRS-05, SRS-07, SRS-12, SRS-13, SRS-14, SRS-16, SRS-20, SRS-23 |
| Muhammad Fahri | Jadwal, detail sesi, buka/tutup sesi, rekap, filter, dan kondisi kosong asisten | SRS-06, SRS-08, SRS-09, SRS-10, SRS-11, SRS-17, SRS-18, SRS-19, SRS-24 |

Arga menyediakan fondasi data dan fungsi bersama terlebih dahulu. Zaidaan dan Fahri menggunakan fondasi tersebut pada antarmuka masing-masing.

## Aturan Kolaborasi

- `main` digunakan untuk versi stabil yang telah diperiksa.
- `develop` digunakan untuk integrasi pekerjaan.
- Setiap programmer bekerja pada branch fitur masing-masing.
- Perubahan diajukan melalui pull request ke `develop`.
- Pull request mencantumkan kode SRS, ringkasan perubahan, hasil pengujian, dan kendala.
- PM minggu berjalan melakukan review dan merge bersama pemilik kode jika ada konflik.
- Setelah pengujian selesai, `develop` digabungkan ke `main`.

## Target Demonstrasi Sprint 1

1. Asisten membuka sesi.
2. Pengguna berganti menjadi praktikan.
3. Praktikan melakukan presensi satu kali.
4. Pengguna berganti menjadi asisten.
5. Asisten melihat rekap dan waktu kehadiran.
6. Asisten menutup sesi.
7. Praktikan tidak dapat melakukan presensi setelah sesi ditutup.

Informasi sesi dan kehadiran harus konsisten pada kedua peran.

## Software Requirements Specification — Sprint 2

Sprint 2 menambahkan kebutuhan Firebase & Authentication, Praktikum & Presensi, dan Permission & AI Integration. Daftar ini adalah kebutuhan baru Sprint 2; tidak menggantikan kebutuhan dan pembagian Sprint 1 di atas.

Rincian spesifikasi Sprint 2 terdapat di `docs/sprint-2/`.

| Kode SRS Sprint 2 | Kebutuhan | Owner |
|---|---|---|
| SRS-00 | Firebase Foundation | Nayla Husna |
| SRS-01 | User Registration | Nayla Husna |
| SRS-02 | User Login | Nayla Husna |
| SRS-03 | User Logout | Nayla Husna |
| SRS-04 | Role-Based Access Control | Nayla Husna |
| SRS-05 | User Profile Management | Nayla Husna |
| SRS-06 | Class Management | Zaidan Ardiyansyah |
| SRS-07 | Participant Management | Zaidan Ardiyansyah |
| SRS-08 | Schedule Management | Zaidan Ardiyansyah |
| SRS-09 | Practicum Session Management | Zaidan Ardiyansyah |
| SRS-10 | Practicum Attendance | Zaidan Ardiyansyah |
| SRS-11 | Attendance Recapitulation | Zaidan Ardiyansyah |
| SRS-12 | Real-Time Attendance Synchronization | Zaidan Ardiyansyah |
| SRS-13 | Permission Submission | Arga Yura Danendra |
| SRS-14 | AI-Based Permission Classification | Arga Yura Danendra |
| SRS-15 | Permission Management | Arga Yura Danendra |
| SRS-16 | Permission Approval and Rejection | Arga Yura Danendra |
| SRS-17 | Permission Status Monitoring | Arga Yura Danendra |

### Pembagian Programmer — Sprint 2

1. **Nayla Husna — Firebase Foundation & Authentication:** SRS-00 sampai SRS-05.
2. **Zaidan Ardiyansyah — Praktikum & Presensi:** SRS-06 sampai SRS-12.
3. **Arga Yura Danendra — Permission & AI Integration:** SRS-13 sampai SRS-17.

### Catatan Integrasi Sprint 2

- Nomor SRS Sprint 2 memiliki arti berbeda dari nomor yang sama pada tabel Sprint 1; gunakan label sprint atau folder `docs/sprint-2/` saat merujuknya.
- Kriteria, implementasi, dan pengujian setiap kebutuhan Sprint 2 dicatat pada dokumen masing-masing.
- Perubahan lintas owner dikoordinasikan bersama sebelum diintegrasikan.

## Software Requirements Specification — Sprint 3

Sprint 3 (**Location-Based Attendance, Maps, and Push Notification**) mengembangkan aplikasi dari Sprint 1 dan Sprint 2 dengan memanfaatkan lokasi perangkat (*geolocation*), peta interaktif (*Maps*) persebaran laboratorium Informatika beserta aktivitas praktikumnya, serta *push notification* untuk peristiwa penting aplikasi. Daftar ini adalah kebutuhan baru Sprint 3; tidak menggantikan kebutuhan dan pembagian Sprint 1 maupun Sprint 2 di atas.

Rincian spesifikasi Sprint 3 terdapat di `docs/sprint-3/`.

| Kode SRS Sprint 3 | Kebutuhan | Owner | Urutan Kerja |
|---|---|---|---|
| SRS-01 | Laboratory Location and Radius Management | Muhammad Fahri | 1/6 (Wajib Paling Awal) |
| SRS-02 | Dedicated Attendance Page | Muhammad Fahri | 2/6 (Berurut) |
| SRS-03 | Device Geolocation and Location Permission Handling | Muhammad Fahri | 3/6 (Berurut) |
| SRS-04 | Attendance Radius Validation | Muhammad Fahri | 4/6 (Berurut) |
| SRS-05 | Location-Verified Attendance Recording | Muhammad Fahri | 5/6 (Berurut) |
| SRS-06 | Interactive Laboratory Map Page | Nayla Husna | 1/6 (Setelah SRS-01) |
| SRS-07 | Laboratory Markers and Detail Selection | Nayla Husna | 2/6 (Berurut) |
| SRS-08 | Live User Location Tracking on Map | Nayla Husna | 3/6 (Berurut) |
| SRS-09 | Laboratory Ongoing and Upcoming Activity Information | Nayla Husna | 4/6 (Berurut) |
| SRS-10 | Real-Time Map Activity Sync and Map Device Handling | Nayla Husna | 5/6 (Berurut) |
| SRS-11 | Push Notification Foundation and Device Token Management | Arga Yura Danendra | 1/5 (Langsung Mulai) |
| SRS-12 | Session Opened Push Notification | Arga Yura Danendra | 2/5 (Berurut) |
| SRS-13 | Schedule Change Push Notification | Arga Yura Danendra | 3/5 (Berurut) |
| SRS-14 | Permission Decision Push Notification | Arga Yura Danendra | 4/5 (Berurut) |
| SRS-15 | Notification Permission, Delivery, and Error Handling | Arga Yura Danendra | 5/5 (Berurut) |
| SRS-16 | Lab Admin Role and Assistant Account Management | Nayla Husna | 6/6 (Setelah SRS-10) |
| SRS-17 | QR Code Attendance Verification *(Opsional)* | Muhammad Fahri | 6/6 (Setelah SRS-05) |

### Susunan Tim — Sprint 3

- **Project Manager (PM):** **Muhammad Zaidaan Ardiyansyah** — Koordinasi kontrak data Firestore, review/merge PR, dan verifikasi integrasi Sprint 3.
1. **Muhammad Fahri (Programmer 1) — Laboratory Location, Location-Based Attendance & QR Attendance:** SRS-01 sampai SRS-05, dan SRS-17 *(opsional)*.
2. **Nayla Husna (Programmer 2) — Interactive Laboratory Maps, Live Lab Activity & Lab Admin RBAC:** SRS-06 sampai SRS-10, dan SRS-16.
3. **Arga Yura Danendra (Programmer 3) — Push Notification & Device Condition Handling:** SRS-11 sampai SRS-15.

### Target Demonstrasi Sprint 3

1. **Alur 1 — Presensi Berbasis Lokasi (`SRS-01`–`05`, opsional + QR `SRS-17`):** Asisten membuka sesi praktikum → praktikan membuka halaman khusus presensi → aplikasi memeriksa lokasi perangkat dan radius laboratorium (serta pemindaian QR sesi bila diaktifkan) → presensi berhasil dicatat apabila seluruh ketentuan terpenuhi → asisten melihat rekap kehadiran praktikan.
2. **Alur 2 — Peta dan Informasi Laboratorium (`SRS-06`–`10`):** Pengguna membuka halaman Maps → aplikasi menampilkan posisi pengguna (*live*) dan marker laboratorium → pengguna memilih salah satu marker laboratorium → aplikasi menampilkan praktikum yang sedang berlangsung dan praktikum berikutnya (nama praktikum, kelas, waktu pelaksanaan, status sesi) berdasarkan data Firestore.
3. **Alur 3 — Notifikasi Kegiatan (`SRS-11`–`15`):** Asisten membuka sesi, mengubah jadwal, atau memberikan keputusan izin (diterima/ditolak) → sistem mendeteksi peristiwa tersebut → sistem mengirimkan *push notification* kepada pengguna terkait → pengguna menerima pemberitahuan.

### Catatan Integrasi Sprint 3

- Nomor SRS Sprint 3 memiliki arti berbeda dari nomor yang sama pada Sprint 1 dan Sprint 2; gunakan label sprint atau folder `docs/sprint-3/` saat merujuknya.
- Validasi lokasi wajib menjadi bagian dari proses pencatatan presensi ke Firestore, bukan sekadar informasi visual pada antarmuka.
- Urutan kerja dan ketergantungan lintas programmer dicatat pada `docs/sprint-3/SRS-PR-ORDER.md`.
- Referensi materi:
  - Push Notification: https://medium.com/@silverskytechnology/rich-push-notifications-in-react-native-a-complete-guide-797dd9747366
  - Maps: https://medium.com/@silverskytechnology/implementing-google-maps-and-routes-tracking-in-react-native-a-starter-guide-9768282594b8

## Kebutuhan Sprint 4 — Penyelesaian Produk

[User story Sprint 4](https://docs.google.com/document/d/1UvQJdfPu349tt7MvxUYPGd5gaJ74lXZEINEA4eq1cFc/edit?usp=sharing) menyebut tujuh kebutuhan berikut. Nomor 1–7 pada tabel ini mengikuti urutan dokumen pengajar; nomor tersebut berbeda dari kode SRS internal pada [kontrak Sprint 4](docs/sprint-4/CONTRACTS.md). Daftar ini menjelaskan target produk dan titik implementasinya, bukan pernyataan bahwa seluruh alur sudah lulus uji perangkat dan layanan cloud.

| No. | Kebutuhan | Alur yang harus tersedia | Titik implementasi |
|---|---|---|---|
| 1 | Manajemen laboratorium oleh Aslab | Aslab mengelola lab fisik, lokasi/koordinat/radius, cakupan mata kuliah, batas keterlambatan, kelas, praktikan, dan penugasan Asprak. Impor lab, praktikan, dan Asprak dipisah menjadi tiga alur CSV dengan template unduhan serta pratinjau baris yang dapat diperbaiki, diterima, atau dilewati. Perpindahan peserta/Asprak tidak memindahkan jadwal. | `src/app/(tabs)/lokasi.tsx`, `src/app/(tabs)/kelola-kelas.tsx`, `src/app/(tabs)/kelola-pengguna.tsx`, `src/features/practicum/` |
| 2 | Dashboard keberlangsungan lab | Aslab melihat jumlah lab/praktikan, status dan lokasi kegiatan, jadwal berjalan/berikutnya, riwayat kegiatan, serta ringkasan tagihan/pembayaran. Filter waktu harus mendukung hari, minggu, dan bulan dari data Firebase. | `src/app/(tabs)/dashboard-aslab.tsx`, `src/features/dashboard/` |
| 3 | Pengelolaan sesi oleh Asprak | Asprak melihat penugasannya, membuka/menutup sesi, memantau dan mengoreksi presensi. Perubahan sesi terlihat pada akun praktikan. Pengelolaan distribusi peserta dan konfigurasi seluruh lab tetap pada Aslab. | `src/app/(tabs)/jadwal.tsx`, `src/app/sesi/`, `src/features/practicum/` |
| 4 | Keterlambatan dan denda | Batas tepat waktu adalah waktu mulai terjadwal ditambah *grace period* yang dapat dikonfigurasi; presensi tepat di batas masih tepat waktu. Keterlambatan dikenai nominal tetap, maksimal satu tagihan per kejadian, terkait praktikan, sesi, dan presensi. Pembayaran tidak mengubah status kehadiran. Izin yang disetujui tetap tercatat tidak hadir dengan izin dan bebas dari denda keterlambatan. | `server/attendance-api.mjs`, `src/features/payment/`, `docs/sprint-4/CONTRACTS.md` |
| 5 | Payment gateway Sandbox | Praktikan melihat tagihan, membuka checkout Midtrans Sandbox, dan memantau status transaksi. Backend membuat transaksi dan memverifikasi callback/webhook; keputusan lunas tidak berasal dari respons aplikasi saja. Secret key tetap di server. | `src/app/(tabs)/tagihan.tsx`, `src/app/tagihan/`, `server/payment-api.mjs`, `server/midtrans.mjs` |
| 6 | Notifikasi dan riwayat pembayaran | Praktikan mendapat informasi saat tagihan dibuat, pembayaran berhasil, atau pembayaran gagal/perlu tindakan. Riwayat menampilkan sesi, tanggal, nominal, waktu transaksi, dan status dari Firestore sehingga tetap tersedia setelah aplikasi dibuka ulang. | `src/features/payment/`, `src/app/notifikasi.tsx`, `server/payment-notifications.mjs`, `functions/` |
| 7 | AI dan pengajuan izin | Praktikan mengajukan izin untuk sesi tertentu dengan alasan. Perantara server memanggil API AI untuk analisis, hasilnya disimpan bersama pengajuan di Firestore dan ditampilkan kepada Asprak sebagai bahan tinjauan. Asprak sendiri yang menerima/menolak. Jika AI gagal, pengajuan dan pemeriksaan izin tetap berjalan; izin yang disetujui mengikuti aturan presensi dan denda pada butir 4. | `src/features/permission/`, `server/permission-ai.mjs`, `scripts/start-permission-ai.mjs` |

### Menjalankan alur Sprint 4 secara lokal

1. Jalankan `npm ci`, `npm ci --prefix server`, dan `npm run notifications:setup` dari root proyek.
2. Salin `.env.example` menjadi `.env` untuk konfigurasi aplikasi. Untuk layanan AI, salin `.env.ai.example` menjadi `.env.ai.local`; untuk API presensi dan pembayaran, salin `server/.env.example` menjadi `server/.env`. Isi kredensial server hanya di berkas server yang diabaikan Git. Jangan menaruh service account, API key AI, atau Midtrans Server Key di variabel `EXPO_PUBLIC_*`.
3. Pilih Firebase cloud atau emulator lokal lewat `EXPO_PUBLIC_USE_FIREBASE_EMULATORS`. Untuk emulator, jalankan `npm run seed:emulator:exec`, tunggu selesai, lalu `npm run firebase:emulators` pada terminal yang tetap menyala. Seed ini hanya untuk emulator; jangan jalankan seed demo pada proyek cloud.
4. Jika menguji presensi QR/GPS, jalankan `npm run attendance:dev`. Untuk analisis AI, jalankan `npm run ai:server` setelah `PERMISSION_AI_BASE_URL`, `PERMISSION_AI_API_KEY`, dan `PERMISSION_AI_MODEL` terisi. Untuk checkout Sandbox, jalankan `npm run payment:dev` setelah kredensial Firebase Admin, `LATE_ATTENDANCE_FEE_IDR`, dan kredensial Midtrans Sandbox terisi. Masing-masing berjalan di terminal tersendiri.
5. Jalankan `npx expo start --web --clear` untuk pemeriksaan antarmuka browser. Untuk uji Android dengan *development build*, jalankan `npx expo start --dev-client --lan --clear` dan buka aplikasi build yang terpasang. HP dan laptop harus dapat saling mengakses; URL `127.0.0.1` pada HP menunjuk ke HP itu sendiri. Gunakan IP LAN laptop atau URL HTTPS yang dapat diakses HP pada variabel publik untuk AI, presensi, dan pembayaran, lalu mulai ulang Metro setelah perubahan `.env`.

Contoh variabel dan penjelasan API presensi ada di [.env.example](.env.example), [.env.ai.example](.env.ai.example), [server/.env.example](server/.env.example), dan [server/README.md](server/README.md). Kontrak peran, ID, otorisasi, dan hubungan data Sprint 4 ada di [docs/sprint-4/CONTRACTS.md](docs/sprint-4/CONTRACTS.md).

### Yang perlu dibuktikan saat pengujian

- **Aslab:** buat/ubah lab dan kelas, impor CSV terpisah, pindahkan peserta/Asprak, atur radius dan toleransi, lalu cek dashboard beserta filter waktu.
- **Asprak dan Praktikan:** buka sesi, presensi QR + lokasi, lihat rekap dan status yang tersinkron, lalu tutup sesi. Uji tepat pada batas toleransi, lewat batas, dan satu tagihan untuk satu keterlambatan.
- **Pembayaran:** pada Midtrans Sandbox, uji checkout, pending, berhasil, gagal, callback/webhook, dan riwayat setelah masuk ulang. Uang asli tidak dipakai.
- **Izin dan AI:** ajukan izin dengan layanan AI aktif dan saat layanan tidak merespons; pastikan keputusan tetap di tangan Asprak dan izin disetujui tidak berubah menjadi hadir atau terkena denda.
- **Notifikasi:** periksa isi kotak masuk Firestore dan penerimaan push di Android. Pengujian browser atau tes unit tidak membuktikan push sampai ke perangkat. Uji integrasi cloud/backend dan perangkat secara terpisah sebelum menyatakan alur selesai.
