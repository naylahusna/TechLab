// Pure notification event builders. Each returns `null` (nothing to send) or an event:
// { recipients, roles?, type, title, body, path, classId?, scheduleId?, sessionId?, billId?, targetId? }

const millis = (value) => value?.toMillis?.() ?? value?.getTime?.() ?? null;
const time = (value) => {
  const ms = millis(value);
  return ms === null
    ? '-'
    : new Date(ms).toLocaleString('id-ID', {
        timeZone: 'Asia/Jakarta',
        dateStyle: 'medium',
        timeStyle: 'short',
      });
};
const unique = (values) => [...new Set(values.filter((value) => typeof value === 'string' && value))];
const classMembers = (classItem) => unique([...(classItem.studentIds ?? []), ...(classItem.assistantIds ?? [])]);

/**
 * C06 (SRS-16): a deleted schedule/session/bill carries an authoritative tombstone.
 * Accept the field names Stage 2 may use (`deletedAt`, `tombstone`, `isDeleted`).
 */
export function isTombstoned(record) {
  if (!record) return false;
  return record.deletedAt != null || record.tombstone === true || record.isDeleted === true;
}

/** Archived (cancelled) or tombstoned (deleted) — either way no further activity notifications. */
export function isInactiveSchedule(schedule) {
  return !schedule || schedule.archivedAt != null || isTombstoned(schedule);
}

export function sessionOpened(before, after, classItem, schedule, sessionId) {
  if (
    !before ||
    !after ||
    before.status === 'open' ||
    after.status !== 'open' ||
    classItem.archivedAt ||
    isInactiveSchedule(schedule) ||
    isTombstoned(after)
  )
    return null;
  const location = after.locationSnapshot?.name || schedule.location;
  return {
    recipients: unique((after.studentIds ?? []).filter((uid) => classItem.studentIds.includes(uid))),
    roles: ['praktikan'],
    type: 'session-opened',
    title: 'Presensi praktikum dibuka',
    body: `${classItem.courseName} · ${classItem.className} · ${schedule.title} · ${location}. Sesi presensi telah dibuka.`,
    path: `/sesi/${sessionId}`,
    classId: after.classId,
    scheduleId: after.scheduleId ?? sessionId,
    sessionId,
  };
}

export function sessionClosed(before, after, classItem, schedule, sessionId) {
  if (
    !before ||
    !after ||
    before.status === 'closed' ||
    after.status !== 'closed' ||
    classItem.archivedAt ||
    isInactiveSchedule(schedule) ||
    isTombstoned(after)
  )
    return null;
  const location = after.locationSnapshot?.name || schedule.location;
  return {
    recipients: unique((after.studentIds ?? []).filter((uid) => classItem.studentIds.includes(uid))),
    roles: ['praktikan'],
    type: 'session-closed',
    title: 'Sesi praktikum ditutup',
    body: `${classItem.courseName} · ${classItem.className} · ${schedule.title} · ${location}. Sesi presensi telah ditutup.`,
    path: `/sesi/${sessionId}`,
    classId: after.classId,
    scheduleId: after.scheduleId ?? sessionId,
    sessionId,
  };
}

/** Meaningful edits only. Cancellation/deletion is reported by `scheduleCancelled` (E06). */
export function scheduleChanged(before, after, classItem, id) {
  if (!before || !after || classItem.archivedAt) return null;
  if (isInactiveSchedule(before) || isInactiveSchedule(after)) return null;
  const changes = [];
  if (before.title !== after.title) changes.push(`Judul: ${after.title}`);
  if (
    millis(before.startAt) !== millis(after.startAt) ||
    millis(before.endAt) !== millis(after.endAt)
  )
    changes.push(`Waktu: ${time(after.startAt)} – ${time(after.endAt)} WIB`);
  if (before.location !== after.location) changes.push(`Lab: ${after.location}`);
  if (!changes.length) return null;
  return {
    recipients: classMembers(classItem),
    type: 'schedule-changed',
    title: 'Jadwal praktikum berubah',
    body: `${classItem.courseName} · ${classItem.className} · ${after.title}. ${changes.join('. ')}`,
    classId: after.classId,
    scheduleId: id,
    sessionId: id,
    path: `/sesi/${id}`,
  };
}

/** E06: a whole schedule entry was cancelled (archived) or deleted (tombstone). */
export function scheduleCancelled(before, after, classItem, id) {
  if (!before || !after || classItem.archivedAt) return null;
  if (isInactiveSchedule(before) || !isInactiveSchedule(after)) return null;
  const deleted = isTombstoned(after);
  return {
    recipients: classMembers(classItem),
    type: 'schedule-cancelled',
    title: deleted ? 'Jadwal praktikum dihapus' : 'Jadwal praktikum dibatalkan',
    body: `${classItem.courseName} · ${classItem.className} · ${after.title} (${time(after.startAt)} WIB). Jadwal ini ${deleted ? 'dihapus' : 'dibatalkan'} dan tidak akan dilaksanakan.`,
    classId: after.classId,
    scheduleId: id,
    // The schedule detail may no longer exist; send members to their schedule list instead.
    path: '/jadwal',
  };
}

/** E06: a single session meeting was cancelled while its schedule stays active. */
export function sessionCancelled(before, after, classItem, schedule, id) {
  if (
    !before ||
    !after ||
    before.status === 'cancelled' ||
    after.status !== 'cancelled' ||
    classItem.archivedAt ||
    isInactiveSchedule(schedule) ||
    isTombstoned(after)
  )
    return null;
  const location = after.locationSnapshot?.name || schedule.location;
  return {
    recipients: classMembers(classItem),
    type: 'session-cancelled',
    title: 'Sesi praktikum dibatalkan',
    body: `${classItem.courseName} · ${classItem.className} · ${schedule.title} · ${location}. Pertemuan sesi ini dibatalkan; jadwal kelas lainnya tetap berlaku.`,
    classId: after.classId,
    scheduleId: after.scheduleId ?? id,
    sessionId: id,
    path: `/sesi/${id}`,
  };
}

/** E06: the whole class was cancelled (archived) or deleted (tombstone). */
export function classCancelled(before, after, id) {
  if (!before || !after) return null;
  const wasActive = before.archivedAt == null && !isTombstoned(before);
  const nowInactive = after.archivedAt != null || isTombstoned(after);
  if (!wasActive || !nowInactive) return null;
  return {
    recipients: classMembers(after),
    type: 'class-cancelled',
    title: 'Kelas praktikum dibatalkan',
    body: `${after.courseName} · ${after.className}. Kelas ini dibatalkan sehingga seluruh jadwal dan sesi di dalamnya tidak lagi berlaku.`,
    classId: id,
    path: '/jadwal',
  };
}

const manualStatusLabels = {
  present: 'Hadir',
  excused: 'Izin',
  absent: 'Tidak hadir',
};

/** E05: manual attendance override, targeted only at the affected practitioner. */
export function manualAttendanceRecorded(before, after, classItem, schedule, overrideId) {
  if (!after || classItem.archivedAt || isInactiveSchedule(schedule)) return null;
  const label = manualStatusLabels[after.status];
  if (!label) return null; // 'pending' resets the override; nothing to announce.
  if (before && before.status === after.status) return null;
  if (!classItem.studentIds.includes(after.userId)) return null;
  return {
    recipients: [after.userId],
    roles: ['praktikan'],
    type: 'manual-attendance',
    title: 'Status kehadiran diperbarui asisten',
    body: `${classItem.courseName} · ${classItem.className} · ${schedule.title}. Status kehadiranmu dicatat manual oleh asisten: ${label}.`,
    path: `/sesi/${after.sessionId}`,
    classId: after.classId,
    scheduleId: schedule.id ?? null,
    sessionId: after.sessionId,
    targetId: overrideId,
  };
}

export function attendanceOverrideChanged(before, after, id, scheduleId = null) {
  if (
    !after ||
    after.source !== 'assistant-manual' ||
    !after.actionId ||
    (before?.actionId && before.actionId === after.actionId)
  )
    return null;
  const labels = {
    present: 'Hadir',
    excused: 'Izin',
    absent: 'Tidak Hadir',
    pending: 'Belum Presensi',
  };
  return {
    recipients: [after.userId],
    roles: ['praktikan'],
    type: 'attendance-manual-updated',
    title: 'Status presensi diperbarui',
    body: `Asisten memperbarui status presensimu menjadi ${labels[after.status] ?? 'Belum Presensi'}. Alasan: ${after.reason || 'Tidak dicantumkan.'}`,
    path: `/sesi/${after.sessionId}`,
    ...(scheduleId ? { scheduleId, sessionId: after.sessionId } : { sessionId: after.sessionId }),
    classId: after.classId,
    targetId: id,
    source: after.source,
    actionId: after.actionId,
    version: after.version,
  };
}

export function permissionDecided(before, after, id, scheduleId = null) {
  if (
    !before ||
    !after ||
    before.status !== 'pending' ||
    !['approved', 'rejected'].includes(after.status)
  )
    return null;
  const rejected = after.status === 'rejected';
  return {
    recipients: [after.userId],
    type: 'permission-decided',
    title: rejected ? 'Pengajuan izin ditolak' : 'Pengajuan izin disetujui',
    body: `${after.className} · ${after.sessionTitle}. Izin ${rejected ? 'ditolak' : 'disetujui'} oleh asisten.${rejected ? ` Alasan: ${after.decisionReason || 'Lihat catatan asisten pada detail izin.'}` : ''}`,
    path: `/izin/${id}`,
    ...(scheduleId ? { scheduleId, sessionId: after.sessionId } : {}),
    classId: after.classId,
    targetId: id,
  };
}

const idrFormatter = new Intl.NumberFormat('id-ID', {
  style: 'currency',
  currency: 'IDR',
  maximumFractionDigits: 0,
});
export const formatIdr = (amount) =>
  idrFormatter.format(Number.isSafeInteger(amount) && amount > 0 ? amount : 0).replace(/\u00a0/g, ' ');
const billOwner = (bill) => bill?.studentUid ?? bill?.uid ?? bill?.userId ?? null;
const billAmount = (bill) => (Number.isInteger(bill?.amountIdr) && bill.amountIdr > 0 ? bill.amountIdr : null);
const billLabel = (bill) => bill?.archiveLabel || 'Denda keterlambatan praktikum';

/** SRS-22: a new fine bill (C05) was created for a practitioner. */
export function billCreated(bill, billId) {
  const owner = billOwner(bill);
  const amount = billAmount(bill);
  if (!owner || !amount || (bill.status ?? 'unpaid') !== 'unpaid' || isTombstoned(bill)) return null;
  return {
    recipients: [owner],
    roles: ['praktikan'],
    type: 'bill-created',
    title: 'Tagihan denda baru',
    body: `${billLabel(bill)} · ${formatIdr(amount)}. Tagihan dapat dibayar melalui menu Tagihan & Riwayat Pembayaran.`,
    path: `/tagihan/${billId}`,
    billId,
    ...(bill.classId ? { classId: bill.classId } : {}),
    ...(bill.sessionId ? { sessionId: bill.sessionId } : {}),
    ...(bill.scheduleId ? { scheduleId: bill.scheduleId } : {}),
  };
}

/** Deterministic dedup key shared with the server inbox writer (server/payment-notifications.mjs). */
export const paymentNotificationKey = (billId, orderId, status) => `pay:${billId}:${orderId}:${status}`;

export function billPaid(before, after, billId) {
  const owner = billOwner(after);
  if (!before || !after || before.status === 'paid' || after.status !== 'paid' || !owner)
    return null;
  const paidAmount = after.paidAmountIdr ?? after.amountIdr;
  return {
    recipients: [owner],
    roles: ['praktikan'],
    type: 'bill-paid',
    title: 'Pembayaran berhasil',
    body: `${after.archiveLabel || 'Tagihan praktikum'} · ${formatIdr(paidAmount)}. Pembayaran telah dikonfirmasi.`,
    path: `/tagihan/${billId}`,
    billId,
    ...(after.paidOrderId ? { targetId: after.paidOrderId, dedupKey: paymentNotificationKey(billId, after.paidOrderId, 'paid') } : {}),
    ...(after.scheduleId ? { scheduleId: after.scheduleId } : {}),
    ...(after.sessionId ? { sessionId: after.sessionId } : {}),
    ...(after.classId ? { classId: after.classId } : {}),
  };
}

const internalCancellations = new Set(['bill-deleted', 'bill-already-paid', 'bill-void']);
/** Mirrors `isBillVoidOrDeleted` in server/payment-api.mjs (D05). */
function isBillArchived(bill) {
  if (!bill) return false;
  if (['void', 'cancelled', 'deleted'].includes(String(bill.status ?? '').toLowerCase())) return true;
  return bill.scheduleDeletedAt != null || bill.voidedAt != null || isTombstoned(bill);
}

/**
 * SRS-22: a verified payment attempt reached a final state.
 * `bill` is the bill document after the transition (D05: archived bills keep proof of payment).
 */
export function paymentStatusChanged(before, after, bill, orderId) {
  if (!before || !after || before.status === after.status) return null;
  if (!['paid', 'failed', 'expired', 'cancelled'].includes(after.status)) return null;
  if (after.duplicatePayment === true || internalCancellations.has(after.gatewayStatus)) return null;
  const billId = after.billId;
  const owner = after.studentUid;
  if (!billId || !owner || (bill && billOwner(bill) && billOwner(bill) !== owner)) return null;
  const archived = isBillArchived(bill);
  if (after.status === 'paid') {
    // Only the primary settlement of this bill is announced.
    if (bill?.paidOrderId && bill.paidOrderId !== orderId) return null;
  } else if (
    archived ||
    (bill && bill.status !== 'unpaid') ||
    (bill?.activeOrderId && bill.activeOrderId !== orderId)
  ) {
    // Another attempt is active or the bill is settled/archived: this failure changes nothing for the student.
    return null;
  }

  const amount = Number.isInteger(after.amountIdr) ? ` · ${formatIdr(after.amountIdr)}` : '';
  const label = billLabel(bill);
  const copy = {
    paid: {
      title: 'Pembayaran denda terverifikasi',
      body: `${label}${amount}. Pembayaran diverifikasi server dan Midtrans Sandbox; tagihan lunas.${archived ? ' Jadwal asal sudah diarsipkan, bukti pembayaran tetap disimpan.' : ''}`,
    },
    failed: {
      title: 'Pembayaran denda gagal',
      body: `${label}${amount}. Pembayaran tidak berhasil. Tagihan kembali belum lunas dan dapat dibayar ulang.`,
    },
    expired: {
      title: 'Batas waktu pembayaran habis',
      body: `${label}${amount}. Sesi pembayaran kedaluwarsa. Tagihan kembali belum lunas dan dapat dibayar ulang.`,
    },
    cancelled: {
      title: 'Pembayaran denda dibatalkan',
      body: `${label}${amount}. Transaksi dibatalkan. Tagihan kembali belum lunas dan dapat dibayar ulang.`,
    },
  }[after.status];
  return {
    recipients: [owner],
    roles: ['praktikan'],
    type: 'payment-status',
    ...copy,
    path: `/tagihan/${billId}`,
    billId,
    targetId: orderId,
    dedupKey: paymentNotificationKey(billId, orderId, after.status),
  };
}
