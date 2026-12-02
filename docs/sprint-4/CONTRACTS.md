# Kontrak Fondasi & Serah Terima Sprint 4 (C01–C07)

Dokumen ini mencatat kontrak lintas tahap Sprint 4 (diperbarui pasca integrasi penuh Stage 1 Nayla `SRS-01`–`09`, Stage 2 Fahri `SRS-10`–`16`, dan Stage 3 Zaidaan `SRS-17`–`24`).

## Pemetaan Peran & Identitas (C01)

| Kode peran di Firestore (`users/{uid}.role`) | Label UI | Kategori akses |
| --- | --- | --- |
| `admin` | Aslab | Aktif — pengelola lab, cakupan mata kuliah, roster, persetujuan/pencabutan Asprak, dan dashboard pemasukan |
| `asisten` | Asprak | Aktif — pelaksana jadwal, sesi, presensi QR/manual, rekap, dan tinjauan izin pada kelas penugasannya |
| `praktikan` | Praktikan | Aktif — peserta kelas untuk jadwal, presensi QR+GPS, izin + AI, riwayat, tagihan & pembayaran Midtrans Sandbox |
| `calon_asprak` | Menunggu persetujuan Aslab | Terbatas (`AuthBoundary` memblokir semua layar aplikasi) |
| `asprak_ditolak` | Pengajuan asprak ditolak | Terbatas (`AuthBoundary`) |
| `asprak_dicabut` | Akses asprak dicabut | Terbatas (`AuthBoundary` + opsi Ajukan Kembali) |

### Pemetaan ID Stabil

| Entitas | Sumber / Format ID | Koleksi Firestore |
| --- | --- | --- |
| Identitas pengguna | Firebase Auth `uid` | `users/{uid}`, `userDirectory/{uid}` |
| Cakupan Aslab | Firebase Auth `uid` Aslab | `aslabScopes/{uid}` (`courseNames: string[]`) |
| Mata kuliah (`courseId`) | `courseLabKey(courseName)` → `'course-' + encode(% & /)` | `courseLabSettings/{courseId}` |
| Lab fisik (`labId`) | Stabil per lab fisik (`[A-Za-z0-9_-]{1,64}`) | `labLocations/{labId}`, `labManagers/{labId}` |
| Kelas (`classId`) | Firestore document ID stabil | `classes/{classId}` (memuat `labId` & `courseId` untuk kelas baru) |
| Keanggotaan peserta | `{classId}_{uid}` | `participants/{classId}_{uid}` |
| Jadwal (`scheduleId`) | Firestore document ID stabil | `schedules/{scheduleId}` (`labId` wajib untuk jadwal baru; `deletedAt`/`archivedAt` sebagai tombstone `C06`) |
| Sesi (`sessionId`) | Sama dengan `scheduleId` (`sessionIdForSchedule`) | `sessions/{sessionId}` (`locationSnapshot` & `policySnapshot` dikunci saat sesi dibuka `C04`) |
| Presensi (`attendanceId`) | `{sessionId}_{uid}` | `attendances/{sessionId}_{uid}` (server-only write) |
| Override & Audit Manual | `{sessionId}_{uid}` / `{actionId}` | `attendanceStatusOverrides/{id}`, `attendanceManualChanges/{actionId}` |
| Pengajuan izin (`permissionId`) | `{sessionId}_{uid}` | `permissions/{sessionId}_{uid}` |
| Tagihan denda (`billId`) | Unik per keterlambatan (`{sessionId}_{uid}` atau stabil `C05`) | `bills/{billId}` (nominal IDR integer, `status`: `unpaid`/`pending`/`paid`/`void`) |
| Percobaan pembayaran (`orderId`) | ID order Midtrans Sandbox (`TLB-...`) | `paymentAttempts/{orderId}`, `paymentWebhookLogs/{logId}` |
| Kotak masuk & Push | SHA-256 `inboxId(eventKey, uid)` | `users/{uid}/notifications/{id}`, `userPushTokens/{token}`, `notificationDeliveries/{id}` |

## Matriks Akses 3 Peran (Route, Query, Rules, Backend)

| Area / Koleksi | Aslab (`admin`) | Asprak (`asisten`) | Praktikan (`praktikan`) | Belum login / Restricted |
| --- | --- | --- | --- | --- |
| `aslabScopes/{uid}` | Baca milik sendiri (`get`) | Ditolak | Ditolak | Ditolak |
| `userDirectory/{uid}` | Baca & list (review/import) | Baca milik sendiri & rekan Asprak | Baca milik sendiri | Ditolak |
| `labLocations/{labId}`, `courseLabSettings/{courseId}` | Baca semua; tulis sesuai `aslabScopes` / `labManagers` | Baca aktif | Baca aktif | Ditolak |
| `classes/{classId}` | Baca/buat/ubah/arsip kelas dalam `aslabScopes` | Baca kelas di mana `uid in assistantIds` | Baca kelas di mana `uid in studentIds` | Ditolak |
| `participants/{classId}_{uid}` | Baca & kelola peserta pada kelas dalam `aslabScopes` | Baca peserta kelas penugasan | Baca record miliknya sendiri | Ditolak |
| `schedules/{scheduleId}` | Baca/buat/ubah/arsip/hapus (`deleteSchedule`) kelas dalam `aslabScopes` | Baca jadwal kelas penugasan (read-only) | Baca jadwal kelas yang diikuti | Ditolak |
| `sessions/{sessionId}` | Baca, buat sesi `scheduled` awal, & sinkronisasi metadata jadwal/roster kelas dalam `aslabScopes` | Baca & buka/tutup/batal sesi kelas penugasan (selama `scheduleIsActive`) | Baca sesi kelas yang diikuti | Ditolak |
| `attendances`, `attendanceQr*`, `attendanceStatusOverrides`, `attendanceManualChanges` | Ditolak (tidak mengubah presensi) | Baca/kelola QR & override manual hanya kelas penugasan saat `sessionScheduleIsActive` | Baca milik sendiri; presensi dibuat server-only via `/api/attendance/*` | Ditolak |
| `permissions/{sessionId}_{uid}` | Ditolak | Baca & putuskan izin kelas penugasan (`pending` → `approved`/`rejected`) | Baca/buat milik sendiri; klasifikasi AI hanya jika `aiConsent == true` | Ditolak |
| `bills/{billId}`, `paymentAttempts/{orderId}` | Baca tagihan & riwayat pembayaran dalam cakupan dashboard (`SRS-20`); semua write ditolak client | Ditolak | Baca milik sendiri (`studentUid == uid`); semua write ditolak client (hanya backend `/api/payments/*`) | Ditolak |
| `paymentWebhookLogs/{id}`, `notificationDeliveries/{id}` | Ditolak (server-only) | Ditolak (server-only) | Ditolak (server-only) | Ditolak |
| `users/{uid}/notifications/{id}`, `userPushTokens/{token}` | Baca inbox & kelola token milik sendiri | Baca inbox & kelola token milik sendiri | Baca inbox & kelola token milik sendiri | Ditolak |
| Tab Utama `(tabs)/_layout.tsx` | `Dasbor` (`/dashboard-aslab`), `Kelas` (`/kelola-kelas`), `Pengguna` (`/kelola-pengguna`), `Lab` (`/lokasi`), `Maps` (`/maps`), `Profil` (`/profil`) | `Sesi Saya` (`/jadwal`), `Rekap` (`/catatan`), `Izin` (`/izin`), `Maps` (`/maps`), `Profil` (`/profil`) | `Jadwal` (`/jadwal`), `Riwayat` (`/catatan`, segmen `Presensi` & `Izin`), `Tagihan` (`/tagihan`), `Maps` (`/maps`), `Profil` (`/profil`); `/izin` mengarahkan ke `/catatan?tab=izin` | Redirect ke `/` atau ditahan di `AuthBoundary` |
| Route deep link (`src/core/navigation.ts`) | `/dashboard-aslab`, `/kelola-kelas`, `/kelola-pengguna`, `/lokasi`, `/maps`, `/profil`, `/notifikasi`, `/tagihan/[billId]` (read-only dari dashboard), `/kelas`, `/kelas/new`, `/kelas/[id]`, `/kelas/[id]/edit`, `/kelas/[id]/peserta`, `/kelas/[id]/asprak`, `/kelas/[id]/jadwal`, `/kelas/[id]/jadwal/new`, `/kelas/[id]/jadwal/[scheduleId]/edit` | `/jadwal`, `/catatan`, `/izin`, `/izin/[id]`, `/maps`, `/profil`, `/notifikasi`, `/kelas`, `/kelas/[id]`, `/kelas/[id]/jadwal` (read-only), `/sesi/[id]`, `/sesi/[id]/rekap` | `/jadwal`, `/catatan`, `/izin`, `/izin/new`, `/izin/[id]`, `/tagihan`, `/tagihan/[billId]`, `/maps`, `/profil`, `/notifikasi`, `/sesi/[id]`, `/sesi/[id]/presensi`, `/qr-attendance` | Redirect ke `/` atau ditahan di `AuthBoundary` |
| Backend Admin SDK & Proxy (`server/`) | Tidak butuh backend untuk Kelola Pengguna (`asprakAssignments` transaction + Rules) | `/api/attendance/*` memeriksa `verifyIdToken(..., true)`, live role `asisten`, dan `assistantIds` | `/api/attendance/verify,submit` (QR+GPS + auto-bill `C05`), `/api/payments/*` (Midtrans Sandbox Snap Checkout, SHA-512 + Get Status Webhook, Reconcile, Inbox Writer `SRS-22`), `/permission/classify` (`SRS-14` dengan `aiConsent` & ID Token) | `401`/`403` |

## Ringkasan Kontrak C01–C07

- **C01 (SRS-01 — Nayla):** UID Firebase, mapping peran (`admin`=Aslab, `asisten`=Asprak, `praktikan`=Praktikan), stabilitas ID, dan penegakan scope seragam di route, query, Firestore Rules, serta endpoint Admin SDK.
- **C02 (SRS-03 — Nayla):** `labLocations/{labId}` merepresentasikan lab fisik (koordinat & radius di lab). `courseLabSettings/{courseId}` menyimpan `labIds`, `formerLabIds`, dan `graceMinutes` per mata kuliah. Satu lab fisik dapat ditautkan ke banyak mata kuliah.
- **C03 (SRS-07 — Nayla):** Roster efektif menyinkronkan `classes.studentIds`, `participants/{classId}_{uid}`, dan `sessions.studentIds` pada sesi `scheduled`/`open`, sambil mempertahankan histori sesi tertutup saat perpindahan lab.
- **C04 (SRS-03 Nayla → SRS-11 Fahri → SRS-20 Zaidaan):** Saat sesi pertama kali dibuka, snapshot `labId`, `courseId`, koordinat, `radiusMeters`, `graceMinutes`, dan `scheduledStartAt` dikunci agar perubahan master lab/matkul tidak mengubah sesi berjalan.
- **C05 (SRS-15 Fahri → SRS-17..19 Zaidaan):** Tagihan denda unik per kejadian keterlambatan (`attendanceId` / `uid + sessionId`) dalam IDR integer dengan relasi `billId`, `studentUid`, `sessionId`, `scheduleId`, `labId`, `courseId`.
- **C06 (SRS-16 Fahri → SRS-21..22 Zaidaan):** Event dan penghapusan kegiatan menggunakan penanda/tombstone otoritatif (`deletedAt`/`archivedAt`) yang dihormati producer notifikasi, aturan override presensi, dan checkout.
- **C07 (SRS-08 Nayla → SRS-23 Zaidaan):** Komponen bersama (`src/theme/tokens.ts`, `src/components/StatusChip.tsx`, `HeaderBack.tsx`, `ScreenHeader.tsx`, `AppPage.tsx`) menjadi standar visual lime-biru lintas 3 peran dengan akses 1-ketuk ke tab peran dan kotak masuk `/notifikasi`.
