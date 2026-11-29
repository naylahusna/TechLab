# Kontrak Fondasi & Serah Terima Sprint 4 (C01–C07)

Dokumen ini mencatat kontrak lintas tahap Sprint 4 (Revisi 28 November 2026) yang dimulai dari fondasi **SRS-01** oleh Nayla Husna untuk dilanjutkan pada tahap Fahri (SRS-10–16) dan Zaidaan (SRS-17–24).

## Pemetaan Peran & Identitas (C01)

| Kode peran di Firestore (`users/{uid}.role`) | Label UI | Kategori akses |
| --- | --- | --- |
| `admin` | Aslab | Aktif — pengelola lab, cakupan mata kuliah, roster, dan persetujuan/pencabutan Asprak |
| `asisten` | Asprak | Aktif — pelaksana jadwal, sesi, presensi, dan tinjauan izin pada kelas penugasannya |
| `praktikan` | Praktikan | Aktif — peserta kelas untuk jadwal, presensi, izin, riwayat, dan tagihan miliknya |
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
| Jadwal (`scheduleId`) | Firestore document ID stabil | `schedules/{scheduleId}` (`labId` wajib untuk jadwal baru; jadwal lama tanpa `labId` tetap terbaca) |
| Sesi (`sessionId`) | Sama dengan `scheduleId` (`sessionIdForSchedule`) | `sessions/{sessionId}` |
| Presensi (`attendanceId`) | `{sessionId}_{uid}` | `attendances/{sessionId}_{uid}` |
| Pengajuan izin (`permissionId`) | `{sessionId}_{uid}` | `permissions/{sessionId}_{uid}` |

## Matriks Akses 3 Peran (Route, Query, Rules, Backend)

| Area / Koleksi | Aslab (`admin`) | Asprak (`asisten`) | Praktikan (`praktikan`) | Belum login / Restricted |
| --- | --- | --- | --- | --- |
| `aslabScopes/{uid}` | Baca milik sendiri (`get`) | Ditolak | Ditolak | Ditolak |
| `userDirectory/{uid}` | Baca & list (review/import) | Baca milik sendiri | Baca milik sendiri | Ditolak |
| `labLocations/{labId}`, `courseLabSettings/{courseId}` | Baca semua; tulis sesuai `aslabScopes` / `labManagers` | Baca aktif | Baca aktif | Ditolak |
| `classes/{classId}` | Baca/buat/ubah/arsip kelas dalam `aslabScopes` | Baca kelas di mana `uid in assistantIds` | Baca kelas di mana `uid in studentIds` | Ditolak |
| `participants/{classId}_{uid}` | Baca & kelola peserta pada kelas dalam `aslabScopes` | Baca peserta kelas penugasan | Baca record miliknya sendiri | Ditolak |
| `schedules/{scheduleId}` | Baca/buat/ubah/arsip jadwal kelas dalam `aslabScopes` | Baca jadwal kelas penugasan (read-only) | Baca jadwal kelas yang diikuti | Ditolak |
| `sessions/{sessionId}` | Baca, buat sesi `scheduled` awal, & sinkronisasi metadata jadwal/roster kelas dalam `aslabScopes` | Baca & buka/tutup/batal sesi kelas penugasan | Baca sesi kelas yang diikuti | Ditolak |
| `attendances`, `attendanceQr*`, `attendanceStatusOverrides`, `permissions` | Ditolak di fondasi SRS-01 (diperluas per kebutuhan tahap lanjut) | Baca/kelola hanya kelas penugasan (`isAssignedAssistant`) | Baca/buat hanya untuk `uid` sendiri & kelas aktif | Ditolak |
| Route deep link (`src/core/navigation.ts`) | Hanya `/kelola-pengguna`, `/lokasi`, `/maps`, `/profil`, `/notifikasi`, `/kelas`, `/kelas/new`, `/kelas/[id]`, `/kelas/[id]/edit`, `/kelas/[id]/peserta`, `/kelas/[id]/asprak`, `/kelas/[id]/jadwal`, `/kelas/[id]/jadwal/new`, `/kelas/[id]/jadwal/[scheduleId]/edit` | Hanya `/jadwal`, `/catatan`, `/izin`, `/izin/[id]`, `/maps`, `/profil`, `/notifikasi`, `/kelas`, `/kelas/[id]`, `/kelas/[id]/jadwal` (read-only), `/sesi/[id]`, `/sesi/[id]/rekap` | Hanya `/jadwal`, `/catatan`, `/izin`, `/izin/new`, `/izin/[id]`, `/maps`, `/profil`, `/notifikasi`, `/sesi/[id]`, `/sesi/[id]/presensi`, `/qr-attendance` | Redirect ke `/` atau ditahan di `AuthBoundary` |
| Backend Admin SDK (`server/`) | Tidak lagi wajib untuk Kelola Pengguna / Kelola Asprak (sudah dipindah ke Firestore Transaction + Rules dengan `asprakAssignments/{uid}` & `asprakAssignmentHistory/{operationId}`) | `/api/attendance/*` (opsional) memeriksa `verifyIdToken(..., true)`, live role `asisten`, dan `assistantIds` | `/api/attendance/verify,submit` memeriksa live role `praktikan`, `studentIds`, dan `participants.leftAt == null` | `401`/`403` |

## Ringkasan Kontrak C01–C07

- **C01 (SRS-01 — Nayla):** UID Firebase, mapping peran (`admin`=Aslab, `asisten`=Asprak, `praktikan`=Praktikan), stabilitas ID, dan penegakan scope seragam di route, query, Firestore Rules, serta endpoint Admin SDK.
- **C02 (SRS-03 — Nayla):** `labLocations/{labId}` merepresentasikan lab fisik (koordinat & radius di lab). `courseLabSettings/{courseId}` menyimpan `labIds`, `formerLabIds`, dan `graceMinutes` per mata kuliah. Satu lab fisik dapat ditautkan ke banyak mata kuliah.
- **C03 (SRS-07 — Nayla):** Roster efektif menyinkronkan `classes.studentIds`, `participants/{classId}_{uid}`, dan `sessions.studentIds` pada sesi `scheduled`/`open`, sambil mempertahankan histori sesi tertutup saat perpindahan lab.
- **C04 (SRS-03 Nayla → SRS-11 Fahri):** Saat sesi pertama kali dibuka, snapshot `labId`, `courseId`, koordinat, `radiusMeters`, `graceMinutes`, dan `scheduledStartAt` dikunci agar perubahan master lab/matkul tidak mengubah sesi berjalan.
- **C05 (SRS-15 Fahri → SRS-17..19 Zaidaan):** Tagihan denda unik per kejadian keterlambatan (`attendanceId` / `uid + sessionId`) dalam IDR integer dengan relasi `billId`, `studentUid`, `sessionId`, `scheduleId`, `labId`, `courseId`.
- **C06 (SRS-16 Fahri → SRS-21..22 Zaidaan):** Event dan penghapusan kegiatan menggunakan penanda/tombstone otoritatif yang dihormati producer notifikasi dan checkout.
- **C07 (SRS-08 Nayla → SRS-23 Zaidaan):** Komponen bersama (`src/theme/tokens.ts`, `src/components/`) menjadi standar visual lime-biru lintas 3 peran.
