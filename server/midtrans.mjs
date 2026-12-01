import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export const MIDTRANS_SANDBOX_SNAP_URL = 'https://app.sandbox.midtrans.com/snap/v1/transactions';
export const MIDTRANS_SANDBOX_API_URL = 'https://api.sandbox.midtrans.com/v2';

export class MidtransError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function computeMidtransSignature({ orderId, statusCode, grossAmount, serverKey }) {
  return createHash('sha512')
    .update(`${String(orderId ?? '')}${String(statusCode ?? '')}${String(grossAmount ?? '')}${String(serverKey ?? '')}`)
    .digest('hex');
}

export function verifyMidtransSignature({ orderId, statusCode, grossAmount, signatureKey, serverKey }) {
  if (
    typeof orderId !== 'string' || !orderId ||
    typeof statusCode !== 'string' || !statusCode ||
    (typeof grossAmount !== 'string' && typeof grossAmount !== 'number') ||
    typeof signatureKey !== 'string' || !/^[a-f0-9]{128}$/i.test(signatureKey) ||
    typeof serverKey !== 'string' || !serverKey
  ) {
    return false;
  }
  const expected = computeMidtransSignature({
    orderId,
    statusCode,
    grossAmount: String(grossAmount),
    serverKey,
  });
  const actualBuf = Buffer.from(signatureKey.toLowerCase(), 'utf8');
  const expectedBuf = Buffer.from(expected.toLowerCase(), 'utf8');
  return actualBuf.length === expectedBuf.length && timingSafeEqual(actualBuf, expectedBuf);
}

export function parseGrossAmountIdr(value) {
  if (typeof value === 'number') {
    return Number.isInteger(value) && value > 0 ? value : null;
  }
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!/^\d+(?:\.0{1,2})?$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

export function mapMidtransStatus(transactionStatus, fraudStatus = null) {
  const tx = typeof transactionStatus === 'string' ? transactionStatus.trim().toLowerCase() : '';
  const fraud = typeof fraudStatus === 'string' ? fraudStatus.trim().toLowerCase() : '';
  switch (tx) {
    case 'settlement':
      return 'paid';
    case 'capture':
      if (fraud === 'deny') return 'failed';
      if (fraud === 'challenge') return 'pending';
      return 'paid';
    case 'pending':
      return 'pending';
    case 'expire':
      return 'expired';
    case 'cancel':
      return 'cancelled';
    case 'deny':
    case 'failure':
      return 'failed';
    default:
      return null;
  }
}

export function canTransitionAttemptStatus(currentStatus, nextStatus) {
  if (!nextStatus) return false;
  if (currentStatus === 'paid') return false;
  if (currentStatus === nextStatus) return true;
  if (['created', 'pending'].includes(currentStatus)) {
    return ['pending', 'paid', 'failed', 'expired', 'cancelled'].includes(nextStatus);
  }
  if (['failed', 'expired', 'cancelled'].includes(currentStatus)) {
    return nextStatus === 'paid';
  }
  return false;
}

export function buildOrderId(billId, nowMs = Date.now(), randomHex = randomBytes(3).toString('hex')) {
  const hash = createHash('sha256').update(String(billId)).digest('hex').slice(0, 8).toUpperCase();
  const stamp = Math.max(0, Math.floor(nowMs)).toString(36).toUpperCase();
  const suffix = String(randomHex).replace(/[^A-Za-z0-9]/g, '').slice(0, 6).toUpperCase() || '000000';
  return `TLB-${hash}-${stamp}-${suffix}`.slice(0, 50);
}

function authHeader(serverKey) {
  return `Basic ${Buffer.from(`${serverKey}:`, 'utf8').toString('base64')}`;
}

function sanitizeLabel(value, fallback, maxLen = 50) {
  const clean = String(value ?? '').replace(/[^\p{L}\p{N}\s.,:/()-]/gu, ' ').replace(/\s+/g, ' ').trim();
  return (clean || fallback).slice(0, maxLen);
}

export function createMidtransClient({
  serverKey,
  signatureSecretKey,
  snapUrl = MIDTRANS_SANDBOX_SNAP_URL,
  apiBaseUrl = MIDTRANS_SANDBOX_API_URL,
  timeoutMs = 15000,
  fetcher = fetch,
}) {
  if (typeof serverKey !== 'string' || !serverKey.trim()) {
    throw new MidtransError(503, 'payment-not-configured', 'Konfigurasi Midtrans Sandbox di server belum lengkap.');
  }
  const cleanKey = serverKey.trim();
  const cleanSignatureKey =
    typeof signatureSecretKey === 'string' && signatureSecretKey.trim()
      ? signatureSecretKey.trim()
      : cleanKey;
  const baseApi = apiBaseUrl.replace(/\/$/, '');

  return {
    serverKey: cleanKey,
    signatureSecretKey: cleanSignatureKey,

    async createSnapTransaction({ orderId, amountIdr, itemId, itemName, customerName, customerEmail, finishUrl }) {
      const payload = {
        transaction_details: {
          order_id: orderId,
          gross_amount: amountIdr,
        },
        page_expiry: {
          duration: 24,
          unit: 'hours',
        },
        item_details: [
          {
            id: sanitizeLabel(itemId, 'bill', 50),
            price: amountIdr,
            quantity: 1,
            name: sanitizeLabel(itemName, 'Denda Keterlambatan Praktikum', 50),
          },
        ],
        customer_details: {
          first_name: sanitizeLabel(customerName, 'Praktikan TechLab', 50),
          ...(customerEmail ? { email: String(customerEmail).trim().slice(0, 120) } : {}),
        },
        ...(finishUrl ? { callbacks: { finish: finishUrl } } : {}),
      };

      let response;
      try {
        response = await fetcher(snapUrl, {
          method: 'POST',
          signal: AbortSignal.timeout(timeoutMs),
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            Authorization: authHeader(cleanKey),
          },
          body: JSON.stringify(payload),
        });
      } catch (error) {
        if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
          throw new MidtransError(504, 'gateway-timeout', 'Layanan Midtrans Sandbox tidak merespons tepat waktu. Silakan coba lagi.');
        }
        throw new MidtransError(502, 'gateway-unavailable', 'Layanan Midtrans Sandbox sedang tidak dapat dijangkau.');
      }

      let data = null;
      try {
        data = await response.json();
      } catch {
        data = null;
      }

      if (!response.ok) {
        throw new MidtransError(
          response.status >= 500 ? 502 : 400,
          'gateway-rejected',
          'Midtrans Sandbox menolak pembuatan sesi pembayaran. Periksa status tagihan lalu coba lagi.',
        );
      }

      const token = typeof data?.token === 'string' ? data.token.trim() : '';
      const redirectUrl = typeof data?.redirect_url === 'string' ? data.redirect_url.trim() : '';
      if (!token || !/^https:\/\//i.test(redirectUrl)) {
        throw new MidtransError(502, 'gateway-invalid-response', 'Respons checkout Midtrans Sandbox tidak valid.');
      }
      return { snapToken: token, redirectUrl };
    },

    async getTransactionStatus(orderId) {
      let response;
      try {
        response = await fetcher(`${baseApi}/${encodeURIComponent(orderId)}/status`, {
          method: 'GET',
          signal: AbortSignal.timeout(timeoutMs),
          headers: {
            Accept: 'application/json',
            Authorization: authHeader(cleanKey),
          },
        });
      } catch (error) {
        if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
          throw new MidtransError(504, 'gateway-timeout', 'Pemeriksaan status Midtrans Sandbox melewati batas waktu.');
        }
        throw new MidtransError(502, 'gateway-unavailable', 'Layanan status Midtrans Sandbox sedang tidak dapat dijangkau.');
      }

      let data = null;
      try {
        data = await response.json();
      } catch {
        data = null;
      }

      if (response.status === 404 || String(data?.status_code) === '404') {
        return { found: false, orderId, statusCode: '404' };
      }

      if (!response.ok || !data || typeof data !== 'object') {
        throw new MidtransError(502, 'gateway-unavailable', 'Status transaksi Midtrans Sandbox belum dapat diverifikasi.');
      }

      return {
        found: true,
        orderId: typeof data.order_id === 'string' ? data.order_id : orderId,
        statusCode: String(data.status_code ?? ''),
        transactionStatus: typeof data.transaction_status === 'string' ? data.transaction_status : '',
        fraudStatus: typeof data.fraud_status === 'string' ? data.fraud_status : null,
        grossAmount: data.gross_amount != null ? String(data.gross_amount) : '',
        grossAmountIdr: parseGrossAmountIdr(data.gross_amount),
        paymentType: typeof data.payment_type === 'string' ? data.payment_type : null,
        transactionId: typeof data.transaction_id === 'string' ? data.transaction_id : null,
        settlementTime: typeof data.settlement_time === 'string' ? data.settlement_time : null,
        transactionTime: typeof data.transaction_time === 'string' ? data.transaction_time : null,
        expiryTime: typeof data.expiry_time === 'string' ? data.expiry_time : null,
      };
    },
  };
}
