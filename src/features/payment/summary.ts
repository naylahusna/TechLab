import {
  isPayableBill,
  type AttemptStatus,
  type BillStatus,
  type PaymentAttempt,
  type PaymentBill,
} from './types';

/** Tone keys accepted by the shared `StatusChip` component (SRS-08 / C07). */
export type PaymentStatusTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

export function billStatusTone(status: BillStatus): PaymentStatusTone {
  switch (status) {
    case 'paid':
      return 'success';
    case 'pending':
      return 'info';
    case 'unpaid':
      return 'warning';
    case 'failed':
    case 'expired':
      return 'danger';
    case 'void':
    case 'cancelled':
      return 'neutral';
  }
}

export function attemptStatusTone(status: AttemptStatus): PaymentStatusTone {
  switch (status) {
    case 'paid':
      return 'success';
    case 'created':
    case 'pending':
      return 'info';
    case 'failed':
    case 'expired':
      return 'danger';
    case 'cancelled':
      return 'neutral';
  }
}

export type BillFilter = 'all' | 'unpaid' | 'pending' | 'paid' | 'void';

export const billFilterOptions: readonly { key: BillFilter; label: string }[] = [
  { key: 'all', label: 'Semua' },
  { key: 'unpaid', label: 'Belum Lunas' },
  { key: 'pending', label: 'Menunggu' },
  { key: 'paid', label: 'Lunas' },
  { key: 'void', label: 'Dibatalkan' },
];

export type BillSummary = {
  totalCount: number;
  unpaidCount: number;
  unpaidTotalIdr: number;
  pendingCount: number;
  pendingTotalIdr: number;
  paidCount: number;
  paidTotalIdr: number;
  voidCount: number;
};

export function filterBills(bills: readonly PaymentBill[], filter: BillFilter): PaymentBill[] {
  if (filter === 'all') return [...bills];
  return bills.filter((bill) => {
    switch (filter) {
      case 'unpaid':
        return bill.status === 'unpaid' || bill.status === 'failed' || bill.status === 'expired';
      case 'pending':
        return bill.status === 'pending';
      case 'paid':
        return bill.status === 'paid';
      case 'void':
        return bill.status === 'void' || bill.status === 'cancelled';
    }
  });
}

export function summarizeBills(bills: readonly PaymentBill[]): BillSummary {
  let unpaidCount = 0;
  let unpaidTotalIdr = 0;
  let pendingCount = 0;
  let pendingTotalIdr = 0;
  let paidCount = 0;
  let paidTotalIdr = 0;
  let voidCount = 0;

  for (const bill of bills) {
    if (bill.status === 'paid') {
      paidCount += 1;
      paidTotalIdr += bill.paidAmountIdr ?? bill.amountIdr;
    } else if (bill.status === 'pending') {
      pendingCount += 1;
      pendingTotalIdr += bill.amountIdr;
    } else if (bill.status === 'unpaid' || bill.status === 'failed' || bill.status === 'expired') {
      unpaidCount += 1;
      unpaidTotalIdr += bill.amountIdr;
    } else {
      voidCount += 1;
    }
  }

  return {
    totalCount: bills.length,
    unpaidCount,
    unpaidTotalIdr,
    pendingCount,
    pendingTotalIdr,
    paidCount,
    paidTotalIdr,
    voidCount,
  };
}

export type CheckoutActionKind = 'pay' | 'resume' | 'retry' | 'none';

export function resolveBillCheckoutAction(
  bill: PaymentBill,
  attempts: readonly PaymentAttempt[],
): { kind: CheckoutActionKind; label: string } {
  if (!isPayableBill(bill)) {
    return { kind: 'none', label: '' };
  }
  if (bill.status === 'pending' && bill.activeOrderId) {
    return { kind: 'resume', label: 'Lanjutkan Pembayaran Midtrans Sandbox' };
  }
  const hasPreviousFailedAttempt =
    bill.status === 'failed' ||
    bill.status === 'expired' ||
    attempts.some(
      (attempt) =>
        attempt.status === 'failed' ||
        attempt.status === 'expired' ||
        attempt.status === 'cancelled',
    );
  if (hasPreviousFailedAttempt) {
    return { kind: 'retry', label: 'Coba Bayar Ulang via Midtrans Sandbox' };
  }
  return { kind: 'pay', label: 'Bayar via Midtrans Sandbox' };
}

export function billArchiveNotice(bill: PaymentBill): string | null {
  if (
    bill.reconciliationNote === 'settled-after-void' ||
    bill.reconciliationNote === 'settled-after-void-and-duplicate'
  ) {
    return 'Catatan arsip D05: Pembayaran Midtrans tercatat lunas setelah jadwal/tagihan dibatalkan. Bukti transaksi tetap disimpan untuk rekonsiliasi admin.';
  }
  if (bill.status === 'void' || bill.status === 'cancelled') {
    return 'Tagihan ini dibatalkan (misalnya karena jadwal terkait dihapus). Tidak ada pembayaran yang diperlukan, dan arsip tagihan tetap tersimpan.';
  }
  return null;
}

export function attendanceCorrectionReviewNotice(bill: PaymentBill): string | null {
  if (!bill.attendanceCorrectionReviewRequired) return null;
  if (
    bill.status === 'void' ||
    bill.reconciliationNote === 'settled-after-void' ||
    bill.reconciliationNote === 'settled-after-void-and-duplicate'
  ) {
    return 'Pembayaran tercatat masuk setelah tagihan dibatalkan karena koreksi presensi menjadi izin. Bukti transaksi tetap tercatat; hubungi pengelola lab untuk meninjau pengembalian dana.';
  }
  return 'Presensi telah dikoreksi menjadi izin setelah pembayaran lunas. Pembayaran tetap tercatat; hubungi pengelola lab untuk meninjau pengembalian dana.';
}
