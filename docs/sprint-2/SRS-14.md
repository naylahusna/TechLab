# SRS-14 — AI-Based Permission Classification

**Sprint:** 2
**Owner:** Arga Yura Danendra (Programmer 3 — Permission & AI Integration)  
**Peran terkait:** Layanan klasifikasi AI; pemohon dan petugas peninjau.

## Tujuan

Memberikan klasifikasi awal terhadap pengajuan izin untuk membantu proses peninjauan.

## Kebutuhan

- Sistem menganalisis teks alasan di perangkat memakai `src/ai/sentiment.js` dan
  `src/ai/model-edom.json`; teks tidak dikirim ke layanan AI eksternal.
- Hasil sentimen (`positif`, `netral`, `negatif`) berupa petunjuk, bukan keputusan final.
- Hasil klasifikasi dan waktu/provenansnya dicatat agar dapat ditinjau.
- Kegagalan atau hasil tidak pasti ditandai untuk peninjauan manual.
- Model EDOM adalah eksperimental dan belum divalidasi pada alasan izin praktikum; keterbatasan
  ini ditampilkan kepada pemohon dan Asprak.
- Prediksi model tidak memerlukan jaringan. Sinkronisasi metadata prediksi tetap mengikuti
  ketersediaan Firestore.

## Kriteria penerimaan

1. Pengajuan menerima hasil klasifikasi atau status bahwa klasifikasi tidak tersedia.
2. Hasil AI tidak mengubah status menjadi disetujui/ditolak dengan sendirinya.
3. Petugas dapat melihat bahwa klasifikasi merupakan bantuan otomatis.
4. Error layanan tidak menghilangkan pengajuan dan dapat ditindaklanjuti secara manual.

## Status

Dokumen ini mencatat kebutuhan Sprint 2; status implementasi harus diverifikasi terpisah.
