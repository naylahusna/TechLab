import {
  parseAttemptDocument,
  parseBillDocument,
  type AttemptStatus,
  type BillStatus,
  type CheckoutSession,
  type PaymentAttempt,
  type PaymentBill,
  type ReconcileResult,
} from './types';

export class PaymentApiError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'PaymentApiError';
    this.status = status;
    this.code = code;
  }
}

function isPrivateDevHost(hostname: string): boolean {
  return (
    ['localhost', '127.0.0.1', '10.0.2.2'].includes(hostname) ||
    /^10\.\d+\.\d+\.\d+$/.test(hostname) ||
    /^192\.168\.\d+\.\d+$/.test(hostname) ||
    /^172\.(1[6-9]|2\d|3[01])\.\d+\.\d+$/.test(hostname)
  );
}

export function validatePaymentApiBaseUrl(endpoint: string): string {
  const url = new URL(endpoint.trim());
  const allowedProtocol =
    url.protocol === 'https:' || (url.protocol === 'http:' && isPrivateDevHost(url.hostname));
  if (!allowedProtocol || url.username || url.password || url.search || url.hash) {
    throw new PaymentApiError(0, 'invalid-config', 'Alamat server pembayaran belum valid.');
  }
  return url.toString().replace(/\/+$/, '');
}

export function isAllowedMidtransCheckoutUrl(rawUrl: string): boolean {
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== 'https:' || url.username || url.password) return false;
    const host = url.hostname.toLowerCase();
    return (
      host === 'app.sandbox.midtrans.com' ||
      host === 'simulator.sandbox.midtrans.com' ||
      host.endsWith('.sandbox.midtrans.com') ||
      host === 'app.midtrans.com' ||
      host.endsWith('.midtrans.com') ||
      host.endsWith('.veritrans.co.id')
    );
  } catch {
    return false;
  }
}

export function paymentErrorMessage(error: unknown): string {
  if (error instanceof PaymentApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return 'Terjadi kendala saat menghubungi layanan pembayaran. Coba lagi.';
}

type PaymentApiOptions = {
  baseUrl?: string;
  getIdToken: () => Promise<string | null>;
  fetcher?: typeof fetch;
  timeoutMs?: number;
};

export function createPaymentApiClient({
  baseUrl,
  getIdToken,
  fetcher = fetch,
  timeoutMs = 45_000,
}: PaymentApiOptions) {
  async function request<T>(path: string, init: { method: 'GET' | 'POST'; body?: unknown }): Promise<T> {
    if (!baseUrl?.trim()) {
      throw new PaymentApiError(
        503,
        'payment-not-configured',
        'Server pembayaran belum dikonfigurasi (EXPO_PUBLIC_PAYMENT_API_URL).',
      );
    }
    const normalizedBase = validatePaymentApiBaseUrl(baseUrl);
    const idToken = await getIdToken();
    if (!idToken) {
      throw new PaymentApiError(401, 'unauthenticated', 'Silakan login kembali sebelum melanjutkan pembayaran.');
    }

    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(
          new PaymentApiError(
            504,
            'timeout',
            'Server pembayaran tidak merespons tepat waktu. Periksa koneksi internet lalu coba lagi.',
          ),
        );
      }, timeoutMs);
    });

    try {
      const response = await Promise.race([
        fetcher(`${normalizedBase}${path}`, {
          method: init.method,
          signal: controller.signal,
          headers: {
            Accept: 'application/json',
            Authorization: `Bearer ${idToken}`,
            ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          },
          ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
        }),
        timeoutPromise,
      ]);

      const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
      if (!response.ok) {
        const code =
          typeof payload.code === 'string'
            ? payload.code
            : typeof payload.error === 'string'
              ? payload.error
              : 'request-failed';
        const message =
          typeof payload.message === 'string' && payload.message.trim()
            ? payload.message
            : 'Permintaan pembayaran tidak dapat diproses oleh server.';
        throw new PaymentApiError(response.status, code, message);
      }
      return payload as T;
    } catch (error) {
      if (error instanceof PaymentApiError) throw error;
      throw new PaymentApiError(
        503,
        'network-error',
        'Tidak dapat terhubung ke server pembayaran. Periksa koneksi internet kamu.',
      );
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    async startCheckout(billId: string, idempotencyKey?: string): Promise<CheckoutSession> {
      const data = await request<Record<string, unknown>>('/api/payments/checkout', {
        method: 'POST',
        body: {
          billId,
          ...(idempotencyKey ? { idempotencyKey } : {}),
        },
      });
      const redirectUrl = typeof data.redirectUrl === 'string' ? data.redirectUrl : '';
      if (!isAllowedMidtransCheckoutUrl(redirectUrl)) {
        throw new PaymentApiError(
          502,
          'invalid-checkout-url',
          'Tautan checkout Midtrans Sandbox dari server tidak valid.',
        );
      }
      return {
        billId: String(data.billId ?? billId),
        orderId: String(data.orderId ?? ''),
        attemptId: String(data.attemptId ?? data.orderId ?? ''),
        amountIdr: Number(data.amountIdr ?? 0),
        status: (data.status as AttemptStatus) ?? 'pending',
        snapToken: typeof data.snapToken === 'string' ? data.snapToken : null,
        redirectUrl,
        expiresAt: typeof data.expiresAt === 'string' ? data.expiresAt : null,
        reused: Boolean(data.reused),
      };
    },

    async reconcileBill(billId: string, orderId?: string): Promise<ReconcileResult> {
      const data = await request<Record<string, unknown>>(
        `/api/payments/bills/${encodeURIComponent(billId)}/reconcile`,
        {
          method: 'POST',
          body: orderId ? { orderId } : {},
        },
      );
      return {
        ok: Boolean(data.ok),
        ignored: typeof data.ignored === 'string' ? data.ignored : null,
        duplicatePayment: Boolean(data.duplicatePayment),
        primaryPaidOrderId: typeof data.primaryPaidOrderId === 'string' ? data.primaryPaidOrderId : null,
        billId: String(data.billId ?? billId),
        orderId: typeof data.orderId === 'string' ? data.orderId : null,
        billStatus: (data.billStatus as BillStatus) ?? 'unpaid',
        attemptStatus: (data.attemptStatus as AttemptStatus | null) ?? null,
        paidAt: typeof data.paidAt === 'string' ? data.paidAt : null,
        amountIdr: typeof data.amountIdr === 'number' ? data.amountIdr : null,
        paymentType: typeof data.paymentType === 'string' ? data.paymentType : null,
        reconciliationNote: typeof data.reconciliationNote === 'string' ? data.reconciliationNote : null,
        pendingSelection: Boolean(data.pendingSelection),
      };
    },

    async getBillDetail(billId: string): Promise<{ bill: PaymentBill; attempts: PaymentAttempt[] }> {
      const data = await request<{
        bill?: Record<string, unknown>;
        attempts?: Record<string, unknown>[];
      }>(`/api/payments/bills/${encodeURIComponent(billId)}`, { method: 'GET' });
      if (!data.bill) {
        throw new PaymentApiError(404, 'bill-not-found', 'Tagihan denda tidak ditemukan.');
      }
      const bill = parseBillDocument(String(data.bill.billId ?? billId), data.bill);
      const attempts = Array.isArray(data.attempts)
        ? data.attempts.map((item) => parseAttemptDocument(String(item.attemptId ?? item.orderId ?? ''), item))
        : [];
      return { bill, attempts };
    },
  };
}
