export type BillStatus =
  | 'unpaid'
  | 'pending'
  | 'paid'
  | 'void'
  | 'failed'
  | 'expired'
  | 'cancelled';

export type AttemptStatus =
  | 'created'
  | 'pending'
  | 'paid'
  | 'failed'
  | 'expired'
  | 'cancelled';

export type PaymentBill = {
  billId: string;
  studentUid: string;
  attendanceId: string | null;
  sessionId: string | null;
  scheduleId: string | null;
  labId: string | null;
  courseId: string | null;
  amountIdr: number;
  status: BillStatus;
  archiveLabel: string | null;
  activeOrderId: string | null;
  activeCheckoutUrl: string | null;
  latestOrderId: string | null;
  latestGatewayStatus: string | null;
  paidOrderId: string | null;
  paidAmountIdr: number | null;
  paymentType: string | null;
  voidReason: string | null;
  reconciliationNote: string | null;
  attendanceCorrectionReviewRequired: boolean;
  duplicatePaymentDetected: boolean;
  duplicatePaidOrderIds: string[];
  createdAt: Date | null;
  paidAt: Date | null;
  updatedAt: Date | null;
};

export type PaymentAttempt = {
  attemptId: string;
  orderId: string;
  billId: string;
  studentUid: string;
  amountIdr: number;
  status: AttemptStatus;
  gatewayStatus: string | null;
  fraudStatus: string | null;
  paymentType: string | null;
  transactionId: string | null;
  redirectUrl: string | null;
  duplicatePayment: boolean;
  reconciliationNote: string | null;
  createdAt: Date | null;
  updatedAt: Date | null;
  expiresAt: Date | null;
  paidAt: Date | null;
};

export type CheckoutSession = {
  billId: string;
  orderId: string;
  attemptId: string;
  amountIdr: number;
  status: AttemptStatus;
  snapToken: string | null;
  redirectUrl: string;
  expiresAt: string | null;
  reused: boolean;
};

export type ReconcileResult = {
  ok: boolean;
  ignored?: string | null;
  duplicatePayment?: boolean;
  primaryPaidOrderId?: string | null;
  billId: string;
  orderId: string | null;
  billStatus: BillStatus;
  attemptStatus: AttemptStatus | null;
  paidAt: string | null;
  amountIdr: number | null;
  paymentType?: string | null;
  reconciliationNote?: string | null;
  attendanceCorrectionReviewRequired?: boolean;
  pendingSelection?: boolean;
};

const VALID_BILL_STATUSES: ReadonlySet<string> = new Set([
  'unpaid',
  'pending',
  'paid',
  'void',
  'failed',
  'expired',
  'cancelled',
]);

const VALID_ATTEMPT_STATUSES: ReadonlySet<string> = new Set([
  'created',
  'pending',
  'paid',
  'failed',
  'expired',
  'cancelled',
]);

export const billStatusLabels: Record<BillStatus, string> = {
  unpaid: 'Belum dibayar',
  pending: 'Menunggu pembayaran',
  paid: 'Lunas',
  void: 'Dibatalkan',
  failed: 'Gagal',
  expired: 'Kedaluwarsa',
  cancelled: 'Dibatalkan',
};

export const attemptStatusLabels: Record<AttemptStatus, string> = {
  created: 'Menyiapkan',
  pending: 'Menunggu pembayaran',
  paid: 'Terverifikasi lunas',
  failed: 'Gagal',
  expired: 'Kedaluwarsa',
  cancelled: 'Dibatalkan',
};

export function billStatusExplanation(status: BillStatus, cached = false): string {
  if (cached) {
    return 'Data tersimpan di perangkat sedang ditampilkan. Hubungkan internet untuk memeriksa status resmi terbaru dari server.';
  }
  switch (status) {
    case 'unpaid':
      return 'Tagihan denda keterlambatan belum dibayar. Lanjutkan checkout melalui Midtrans Sandbox.';
    case 'pending':
      return 'Sesi pembayaran Midtrans Sandbox sedang aktif. Selesaikan pembayaran lalu tekan periksa status bila belum diperbarui otomatis.';
    case 'paid':
      return 'Pembayaran telah terverifikasi oleh server melalui Midtrans Sandbox. Status presensi keterlambatan tetap tidak berubah.';
    case 'void':
    case 'cancelled':
      return 'Tagihan ini dibatalkan dan tidak lagi memerlukan pembayaran.';
    case 'expired':
      return 'Sesi pembayaran sebelumnya kedaluwarsa. Kamu dapat memulai sesi checkout baru.';
    case 'failed':
      return 'Percobaan pembayaran sebelumnya tidak berhasil. Kamu dapat mencoba membayar ulang.';
  }
}

export function isPayableBill(bill: PaymentBill): boolean {
  if (!Number.isInteger(bill.amountIdr) || bill.amountIdr <= 0) return false;
  return (
    bill.status === 'unpaid' ||
    bill.status === 'pending' ||
    bill.status === 'failed' ||
    bill.status === 'expired'
  );
}

export function formatIdr(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.max(0, Math.round(amount)) : 0;
  const digits = String(safe).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `Rp${digits}`;
}

const MONTHS_ID = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

export function formatPaymentDateTime(date: Date | null): string {
  if (!date || Number.isNaN(date.getTime())) return '—';
  const day = date.getDate();
  const month = MONTHS_ID[date.getMonth()] ?? '';
  const year = date.getFullYear();
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${day} ${month} ${year}, ${hours}.${minutes}`;
}

function parseDate(value: unknown): Date | null {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === 'object' && value !== null && 'toDate' in value && typeof (value as { toDate: unknown }).toDate === 'function') {
    const parsed = (value as { toDate: () => Date }).toDate();
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  if (typeof value === 'string') {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  return null;
}

function readString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function readPositiveInt(value: unknown): number {
  if (typeof value === 'number' && Number.isInteger(value) && value > 0) return value;
  if (typeof value === 'string' && /^\d+(\.0+)?$/.test(value.trim())) {
    const parsed = Number.parseInt(value.trim(), 10);
    return parsed > 0 ? parsed : 0;
  }
  return 0;
}

export function parseBillDocument(id: string, raw: Record<string, unknown>): PaymentBill {
  const rawStatus = String(raw.status ?? 'unpaid').toLowerCase();
  const isDeleted = raw.scheduleDeletedAt != null || raw.deletedAt != null || raw.voidedAt != null;
  const status: BillStatus = isDeleted
    ? 'void'
    : VALID_BILL_STATUSES.has(rawStatus)
      ? (rawStatus as BillStatus)
      : 'unpaid';

  const duplicatePaidOrderIds = Array.isArray(raw.duplicatePaidOrderIds)
    ? raw.duplicatePaidOrderIds
        .map((item) => readString(item))
        .filter((item): item is string => Boolean(item))
    : [];

  return {
    billId: id,
    studentUid: readString(raw.studentUid) ?? readString(raw.userId) ?? readString(raw.uid) ?? '',
    attendanceId: readString(raw.attendanceId),
    sessionId: readString(raw.sessionId),
    scheduleId: readString(raw.scheduleId),
    labId: readString(raw.labId),
    courseId: readString(raw.courseId),
    amountIdr: readPositiveInt(raw.amountIdr ?? raw.amount),
    status,
    archiveLabel: readString(raw.archiveLabel) ?? readString(raw.sessionTitle),
    activeOrderId: readString(raw.activeOrderId),
    activeCheckoutUrl: readString(raw.activeCheckoutUrl),
    latestOrderId: readString(raw.latestOrderId),
    latestGatewayStatus: readString(raw.latestGatewayStatus),
    paidOrderId: readString(raw.paidOrderId),
    paidAmountIdr: readPositiveInt(raw.paidAmountIdr) || null,
    paymentType: readString(raw.paymentType),
    voidReason: readString(raw.voidReason),
    reconciliationNote: readString(raw.reconciliationNote),
    attendanceCorrectionReviewRequired: raw.attendanceCorrectionReviewRequired === true,
    duplicatePaymentDetected: Boolean(raw.duplicatePaymentDetected || duplicatePaidOrderIds.length > 0),
    duplicatePaidOrderIds,
    createdAt: parseDate(raw.createdAt),
    paidAt: parseDate(raw.paidAt),
    updatedAt: parseDate(raw.updatedAt),
  };
}

export function parseAttemptDocument(id: string, raw: Record<string, unknown>): PaymentAttempt {
  const rawStatus = String(raw.status ?? 'pending').toLowerCase();
  const status: AttemptStatus = VALID_ATTEMPT_STATUSES.has(rawStatus)
    ? (rawStatus as AttemptStatus)
    : 'pending';

  return {
    attemptId: id,
    orderId: readString(raw.orderId) ?? id,
    billId: readString(raw.billId) ?? '',
    studentUid: readString(raw.studentUid) ?? '',
    amountIdr: readPositiveInt(raw.amountIdr ?? raw.amount),
    status,
    gatewayStatus: readString(raw.gatewayStatus),
    fraudStatus: readString(raw.fraudStatus),
    paymentType: readString(raw.paymentType),
    transactionId: readString(raw.transactionId),
    redirectUrl: readString(raw.redirectUrl),
    duplicatePayment: Boolean(raw.duplicatePayment),
    reconciliationNote: readString(raw.reconciliationNote),
    createdAt: parseDate(raw.createdAt),
    updatedAt: parseDate(raw.updatedAt),
    expiresAt: parseDate(raw.expiresAt),
    paidAt: parseDate(raw.paidAt),
  };
}
