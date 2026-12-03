import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildOrderId,
  canTransitionAttemptStatus,
  computeMidtransSignature,
  createMidtransClient,
  mapMidtransStatus,
  parseGrossAmountIdr,
  verifyMidtransSignature,
} from './midtrans.mjs';
import { createPaymentApp } from './payment.mjs';
import {
  buildPaymentNotification,
  createPaymentInboxWriter,
  paymentInboxId,
  paymentNotificationKey,
} from './payment-notifications.mjs';
import { paymentNotificationKey as functionsPaymentKey } from '../functions/events.mjs';
import { createHash } from 'node:crypto';

const SERVER_KEY = 'SB-Mid-server-TEST_UNIT_KEY_123456';
const SERVER_TIMESTAMP_SENTINEL = Symbol('serverTimestamp');

class FakeTimestamp {
  constructor(ms) {
    this._ms = ms;
  }
  toMillis() {
    return this._ms;
  }
  toDate() {
    return new Date(this._ms);
  }
  static fromMillis(ms) {
    return new FakeTimestamp(ms);
  }
}

const FakeFieldValue = {
  serverTimestamp: () => SERVER_TIMESTAMP_SENTINEL,
};

function cloneValue(value) {
  if (value instanceof FakeTimestamp) return new FakeTimestamp(value.toMillis());
  if (value instanceof Date) return new Date(value.getTime());
  if (Array.isArray(value)) return value.map(cloneValue);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = cloneValue(v);
    return out;
  }
  return value;
}

function materializeTimestamps(value, nowMs) {
  if (value === SERVER_TIMESTAMP_SENTINEL) return new FakeTimestamp(nowMs);
  if (value instanceof FakeTimestamp) return new FakeTimestamp(value.toMillis());
  if (Array.isArray(value)) return value.map((item) => materializeTimestamps(item, nowMs));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = materializeTimestamps(v, nowMs);
    return out;
  }
  return value;
}

function createFakeFirestore(seedDocs = {}, getNow = () => Date.now()) {
  const store = new Map();
  for (const [path, data] of Object.entries(seedDocs)) {
    store.set(path, cloneValue(data));
  }

  const makeSnap = (path) => {
    const exists = store.has(path);
    const id = path.split('/').pop();
    const raw = exists ? cloneValue(store.get(path)) : undefined;
    return {
      id,
      exists,
      data: () => raw,
    };
  };

  const doc = (path) => ({
    path,
    id: path.split('/').pop(),
    async get() {
      return makeSnap(path);
    },
    async set(data) {
      store.set(path, materializeTimestamps(data, getNow()));
    },
    async update(patch) {
      if (!store.has(path)) throw new Error(`Document ${path} does not exist`);
      const next = { ...store.get(path), ...materializeTimestamps(patch, getNow()) };
      store.set(path, next);
    },
  });

  const collection = (colName) => ({
    where(field, op, expected) {
      assert.equal(op, '==');
      return {
        async get() {
          const prefix = `${colName}/`;
          const docs = [];
          for (const [path, value] of store.entries()) {
            if (!path.startsWith(prefix)) continue;
            const rest = path.slice(prefix.length);
            if (rest.includes('/')) continue;
            if (value?.[field] === expected) {
              docs.push(makeSnap(path));
            }
          }
          return { docs };
        },
      };
    },
  });

  // Serialized atomic transaction runner supporting rollback on throw.
  let txChain = Promise.resolve();
  function runTransaction(fn) {
    const run = txChain.then(async () => {
      const stagedOps = [];
      const tx = {
        async get(ref) {
          return makeSnap(ref.path);
        },
        set(ref, data) {
          stagedOps.push({ type: 'set', path: ref.path, data });
        },
        update(ref, patch) {
          stagedOps.push({ type: 'update', path: ref.path, patch });
        },
      };
      const result = await fn(tx);
      const nowMs = getNow();
      for (const op of stagedOps) {
        if (op.type === 'set') {
          store.set(op.path, materializeTimestamps(op.data, nowMs));
        } else if (op.type === 'update') {
          if (!store.has(op.path)) throw new Error(`Document ${op.path} does not exist`);
          store.set(op.path, { ...store.get(op.path), ...materializeTimestamps(op.patch, nowMs) });
        }
      }
      return result;
    });
    txChain = run.catch(() => {});
    return run;
  }

  return {
    store,
    doc,
    collection,
    runTransaction,
    read(path) {
      return store.get(path);
    },
    write(path, value) {
      store.set(path, cloneValue(value));
    },
  };
}

function createFakeAuth(tokens = {}) {
  return {
    async verifyIdToken(token) {
      if (!Object.hasOwn(tokens, token)) {
        throw new Error('auth/invalid-id-token');
      }
      return tokens[token];
    },
  };
}

async function startHarness({
  seedDocs = {},
  tokens = {
    'tok-alice': { uid: 'alice', email: 'alice@techlab.test' },
    'tok-bob': { uid: 'bob', email: 'bob@techlab.test' },
    'tok-admin': { uid: 'admin', email: 'admin@techlab.test' },
    'tok-asisten': { uid: 'asisten', email: 'asisten@techlab.test' },
  },
  midtransFetcher,
  signatureSecretKey,
  nowFn,
  orderIdFactory,
  notifyPaymentStatus,
  paymentNotificationTimeoutMs,
} = {}) {
  let clockMs = 1_764_300_000_000;
  const now = nowFn ?? (() => clockMs);
  const db = createFakeFirestore(
    {
      'users/alice': { uid: 'alice', name: 'Alice Praktikan', role: 'praktikan' },
      'users/bob': { uid: 'bob', name: 'Bob Praktikan', role: 'praktikan' },
      'users/admin': { uid: 'admin', name: 'Admin Lab', role: 'admin' },
      'users/asisten': { uid: 'asisten', name: 'Asisten Lab', role: 'asisten' },
      'schedules/sched-1': { scheduleId: 'sched-1', title: 'Modul 1', deletedAt: null },
      'attendances/att-1': { attendanceId: 'att-1', studentUid: 'alice', status: 'late', lateMinutes: 18 },
      'bills/bill-1': {
        billId: 'bill-1',
        studentUid: 'alice',
        attendanceId: 'att-1',
        sessionId: 'sess-1',
        scheduleId: 'sched-1',
        amountIdr: 15000,
        status: 'unpaid',
        archiveLabel: 'Modul 1 · PPK',
        createdAt: FakeTimestamp.fromMillis(clockMs - 60_000),
        updatedAt: FakeTimestamp.fromMillis(clockMs - 60_000),
      },
      ...seedDocs,
    },
    now,
  );

  let snapCallCount = 0;
  let statusCallCount = 0;
  const defaultFetcher = async (url, init) => {
    if (String(url).includes('/snap/v1/transactions')) {
      snapCallCount += 1;
      const body = JSON.parse(init.body);
      return new Response(
        JSON.stringify({
          token: `snap-tok-${snapCallCount}`,
          redirect_url: `https://app.sandbox.midtrans.com/snap/v4/redirection/snap-tok-${snapCallCount}?order=${body.transaction_details.order_id}`,
        }),
        { status: 201, headers: { 'Content-Type': 'application/json' } },
      );
    }
    statusCallCount += 1;
    return new Response(JSON.stringify({ status_code: '404' }), { status: 404 });
  };

  const midtrans = createMidtransClient({
    serverKey: SERVER_KEY,
    signatureSecretKey,
    fetcher: midtransFetcher ?? defaultFetcher,
  });

  const app = createPaymentApp({
    db,
    auth: createFakeAuth(tokens),
    midtrans,
    fieldValue: FakeFieldValue,
    timestamp: FakeTimestamp,
    now,
    orderIdFactory,
    notifyPaymentStatus,
    ...(paymentNotificationTimeoutMs !== undefined ? { paymentNotificationTimeoutMs } : {}),
  });

  const server = await new Promise((resolve) => {
    const srv = app.listen(0, '127.0.0.1', () => resolve(srv));
  });
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  return {
    db,
    baseUrl,
    getSnapCalls: () => snapCallCount,
    getStatusCalls: () => statusCallCount,
    advanceMs: (delta) => {
      clockMs += delta;
    },
    async close() {
      await new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    },
  };
}

function signWebhook(orderId, statusCode, grossAmount, serverKey = SERVER_KEY) {
  return computeMidtransSignature({ orderId, statusCode, grossAmount, serverKey });
}

test('midtrans helpers verify SHA-512 signatures, parse IDR amounts, and enforce monotonic transitions', () => {
  const sig = computeMidtransSignature({
    orderId: 'TLB-ABC12345-1',
    statusCode: '200',
    grossAmount: '15000.00',
    serverKey: SERVER_KEY,
  });
  assert.equal(sig.length, 128);
  assert.equal(
    verifyMidtransSignature({
      orderId: 'TLB-ABC12345-1',
      statusCode: '200',
      grossAmount: '15000.00',
      signatureKey: sig.toUpperCase(),
      serverKey: SERVER_KEY,
    }),
    true,
  );
  assert.equal(
    verifyMidtransSignature({
      orderId: 'TLB-ABC12345-1',
      statusCode: '200',
      grossAmount: '10000.00',
      signatureKey: sig,
      serverKey: SERVER_KEY,
    }),
    false,
  );
  assert.equal(
    verifyMidtransSignature({
      orderId: 'TLB-ABC12345-1',
      statusCode: '200',
      grossAmount: '15000.00',
      signatureKey: 'not-a-valid-hex',
      serverKey: SERVER_KEY,
    }),
    false,
  );

  assert.equal(parseGrossAmountIdr(15000), 15000);
  assert.equal(parseGrossAmountIdr('15000.00'), 15000);
  assert.equal(parseGrossAmountIdr('15000'), 15000);
  assert.equal(parseGrossAmountIdr('15000.50'), null);
  assert.equal(parseGrossAmountIdr(0), null);
  assert.equal(parseGrossAmountIdr(-100), null);

  assert.equal(mapMidtransStatus('settlement'), 'paid');
  assert.equal(mapMidtransStatus('capture', 'accept'), 'paid');
  assert.equal(mapMidtransStatus('capture', 'challenge'), 'pending');
  assert.equal(mapMidtransStatus('capture', 'deny'), 'failed');
  assert.equal(mapMidtransStatus('pending'), 'pending');
  assert.equal(mapMidtransStatus('expire'), 'expired');
  assert.equal(mapMidtransStatus('cancel'), 'cancelled');
  assert.equal(mapMidtransStatus('deny'), 'failed');
  assert.equal(mapMidtransStatus('unknown_state'), null);

  assert.equal(canTransitionAttemptStatus('pending', 'paid'), true);
  assert.equal(canTransitionAttemptStatus('paid', 'pending'), false);
  assert.equal(canTransitionAttemptStatus('paid', 'expired'), false);
  assert.equal(canTransitionAttemptStatus('expired', 'pending'), false);
  assert.equal(canTransitionAttemptStatus('expired', 'paid'), true);

  const oid = buildOrderId('bill-very-long-identifier-1234567890', 1_764_300_000_000, 'a1b2c3');
  assert.ok(oid.length <= 50);
  assert.match(oid, /^TLB-[A-F0-9]{8}-[A-Z0-9]+-A1B2C3$/);
});

test('SRS-17: owner creates Midtrans Sandbox Snap checkout with server amount and reuses active pending attempt on double-tap', async () => {
  let capturedSnapRequest = null;
  let snapCalls = 0;
  const harness = await startHarness({
    midtransFetcher: async (url, init) => {
      snapCalls += 1;
      capturedSnapRequest = { url: String(url), headers: init.headers, body: JSON.parse(init.body) };
      return new Response(
        JSON.stringify({
          token: 'snap-token-1',
          redirect_url: 'https://app.sandbox.midtrans.com/snap/v4/redirection/snap-token-1',
        }),
        { status: 201, headers: { 'Content-Type': 'application/json' } },
      );
    },
  });

  try {
    const firstRes = await fetch(`${harness.baseUrl}/api/payments/checkout`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-alice', 'Content-Type': 'application/json' },
      body: JSON.stringify({ billId: 'bill-1', idempotencyKey: 'tap-1' }),
    });
    assert.equal(firstRes.status, 200);
    const first = await firstRes.json();
    assert.equal(first.reused, false);
    assert.equal(first.amountIdr, 15000);
    assert.equal(first.status, 'pending');
    assert.equal(first.snapToken, 'snap-token-1');
    assert.equal(first.redirectUrl, 'https://app.sandbox.midtrans.com/snap/v4/redirection/snap-token-1');
    assert.equal(snapCalls, 1);

    // Server uses Basic Auth with SERVER_KEY and exact authoritative Firestore amount.
    assert.equal(
      capturedSnapRequest.headers.Authorization,
      `Basic ${Buffer.from(`${SERVER_KEY}:`).toString('base64')}`,
    );
    assert.equal(capturedSnapRequest.body.transaction_details.gross_amount, 15000);
    assert.equal(capturedSnapRequest.body.transaction_details.order_id, first.orderId);

    // Persisted in Firestore bills & paymentAttempts.
    const billDoc = harness.db.read('bills/bill-1');
    assert.equal(billDoc.status, 'pending');
    assert.equal(billDoc.activeOrderId, first.orderId);
    assert.equal(billDoc.checkoutClaim, null);
    const attemptDoc = harness.db.read(`paymentAttempts/${first.orderId}`);
    assert.equal(attemptDoc.status, 'pending');
    assert.equal(attemptDoc.amountIdr, 15000);

    // Second tap reuses active pending checkout without creating a duplicate Midtrans order.
    const secondRes = await fetch(`${harness.baseUrl}/api/payments/checkout`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-alice', 'Content-Type': 'application/json' },
      body: JSON.stringify({ billId: 'bill-1', idempotencyKey: 'tap-2' }),
    });
    assert.equal(secondRes.status, 200);
    const second = await secondRes.json();
    assert.equal(second.reused, true);
    assert.equal(second.orderId, first.orderId);
    assert.equal(second.redirectUrl, first.redirectUrl);
    assert.equal(snapCalls, 1);
  } finally {
    await harness.close();
  }
});

test('SRS-17: rejects unauthorized users, tampered amounts, paid/void/tombstoned bills, and concurrent double-taps', async () => {
  let releaseFirstSnap;
  const firstSnapStarted = new Promise((resolve) => {
    releaseFirstSnap = resolve;
  });
  let finishSnap;
  const snapGate = new Promise((resolve) => {
    finishSnap = resolve;
  });
  let snapCount = 0;

  const harness = await startHarness({
    seedDocs: {
      'bills/bill-paid': {
        billId: 'bill-paid',
        studentUid: 'alice',
        amountIdr: 15000,
        status: 'paid',
      },
      'schedules/sched-deleted': {
        scheduleId: 'sched-deleted',
        deletedAt: FakeTimestamp.fromMillis(1_764_299_000_000),
      },
      'bills/bill-deleted-sched': {
        billId: 'bill-deleted-sched',
        studentUid: 'alice',
        scheduleId: 'sched-deleted',
        amountIdr: 15000,
        status: 'unpaid',
      },
      'bills/bill-void': {
        billId: 'bill-void',
        studentUid: 'alice',
        amountIdr: 15000,
        status: 'void',
      },
    },
    midtransFetcher: async () => {
      snapCount += 1;
      releaseFirstSnap();
      await snapGate;
      return new Response(
        JSON.stringify({
          token: 'snap-concurrent',
          redirect_url: 'https://app.sandbox.midtrans.com/snap/v4/redirection/snap-concurrent',
        }),
        { status: 201, headers: { 'Content-Type': 'application/json' } },
      );
    },
  });

  try {
    // 1. No auth / invalid token -> 401
    const noAuth = await fetch(`${harness.baseUrl}/api/payments/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ billId: 'bill-1' }),
    });
    assert.equal(noAuth.status, 401);

    // 2. Other student -> 403
    const otherOwner = await fetch(`${harness.baseUrl}/api/payments/checkout`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-bob', 'Content-Type': 'application/json' },
      body: JSON.stringify({ billId: 'bill-1' }),
    });
    assert.equal(otherOwner.status, 403);

    // 3. Admin / assistant calling student checkout -> 403
    const asAdmin = await fetch(`${harness.baseUrl}/api/payments/checkout`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-admin', 'Content-Type': 'application/json' },
      body: JSON.stringify({ billId: 'bill-1' }),
    });
    assert.equal(asAdmin.status, 403);

    // 4. Client attempts to tamper amount -> 400
    const tampered = await fetch(`${harness.baseUrl}/api/payments/checkout`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-alice', 'Content-Type': 'application/json' },
      body: JSON.stringify({ billId: 'bill-1', amountIdr: 100 }),
    });
    assert.equal(tampered.status, 400);
    assert.equal((await tampered.json()).code, 'amount-mismatch');

    // 5. Already paid bill -> 409
    const paidRes = await fetch(`${harness.baseUrl}/api/payments/checkout`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-alice', 'Content-Type': 'application/json' },
      body: JSON.stringify({ billId: 'bill-paid' }),
    });
    assert.equal(paidRes.status, 409);

    // 6. Void bill & deleted schedule tombstone -> 410
    const voidRes = await fetch(`${harness.baseUrl}/api/payments/checkout`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-alice', 'Content-Type': 'application/json' },
      body: JSON.stringify({ billId: 'bill-void' }),
    });
    assert.equal(voidRes.status, 410);

    const tombRes = await fetch(`${harness.baseUrl}/api/payments/checkout`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-alice', 'Content-Type': 'application/json' },
      body: JSON.stringify({ billId: 'bill-deleted-sched' }),
    });
    assert.equal(tombRes.status, 410);
    assert.equal(snapCount, 0);

    // 7. Concurrent in-flight double-tap -> second gets 409 checkout-in-progress, Midtrans called once
    const firstPromise = fetch(`${harness.baseUrl}/api/payments/checkout`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-alice', 'Content-Type': 'application/json' },
      body: JSON.stringify({ billId: 'bill-1' }),
    });
    await firstSnapStarted;

    const secondRes = await fetch(`${harness.baseUrl}/api/payments/checkout`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-alice', 'Content-Type': 'application/json' },
      body: JSON.stringify({ billId: 'bill-1' }),
    });
    assert.equal(secondRes.status, 409);
    assert.equal((await secondRes.json()).code, 'checkout-in-progress');

    finishSnap();
    const firstRes = await firstPromise;
    assert.equal(firstRes.status, 200);
    assert.equal(snapCount, 1);
  } finally {
    await harness.close();
  }
});

test('SRS-17: releases checkoutClaim on gateway timeout and cancels attempt if schedule is voided mid-flight', async () => {
  let mode = 'timeout';
  const harness = await startHarness({
    midtransFetcher: async () => {
      if (mode === 'timeout') {
        const err = new Error('aborted');
        err.name = 'TimeoutError';
        throw err;
      }
      if (mode === 'void-race') {
        // Simulate admin deleting schedule while Midtrans Snap request is in flight.
        harness.db.write('schedules/sched-1', {
          scheduleId: 'sched-1',
          deletedAt: FakeTimestamp.fromMillis(1_764_300_005_000),
        });
      }
      return new Response(
        JSON.stringify({
          token: 'snap-retry-ok',
          redirect_url: 'https://app.sandbox.midtrans.com/snap/v4/redirection/snap-retry-ok',
        }),
        { status: 201, headers: { 'Content-Type': 'application/json' } },
      );
    },
  });

  try {
    // Timeout returns 504 and clears checkoutClaim so retry is allowed immediately.
    const timeoutRes = await fetch(`${harness.baseUrl}/api/payments/checkout`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-alice', 'Content-Type': 'application/json' },
      body: JSON.stringify({ billId: 'bill-1' }),
    });
    assert.equal(timeoutRes.status, 504);
    assert.equal(harness.db.read('bills/bill-1').checkoutClaim, null);

    // Mid-flight schedule deletion cancels the attempt and returns 410.
    mode = 'void-race';
    const raceRes = await fetch(`${harness.baseUrl}/api/payments/checkout`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-alice', 'Content-Type': 'application/json' },
      body: JSON.stringify({ billId: 'bill-1' }),
    });
    assert.equal(raceRes.status, 410);
    assert.equal(harness.db.read('bills/bill-1').checkoutClaim, null);
    assert.equal(harness.db.read('bills/bill-1').status, 'unpaid');
  } finally {
    await harness.close();
  }
});

test('SRS-18: webhook verifies signature + Get Status, settles paid without touching attendances, and stays monotonic on replays & out-of-order callbacks', async () => {
  let gatewayState = {
    status_code: '201',
    transaction_status: 'pending',
    gross_amount: '15000.00',
    payment_type: 'qris',
    transaction_id: 'tx-mid-100',
  };

  const harness = await startHarness({
    orderIdFactory: () => 'TLB-ORDER-001',
    midtransFetcher: async (url) => {
      if (String(url).includes('/snap/v1/transactions')) {
        return new Response(
          JSON.stringify({
            token: 'snap-1',
            redirect_url: 'https://app.sandbox.midtrans.com/snap/v4/redirection/snap-1',
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          order_id: 'TLB-ORDER-001',
          ...gatewayState,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    },
  });

  try {
    // Start checkout first to create attempt TLB-ORDER-001.
    const checkoutRes = await fetch(`${harness.baseUrl}/api/payments/checkout`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-alice', 'Content-Type': 'application/json' },
      body: JSON.stringify({ billId: 'bill-1' }),
    });
    assert.equal(checkoutRes.status, 200);

    // 1. Invalid signature -> 401
    const badSig = await fetch(`${harness.baseUrl}/api/payments/midtrans/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        order_id: 'TLB-ORDER-001',
        status_code: '200',
        gross_amount: '15000.00',
        signature_key: '0'.repeat(128),
        transaction_status: 'settlement',
      }),
    });
    assert.equal(badSig.status, 401);

    // 2. Signed Midtrans Dashboard "Test notification URL" probe returns 200 without mutating Firestore.
    const testPing = await fetch(`${harness.baseUrl}/api/payments/midtrans/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        order_id: 'payment_notif_test_G123_456',
        status_code: '200',
        gross_amount: '10000.00',
        signature_key: signWebhook('payment_notif_test_G123_456', '200', '10000.00'),
        transaction_status: 'settlement',
      }),
    });
    assert.equal(testPing.status, 200);
    assert.equal((await testPing.json()).testNotification, true);

    // 2b. Unknown order (even with valid signature) -> 404
    const unknownOrder = await fetch(`${harness.baseUrl}/api/payments/midtrans/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        order_id: 'TLB-UNKNOWN',
        status_code: '200',
        gross_amount: '15000.00',
        signature_key: signWebhook('TLB-UNKNOWN', '200', '15000.00'),
        transaction_status: 'settlement',
      }),
    });
    assert.equal(unknownOrder.status, 404);

    // 3. Payload gross_amount mismatch -> 400
    const badAmount = await fetch(`${harness.baseUrl}/api/payments/midtrans/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        order_id: 'TLB-ORDER-001',
        status_code: '200',
        gross_amount: '1000.00',
        signature_key: signWebhook('TLB-ORDER-001', '200', '1000.00'),
        transaction_status: 'settlement',
      }),
    });
    assert.equal(badAmount.status, 400);
    assert.equal((await badAmount.json()).code, 'amount-mismatch');

    // 4. Valid pending webhook -> stays pending
    const pendingRes = await fetch(`${harness.baseUrl}/api/payments/midtrans/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        order_id: 'TLB-ORDER-001',
        status_code: '201',
        gross_amount: '15000.00',
        signature_key: signWebhook('TLB-ORDER-001', '201', '15000.00'),
        transaction_status: 'pending',
      }),
    });
    assert.equal(pendingRes.status, 200);
    assert.equal((await pendingRes.json()).billStatus, 'pending');

    // 5. Valid settlement webhook + Get Status settlement -> transitions to paid
    gatewayState = {
      status_code: '200',
      transaction_status: 'settlement',
      gross_amount: '15000.00',
      payment_type: 'qris',
      transaction_id: 'tx-mid-100',
      settlement_time: '2026-11-28 20:15:00',
    };
    const settleRes = await fetch(`${harness.baseUrl}/api/payments/midtrans/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        order_id: 'TLB-ORDER-001',
        status_code: '200',
        gross_amount: '15000.00',
        signature_key: signWebhook('TLB-ORDER-001', '200', '15000.00'),
        transaction_status: 'settlement',
      }),
    });
    assert.equal(settleRes.status, 200);
    const settled = await settleRes.json();
    assert.equal(settled.billStatus, 'paid');
    assert.equal(settled.attemptStatus, 'paid');
    assert.equal(settled.amountIdr, 15000);
    assert.ok(settled.paidAt);

    const paidBill = harness.db.read('bills/bill-1');
    assert.equal(paidBill.status, 'paid');
    assert.equal(paidBill.paidOrderId, 'TLB-ORDER-001');
    assert.equal(paidBill.paidAmountIdr, 15000);
    assert.equal(paidBill.activeOrderId, null);

    // Crucial acceptance rule: attendances/* is NEVER mutated by payment settlement.
    assert.deepEqual(harness.db.read('attendances/att-1'), {
      attendanceId: 'att-1',
      studentUid: 'alice',
      status: 'late',
      lateMinutes: 18,
    });

    // 6. Duplicate settlement webhook replay -> idempotent, ignored: 'already-paid'
    const replayRes = await fetch(`${harness.baseUrl}/api/payments/midtrans/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        order_id: 'TLB-ORDER-001',
        status_code: '200',
        gross_amount: '15000.00',
        signature_key: signWebhook('TLB-ORDER-001', '200', '15000.00'),
        transaction_status: 'settlement',
      }),
    });
    assert.equal(replayRes.status, 200);
    assert.equal((await replayRes.json()).ignored, 'already-paid');

    // 7. Out-of-order stale expire/pending callback after paid -> NEVER downgrades paid!
    gatewayState = {
      status_code: '202',
      transaction_status: 'expire',
      gross_amount: '15000.00',
      payment_type: 'qris',
      transaction_id: 'tx-mid-100',
    };
    const lateExpireRes = await fetch(`${harness.baseUrl}/api/payments/midtrans/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        order_id: 'TLB-ORDER-001',
        status_code: '202',
        gross_amount: '15000.00',
        signature_key: signWebhook('TLB-ORDER-001', '202', '15000.00'),
        transaction_status: 'expire',
      }),
    });
    assert.equal(lateExpireRes.status, 200);
    assert.equal((await lateExpireRes.json()).ignored, 'already-paid');
    assert.equal(harness.db.read('bills/bill-1').status, 'paid');
    assert.equal(harness.db.read('paymentAttempts/TLB-ORDER-001').status, 'paid');
  } finally {
    await harness.close();
  }
});

test('SRS-18: expired/failed webhook resets active bill to unpaid for clean retry, and D05 void-race retains financial proof', async () => {
  let seq = 0;
  let gatewayMode = 'expire';
  const harness = await startHarness({
    orderIdFactory: () => {
      seq += 1;
      return `TLB-RETRY-00${seq}`;
    },
    midtransFetcher: async (url) => {
      if (String(url).includes('/snap/v1/transactions')) {
        return new Response(
          JSON.stringify({
            token: `snap-${seq}`,
            redirect_url: `https://app.sandbox.midtrans.com/snap/v4/redirection/snap-${seq}`,
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }
      const orderId = decodeURIComponent(String(url).split('/').slice(-2, -1)[0]);
      if (gatewayMode === 'expire') {
        return new Response(
          JSON.stringify({
            order_id: orderId,
            status_code: '202',
            transaction_status: 'expire',
            gross_amount: '15000.00',
            transaction_id: 'tx-exp-1',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          order_id: orderId,
          status_code: '200',
          transaction_status: 'settlement',
          gross_amount: '15000.00',
          payment_type: 'bank_transfer',
          transaction_id: 'tx-void-race-2',
          settlement_time: '2026-11-28 20:45:00',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    },
  });

  try {
    // Attempt 1 created -> then expires via webhook.
    const chk1 = await (
      await fetch(`${harness.baseUrl}/api/payments/checkout`, {
        method: 'POST',
        headers: { Authorization: 'Bearer tok-alice', 'Content-Type': 'application/json' },
        body: JSON.stringify({ billId: 'bill-1' }),
      })
    ).json();
    assert.equal(chk1.orderId, 'TLB-RETRY-001');

    const expRes = await fetch(`${harness.baseUrl}/api/payments/midtrans/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        order_id: 'TLB-RETRY-001',
        status_code: '202',
        gross_amount: '15000.00',
        signature_key: signWebhook('TLB-RETRY-001', '202', '15000.00'),
        transaction_status: 'expire',
      }),
    });
    assert.equal(expRes.status, 200);
    assert.equal(harness.db.read('bills/bill-1').status, 'unpaid');
    assert.equal(harness.db.read('bills/bill-1').activeOrderId, null);
    assert.equal(harness.db.read('paymentAttempts/TLB-RETRY-001').status, 'expired');

    // Attempt 2 succeeds on clean retry with brand-new orderId.
    const chk2 = await (
      await fetch(`${harness.baseUrl}/api/payments/checkout`, {
        method: 'POST',
        headers: { Authorization: 'Bearer tok-alice', 'Content-Type': 'application/json' },
        body: JSON.stringify({ billId: 'bill-1' }),
      })
    ).json();
    assert.equal(chk2.orderId, 'TLB-RETRY-002');
    assert.equal(chk2.reused, false);

    // D05 race: bill becomes void before Midtrans settlement webhook arrives.
    const billBeforeVoid = harness.db.read('bills/bill-1');
    harness.db.write('bills/bill-1', { ...billBeforeVoid, status: 'void', voidedAt: FakeTimestamp.fromMillis(1_764_300_010_000) });

    gatewayMode = 'settlement';
    const voidSettleRes = await fetch(`${harness.baseUrl}/api/payments/midtrans/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        order_id: 'TLB-RETRY-002',
        status_code: '200',
        gross_amount: '15000.00',
        signature_key: signWebhook('TLB-RETRY-002', '200', '15000.00'),
        transaction_status: 'settlement',
      }),
    });
    assert.equal(voidSettleRes.status, 200);
    const body = await voidSettleRes.json();
    assert.equal(body.billStatus, 'void');
    assert.equal(body.reconciliationNote, 'settled-after-void');
    assert.equal(body.attendanceCorrectionReviewRequired, false);

    const storedBill = harness.db.read('bills/bill-1');
    assert.equal(storedBill.status, 'void');
    assert.equal(storedBill.paidOrderId, 'TLB-RETRY-002');
    assert.equal(storedBill.paidAmountIdr, 15000);
    assert.equal(storedBill.reconciliationNote, 'settled-after-void');
    assert.notEqual(storedBill.attendanceCorrectionReviewRequired, true);
  } finally {
    await harness.close();
  }
});

test('SRS-17/18: owner reconcile & bill detail endpoints enforce ownership and handle 404 before payment method selection', async () => {
  let midtransStatusResponse = { status: 404, body: { status_code: '404' } };
  const harness = await startHarness({
    orderIdFactory: () => 'TLB-REC-001',
    midtransFetcher: async (url) => {
      if (String(url).includes('/snap/v1/transactions')) {
        return new Response(
          JSON.stringify({
            token: 'snap-rec',
            redirect_url: 'https://app.sandbox.midtrans.com/snap/v4/redirection/snap-rec',
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify(midtransStatusResponse.body), {
        status: midtransStatusResponse.status,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  });

  try {
    await fetch(`${harness.baseUrl}/api/payments/checkout`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-alice', 'Content-Type': 'application/json' },
      body: JSON.stringify({ billId: 'bill-1' }),
    });

    // Other student rejected on reconcile and detail read.
    const bobReconcile = await fetch(`${harness.baseUrl}/api/payments/bills/bill-1/reconcile`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-bob', 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(bobReconcile.status, 403);

    const bobDetail = await fetch(`${harness.baseUrl}/api/payments/bills/bill-1`, {
      headers: { Authorization: 'Bearer tok-bob' },
    });
    assert.equal(bobDetail.status, 403);

    // Owner reconcile when user closed Snap before picking method (Midtrans 404) -> graceful pendingSelection.
    const preSelectRes = await fetch(`${harness.baseUrl}/api/payments/bills/bill-1/reconcile`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-alice', 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(preSelectRes.status, 200);
    const preSelect = await preSelectRes.json();
    assert.equal(preSelect.pendingSelection, true);
    assert.equal(preSelect.billStatus, 'pending');

    // Now Midtrans settles -> owner reconcile updates bill to paid.
    midtransStatusResponse = {
      status: 200,
      body: {
        order_id: 'TLB-REC-001',
        status_code: '200',
        transaction_status: 'settlement',
        gross_amount: '15000.00',
        payment_type: 'gopay',
        transaction_id: 'tx-rec-1',
        settlement_time: '2026-11-28 21:00:00',
      },
    };
    const settledRes = await fetch(`${harness.baseUrl}/api/payments/bills/bill-1/reconcile`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-alice', 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(settledRes.status, 200);
    const settled = await settledRes.json();
    assert.equal(settled.billStatus, 'paid');

    // Admin can inspect authoritative bill + attempts detail.
    const adminDetailRes = await fetch(`${harness.baseUrl}/api/payments/bills/bill-1`, {
      headers: { Authorization: 'Bearer tok-admin' },
    });
    assert.equal(adminDetailRes.status, 200);
    const detail = await adminDetailRes.json();
    assert.equal(detail.bill.status, 'paid');
    assert.equal(detail.attempts.length, 1);
    assert.equal(detail.attempts[0].orderId, 'TLB-REC-001');
  } finally {
    await harness.close();
  }
});

test('SRS-18: supports separate Midtrans Signature Secret Key for webhook verification', async () => {
  const sigSecret = 'SB-Mid-sig-SEPARATE_WEBHOOK_SECRET_999';
  const harness = await startHarness({ signatureSecretKey: sigSecret });
  try {
    const orderId = 'payment_notif_test_separate_key';
    const wrongSig = await fetch(`${harness.baseUrl}/api/payments/midtrans/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        order_id: orderId,
        status_code: '200',
        gross_amount: '10000.00',
        signature_key: signWebhook(orderId, '200', '10000.00', SERVER_KEY),
        transaction_status: 'settlement',
      }),
    });
    assert.equal(wrongSig.status, 401);

    const rightSig = await fetch(`${harness.baseUrl}/api/payments/midtrans/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        order_id: orderId,
        status_code: '200',
        gross_amount: '10000.00',
        signature_key: signWebhook(orderId, '200', '10000.00', sigSecret),
        transaction_status: 'settlement',
      }),
    });
    assert.equal(rightSig.status, 200);
    assert.equal((await rightSig.json()).testNotification, true);
  } finally {
    await harness.close();
  }
});

test('SRS-17: past-24h checkout checks Midtrans status before replacing active order (reuses pending, blocks settled, fails closed on error, replaces expired/404)', async () => {
  let seq = 0;
  let snapCalls = 0;
  let statusCalls = 0;
  let statusHandler = async () => new Response(JSON.stringify({ status_code: '404' }), { status: 404 });

  const harness = await startHarness({
    orderIdFactory: () => {
      seq += 1;
      return `TLB-PRE-00${seq}`;
    },
    midtransFetcher: async (url, init) => {
      if (String(url).includes('/snap/v1/transactions')) {
        snapCalls += 1;
        const body = JSON.parse(init.body);
        assert.deepEqual(body.page_expiry, { duration: 24, unit: 'hours' });
        return new Response(
          JSON.stringify({
            token: `snap-pre-${snapCalls}`,
            redirect_url: `https://app.sandbox.midtrans.com/snap/v4/redirection/snap-pre-${snapCalls}`,
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }
      statusCalls += 1;
      return statusHandler(String(url));
    },
  });

  try {
    // 1. Create initial order TLB-PRE-001.
    const first = await (
      await fetch(`${harness.baseUrl}/api/payments/checkout`, {
        method: 'POST',
        headers: { Authorization: 'Bearer tok-alice', 'Content-Type': 'application/json' },
        body: JSON.stringify({ billId: 'bill-1' }),
      })
    ).json();
    assert.equal(first.orderId, 'TLB-PRE-001');
    assert.equal(snapCalls, 1);

    // Advance clock past 24h local TTL (24h + 10m).
    harness.advanceMs(24 * 60 * 60 * 1000 + 10 * 60 * 1000);

    // 2. If Midtrans status check times out -> fail closed (504), release claim, DO NOT create order #2.
    statusHandler = async () => {
      const err = new Error('aborted');
      err.name = 'TimeoutError';
      throw err;
    };
    const errRes = await fetch(`${harness.baseUrl}/api/payments/checkout`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-alice', 'Content-Type': 'application/json' },
      body: JSON.stringify({ billId: 'bill-1' }),
    });
    assert.equal(errRes.status, 504);
    assert.equal(snapCalls, 1);
    assert.equal(statusCalls, 1);
    assert.equal(harness.db.read('bills/bill-1').checkoutClaim, null);

    // 3. If old order is STILL pending at Midtrans (e.g., VA chosen late, expiry_time still in future) -> reuse it!
    const futureExpiryIso = new Date(1_764_300_000_000 + 36 * 60 * 60 * 1000).toISOString();
    statusHandler = async () =>
      new Response(
        JSON.stringify({
          order_id: 'TLB-PRE-001',
          status_code: '201',
          transaction_status: 'pending',
          gross_amount: '15000.00',
          payment_type: 'bank_transfer',
          transaction_id: 'tx-pre-1',
          expiry_time: futureExpiryIso,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    const stillPendingRes = await fetch(`${harness.baseUrl}/api/payments/checkout`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-alice', 'Content-Type': 'application/json' },
      body: JSON.stringify({ billId: 'bill-1' }),
    });
    assert.equal(stillPendingRes.status, 200);
    const stillPending = await stillPendingRes.json();
    assert.equal(stillPending.reused, true);
    assert.equal(stillPending.orderId, 'TLB-PRE-001');
    assert.equal(stillPending.expiresAt, futureExpiryIso);
    assert.equal(snapCalls, 1);
    assert.equal(statusCalls, 2);
    assert.equal(harness.db.read('bills/bill-1').checkoutClaim, null);

    // Advance past the synced future expiry_time too (another +14h).
    harness.advanceMs(14 * 60 * 60 * 1000);

    // 4. Once Midtrans reports expire -> mark old attempt expired and create replacement order TLB-PRE-002.
    statusHandler = async () =>
      new Response(
        JSON.stringify({
          order_id: 'TLB-PRE-001',
          status_code: '202',
          transaction_status: 'expire',
          gross_amount: '15000.00',
          transaction_id: 'tx-pre-1',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    const replaceRes = await fetch(`${harness.baseUrl}/api/payments/checkout`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-alice', 'Content-Type': 'application/json' },
      body: JSON.stringify({ billId: 'bill-1' }),
    });
    assert.equal(replaceRes.status, 200);
    const replaced = await replaceRes.json();
    assert.equal(replaced.reused, false);
    assert.equal(replaced.orderId, 'TLB-PRE-002');
    assert.equal(snapCalls, 2);
    assert.equal(harness.db.read('paymentAttempts/TLB-PRE-001').status, 'expired');
    assert.equal(harness.db.read('bills/bill-1').activeOrderId, 'TLB-PRE-002');

    // Advance past 24h again -> Midtrans returns 404 (customer never selected payment method) -> expire old & create TLB-PRE-003.
    harness.advanceMs(24 * 60 * 60 * 1000 + 5 * 60 * 1000);
    statusHandler = async () => new Response(JSON.stringify({ status_code: '404' }), { status: 404 });
    const replace404Res = await fetch(`${harness.baseUrl}/api/payments/checkout`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-alice', 'Content-Type': 'application/json' },
      body: JSON.stringify({ billId: 'bill-1' }),
    });
    assert.equal(replace404Res.status, 200);
    const replaced404 = await replace404Res.json();
    assert.equal(replaced404.reused, false);
    assert.equal(replaced404.orderId, 'TLB-PRE-003');
    assert.equal(snapCalls, 3);
    assert.equal(harness.db.read('paymentAttempts/TLB-PRE-002').status, 'expired');
    assert.equal(harness.db.read('paymentAttempts/TLB-PRE-002').gatewayStatus, 'expired-unselected');

    // Advance past 24h again -> old order actually settled at Midtrans -> reconcile to paid & block checkout (409).
    harness.advanceMs(24 * 60 * 60 * 1000 + 5 * 60 * 1000);
    statusHandler = async () =>
      new Response(
        JSON.stringify({
          order_id: 'TLB-PRE-003',
          status_code: '200',
          transaction_status: 'settlement',
          gross_amount: '15000.00',
          payment_type: 'qris',
          transaction_id: 'tx-pre-3',
          settlement_time: '2026-12-01 01:00:00',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    const settledPrecheckRes = await fetch(`${harness.baseUrl}/api/payments/checkout`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-alice', 'Content-Type': 'application/json' },
      body: JSON.stringify({ billId: 'bill-1' }),
    });
    assert.equal(settledPrecheckRes.status, 409);
    assert.equal((await settledPrecheckRes.json()).code, 'bill-already-paid');
    assert.equal(snapCalls, 3);
    assert.equal(harness.db.read('bills/bill-1').status, 'paid');
    assert.equal(harness.db.read('bills/bill-1').paidOrderId, 'TLB-PRE-003');
    assert.equal(harness.db.read('paymentAttempts/TLB-PRE-003').status, 'paid');
  } finally {
    await harness.close();
  }
});

test('SRS-18: updates every attempt status after bill is paid and flags duplicate settlement for refund reconciliation', async () => {
  const gatewayByOrder = {
    'TLB-DUP-001': {
      status_code: '200',
      transaction_status: 'settlement',
      gross_amount: '15000.00',
      payment_type: 'bank_transfer',
      transaction_id: 'tx-dup-1',
      settlement_time: '2026-12-01 01:00:00',
    },
    'TLB-DUP-002': {
      status_code: '200',
      transaction_status: 'settlement',
      gross_amount: '15000.00',
      payment_type: 'qris',
      transaction_id: 'tx-dup-2',
      settlement_time: '2026-12-01 01:05:00',
    },
    'TLB-DUP-003': {
      status_code: '202',
      transaction_status: 'expire',
      gross_amount: '15000.00',
      payment_type: 'gopay',
      transaction_id: 'tx-dup-3',
    },
  };

  const harness = await startHarness({
    seedDocs: {
      'paymentAttempts/TLB-DUP-001': {
        attemptId: 'TLB-DUP-001',
        orderId: 'TLB-DUP-001',
        billId: 'bill-1',
        studentUid: 'alice',
        amountIdr: 15000,
        status: 'pending',
        gatewayStatus: 'pending',
        createdAt: FakeTimestamp.fromMillis(1_764_300_000_000),
        updatedAt: FakeTimestamp.fromMillis(1_764_300_000_000),
      },
      'paymentAttempts/TLB-DUP-002': {
        attemptId: 'TLB-DUP-002',
        orderId: 'TLB-DUP-002',
        billId: 'bill-1',
        studentUid: 'alice',
        amountIdr: 15000,
        status: 'pending',
        gatewayStatus: 'pending',
        createdAt: FakeTimestamp.fromMillis(1_764_300_010_000),
        updatedAt: FakeTimestamp.fromMillis(1_764_300_010_000),
      },
      'paymentAttempts/TLB-DUP-003': {
        attemptId: 'TLB-DUP-003',
        orderId: 'TLB-DUP-003',
        billId: 'bill-1',
        studentUid: 'alice',
        amountIdr: 15000,
        status: 'pending',
        gatewayStatus: 'pending',
        createdAt: FakeTimestamp.fromMillis(1_764_300_020_000),
        updatedAt: FakeTimestamp.fromMillis(1_764_300_020_000),
      },
    },
    midtransFetcher: async (url) => {
      const orderId = decodeURIComponent(String(url).split('/').slice(-2, -1)[0]);
      const data = gatewayByOrder[orderId];
      if (!data) return new Response(JSON.stringify({ status_code: '404' }), { status: 404 });
      return new Response(JSON.stringify({ order_id: orderId, ...data }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  });

  try {
    // 1. Order 1 settles -> primary settlement on bill-1.
    const res1 = await fetch(`${harness.baseUrl}/api/payments/midtrans/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        order_id: 'TLB-DUP-001',
        status_code: '200',
        gross_amount: '15000.00',
        signature_key: signWebhook('TLB-DUP-001', '200', '15000.00'),
        transaction_status: 'settlement',
      }),
    });
    assert.equal(res1.status, 200);
    const body1 = await res1.json();
    assert.equal(body1.billStatus, 'paid');
    assert.equal(body1.attemptStatus, 'paid');
    assert.equal(body1.duplicatePayment, false);

    // 2. Order 3 expires AFTER bill is already paid -> attempt still updates from pending to expired!
    const res3 = await fetch(`${harness.baseUrl}/api/payments/midtrans/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        order_id: 'TLB-DUP-003',
        status_code: '202',
        gross_amount: '15000.00',
        signature_key: signWebhook('TLB-DUP-003', '202', '15000.00'),
        transaction_status: 'expire',
      }),
    });
    assert.equal(res3.status, 200);
    const body3 = await res3.json();
    assert.equal(body3.ignored, null);
    assert.equal(body3.billStatus, 'paid');
    assert.equal(body3.attemptStatus, 'expired');
    assert.equal(body3.duplicatePayment, false);
    assert.equal(harness.db.read('paymentAttempts/TLB-DUP-003').status, 'expired');
    assert.equal(harness.db.read('bills/bill-1').status, 'paid');
    assert.equal(Boolean(harness.db.read('bills/bill-1').duplicatePaymentDetected), false);

    // 3. Order 2 ALSO settles -> attempt updates to paid + duplicatePayment flag, bill keeps primary paidOrderId & flags duplicate!
    const res2 = await fetch(`${harness.baseUrl}/api/payments/midtrans/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        order_id: 'TLB-DUP-002',
        status_code: '200',
        gross_amount: '15000.00',
        signature_key: signWebhook('TLB-DUP-002', '200', '15000.00'),
        transaction_status: 'settlement',
      }),
    });
    assert.equal(res2.status, 200);
    const body2 = await res2.json();
    assert.equal(body2.ignored, null);
    assert.equal(body2.duplicatePayment, true);
    assert.equal(body2.primaryPaidOrderId, 'TLB-DUP-001');
    assert.equal(body2.billStatus, 'paid');
    assert.equal(body2.attemptStatus, 'paid');
    assert.equal(body2.reconciliationNote, 'duplicate-settlement');

    const attempt2 = harness.db.read('paymentAttempts/TLB-DUP-002');
    assert.equal(attempt2.status, 'paid');
    assert.equal(attempt2.duplicatePayment, true);
    assert.equal(attempt2.reconciliationNote, 'duplicate-settlement');
    assert.ok(attempt2.paidAt);

    const billAfter = harness.db.read('bills/bill-1');
    assert.equal(billAfter.status, 'paid');
    assert.equal(billAfter.paidOrderId, 'TLB-DUP-001');
    assert.equal(billAfter.paidAmountIdr, 15000);
    assert.equal(billAfter.duplicatePaymentDetected, true);
    assert.deepEqual(billAfter.duplicatePaidOrderIds, ['TLB-DUP-002']);
    assert.equal(billAfter.duplicatePaidCount, 1);
    assert.equal(billAfter.reconciliationNote, 'duplicate-settlement');

    // 4. Replay of Order 2 settlement webhook is idempotent and does not duplicate array entries.
    const replay2 = await fetch(`${harness.baseUrl}/api/payments/midtrans/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        order_id: 'TLB-DUP-002',
        status_code: '200',
        gross_amount: '15000.00',
        signature_key: signWebhook('TLB-DUP-002', '200', '15000.00'),
        transaction_status: 'settlement',
      }),
    });
    assert.equal(replay2.status, 200);
    const replayBody = await replay2.json();
    assert.equal(replayBody.ignored, 'already-paid');
    assert.equal(replayBody.duplicatePayment, true);
    assert.deepEqual(harness.db.read('bills/bill-1').duplicatePaidOrderIds, ['TLB-DUP-002']);

    // 5. Authoritative bill detail endpoint exposes duplicate flags for admin/owner reconciliation.
    const detailRes = await fetch(`${harness.baseUrl}/api/payments/bills/bill-1`, {
      headers: { Authorization: 'Bearer tok-admin' },
    });
    assert.equal(detailRes.status, 200);
    const detail = await detailRes.json();
    assert.equal(detail.bill.duplicatePaymentDetected, true);
    assert.deepEqual(detail.bill.duplicatePaidOrderIds, ['TLB-DUP-002']);
    const serializedAttempt2 = detail.attempts.find((a) => a.orderId === 'TLB-DUP-002');
    assert.equal(serializedAttempt2.status, 'paid');
    assert.equal(serializedAttempt2.duplicatePayment, true);
  } finally {
    await harness.close();
  }
});

function inboxDocs(db, uid) {
  const prefix = `users/${uid}/notifications/`;
  return [...db.store.entries()].filter(([path]) => path.startsWith(prefix));
}

function gatewayHarnessFetcher(getState, orderId) {
  return async (url) => {
    if (String(url).includes('/snap/v1/transactions')) {
      return new Response(
        JSON.stringify({ token: 'snap-n', redirect_url: 'https://app.sandbox.midtrans.com/snap/v4/redirection/snap-n' }),
        { status: 201, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response(JSON.stringify({ order_id: orderId, ...getState() }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };
}

async function postWebhook(baseUrl, orderId, statusCode, transactionStatus) {
  return fetch(`${baseUrl}/api/payments/midtrans/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      order_id: orderId,
      status_code: statusCode,
      gross_amount: '15000.00',
      signature_key: signWebhook(orderId, statusCode, '15000.00'),
      transaction_status: transactionStatus,
    }),
  });
}

test('SRS-22: payment notice rules and dedup key stay in sync with Cloud Functions', () => {
  assert.equal(paymentNotificationKey('bill-1', 'ORD-1', 'paid'), 'pay:bill-1:ORD-1:paid');
  assert.equal(functionsPaymentKey('bill-1', 'ORD-1', 'paid'), paymentNotificationKey('bill-1', 'ORD-1', 'paid'));
  // functions/delivery.mjs `inboxId` = sha256(`${eventKey}:${uid}`); the server must derive the same id.
  assert.equal(
    paymentInboxId('pay:bill-1:ORD-1:paid', 'alice'),
    createHash('sha256').update('pay:bill-1:ORD-1:paid:alice').digest('hex'),
  );

  const base = { billId: 'bill-1', orderId: 'ORD-1', studentUid: 'alice', amountIdr: 15000, previousStatus: 'pending' };
  const paid = buildPaymentNotification({
    ...base,
    nextStatus: 'paid',
    billAfter: { studentUid: 'alice', status: 'paid', paidOrderId: 'ORD-1', archiveLabel: 'Modul 1 · PPK' },
  });
  assert.equal(paid.uid, 'alice');
  assert.equal(paid.path, '/tagihan/bill-1');
  assert.match(paid.body, /Modul 1 · PPK · Rp 15\.000.*lunas/);

  const expired = buildPaymentNotification({
    ...base,
    nextStatus: 'expired',
    billAfter: { studentUid: 'alice', status: 'unpaid', activeOrderId: null },
  });
  assert.equal(expired.dedupKey, 'pay:bill-1:ORD-1:expired');

  assert.equal(buildPaymentNotification({ ...base, nextStatus: 'pending' }), null);
  assert.equal(buildPaymentNotification({ ...base, previousStatus: 'paid', nextStatus: 'paid' }), null);
  assert.equal(buildPaymentNotification({ ...base, nextStatus: 'paid', duplicatePayment: true }), null);
  assert.equal(
    buildPaymentNotification({ ...base, nextStatus: 'cancelled', gatewayStatus: 'bill-void', billAfter: { status: 'unpaid' } }),
    null,
  );
  assert.equal(
    buildPaymentNotification({
      ...base,
      nextStatus: 'expired',
      billAfter: { studentUid: 'alice', status: 'pending', activeOrderId: 'ORD-2' },
    }),
    null,
  );
  assert.equal(
    buildPaymentNotification({ ...base, nextStatus: 'failed', billAfter: { studentUid: 'alice', status: 'void' } }),
    null,
  );
  assert.equal(
    buildPaymentNotification({ ...base, nextStatus: 'paid', billAfter: { studentUid: 'mallory', status: 'paid' } }),
    null,
  );
  // D05: settled after void still informs the owner, with an archive note.
  assert.match(
    buildPaymentNotification({
      ...base,
      nextStatus: 'paid',
      billAfter: { studentUid: 'alice', status: 'void', paidOrderId: 'ORD-1' },
    }).body,
    /diarsipkan/,
  );
});

test('SRS-22: verified settlement writes exactly one inbox notice for the owner; replays and late callbacks add none', async () => {
  let state = { status_code: '201', transaction_status: 'pending', gross_amount: '15000.00', payment_type: 'qris' };
  const harness = await startHarness({
    orderIdFactory: () => 'TLB-NOTIF-001',
    midtransFetcher: gatewayHarnessFetcher(() => state, 'TLB-NOTIF-001'),
  });
  try {
    const checkout = await fetch(`${harness.baseUrl}/api/payments/checkout`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-alice', 'Content-Type': 'application/json' },
      body: JSON.stringify({ billId: 'bill-1' }),
    });
    assert.equal(checkout.status, 200);

    assert.equal((await postWebhook(harness.baseUrl, 'TLB-NOTIF-001', '201', 'pending')).status, 200);
    assert.equal(inboxDocs(harness.db, 'alice').length, 0, 'pending is not a final state');

    state = { ...state, status_code: '200', transaction_status: 'settlement', settlement_time: '2026-11-28 20:15:00' };
    const settled = await postWebhook(harness.baseUrl, 'TLB-NOTIF-001', '200', 'settlement');
    assert.equal(settled.status, 200);
    assert.equal((await settled.json()).billStatus, 'paid');

    const notices = inboxDocs(harness.db, 'alice');
    assert.equal(notices.length, 1);
    const [path, notice] = notices[0];
    assert.equal(
      path,
      `users/alice/notifications/${paymentInboxId(paymentNotificationKey('bill-1', 'TLB-NOTIF-001', 'paid'), 'alice')}`,
    );
    assert.equal(notice.type, 'payment-status');
    assert.equal(notice.path, '/tagihan/bill-1');
    assert.equal(notice.billId, 'bill-1');
    assert.equal(notice.targetId, 'TLB-NOTIF-001');
    assert.equal(notice.delivery, 'inbox-only');
    assert.ok(notice.createdAt instanceof FakeTimestamp);

    // Replay and an out-of-order expire after paid: ignored, no extra notice, still paid.
    await postWebhook(harness.baseUrl, 'TLB-NOTIF-001', '200', 'settlement');
    state = { ...state, status_code: '202', transaction_status: 'expire' };
    await postWebhook(harness.baseUrl, 'TLB-NOTIF-001', '202', 'expire');
    assert.equal(inboxDocs(harness.db, 'alice').length, 1);
    assert.equal(harness.db.read('bills/bill-1').status, 'paid');

    // Nobody else receives the notice.
    for (const uid of ['bob', 'admin', 'asisten']) assert.equal(inboxDocs(harness.db, uid).length, 0);
  } finally {
    await harness.close();
  }
});

test('SRS-22: expired active attempt notifies the owner that the bill can be paid again', async () => {
  let state = { status_code: '201', transaction_status: 'pending', gross_amount: '15000.00', payment_type: 'qris' };
  const harness = await startHarness({
    orderIdFactory: () => 'TLB-NOTIF-EXP',
    midtransFetcher: gatewayHarnessFetcher(() => state, 'TLB-NOTIF-EXP'),
  });
  try {
    await fetch(`${harness.baseUrl}/api/payments/checkout`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-alice', 'Content-Type': 'application/json' },
      body: JSON.stringify({ billId: 'bill-1' }),
    });
    await postWebhook(harness.baseUrl, 'TLB-NOTIF-EXP', '201', 'pending');
    state = { ...state, status_code: '202', transaction_status: 'expire' };
    const expired = await postWebhook(harness.baseUrl, 'TLB-NOTIF-EXP', '202', 'expire');
    assert.equal(expired.status, 200);
    assert.equal(harness.db.read('bills/bill-1').status, 'unpaid');
    const notices = inboxDocs(harness.db, 'alice');
    assert.equal(notices.length, 1);
    assert.equal(notices[0][1].title, 'Batas waktu pembayaran habis');
    assert.match(notices[0][1].body, /dapat dibayar ulang/);
  } finally {
    await harness.close();
  }
});

test('SRS-22: an inbox write failure never undoes a verified payment and the writer never throws', async () => {
  const warnings = [];
  const brokenDb = {
    doc() {
      throw new Error('firestore-unavailable');
    },
  };
  const writer = createPaymentInboxWriter({
    db: brokenDb,
    FieldValue: FakeFieldValue,
    logger: { warn: (message) => warnings.push(message) },
  });
  assert.equal(await writer({ uid: 'alice', dedupKey: 'pay:x:y:paid', body: 'x' }), 'failed');
  assert.equal(await writer(null), 'skipped');
  const disabled = createPaymentInboxWriter({ db: brokenDb, FieldValue: FakeFieldValue, enabled: false });
  assert.equal(await disabled({ uid: 'alice', dedupKey: 'pay:x:y:paid', body: 'x' }), 'skipped');

  let state = { status_code: '201', transaction_status: 'pending', gross_amount: '15000.00', payment_type: 'qris' };
  const harness = await startHarness({
    orderIdFactory: () => 'TLB-NOTIF-FAIL',
    midtransFetcher: gatewayHarnessFetcher(() => state, 'TLB-NOTIF-FAIL'),
    notifyPaymentStatus: writer,
  });
  try {
    await fetch(`${harness.baseUrl}/api/payments/checkout`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-alice', 'Content-Type': 'application/json' },
      body: JSON.stringify({ billId: 'bill-1' }),
    });
    state = { ...state, status_code: '200', transaction_status: 'settlement', settlement_time: '2026-11-28 20:15:00' };
    const settled = await postWebhook(harness.baseUrl, 'TLB-NOTIF-FAIL', '200', 'settlement');
    assert.equal(settled.status, 200);
    assert.equal(harness.db.read('bills/bill-1').status, 'paid');
    assert.equal(harness.db.read('paymentAttempts/TLB-NOTIF-FAIL').status, 'paid');
    assert.equal(inboxDocs(harness.db, 'alice').length, 0);
    assert.ok(warnings.some((message) => message.includes('pay:bill-1:TLB-NOTIF-FAIL:paid')));
  } finally {
    await harness.close();
  }
});

test('SRS-22: inbox writer skips non-practitioner recipients and is idempotent per dedup key', async () => {
  const db = createFakeFirestore({
    'users/alice': { role: 'praktikan' },
    'users/admin': { role: 'admin' },
  });
  const writer = createPaymentInboxWriter({ db, FieldValue: FakeFieldValue });
  const notice = {
    uid: 'alice',
    type: 'payment-status',
    title: 'Pembayaran denda terverifikasi',
    body: 'Lunas',
    path: '/tagihan/bill-1',
    billId: 'bill-1',
    targetId: 'ORD-1',
    dedupKey: 'pay:bill-1:ORD-1:paid',
  };
  assert.equal(await writer(notice), 'written');
  assert.equal(await writer(notice), 'exists');
  assert.equal(await writer({ ...notice, uid: 'admin' }), 'skipped');
  assert.equal(await writer({ ...notice, uid: 'ghost' }), 'skipped');
  assert.equal(inboxDocs(db, 'alice').length, 1);
  assert.equal(inboxDocs(db, 'admin').length, 0);
});

test('SRS-18: late Midtrans settlement after attendance-correction void sets attendanceCorrectionReviewRequired for refund review', async () => {
  let state = {
    status_code: '201',
    transaction_status: 'pending',
    gross_amount: '15000.00',
    payment_type: 'qris',
  };
  const harness = await startHarness({
    orderIdFactory: () => 'TLB-CORR-001',
    midtransFetcher: gatewayHarnessFetcher(() => state, 'TLB-CORR-001'),
  });

  try {
    // 1. Student starts checkout while bill is unpaid -> becomes pending with active order.
    const checkoutRes = await fetch(`${harness.baseUrl}/api/payments/checkout`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-alice', 'Content-Type': 'application/json' },
      body: JSON.stringify({ billId: 'bill-1', idempotencyKey: 'corr-1' }),
    });
    assert.equal(checkoutRes.status, 200);
    assert.equal(harness.db.read('bills/bill-1').status, 'pending');
    assert.equal(harness.db.read('bills/bill-1').activeOrderId, 'TLB-CORR-001');

    // 2. Assistant corrects late attendance to excused -> Cloud Function voids pending bill and clears active checkout.
    const pendingBill = harness.db.read('bills/bill-1');
    harness.db.write('bills/bill-1', {
      ...pendingBill,
      status: 'void',
      voidReason: 'attendance-corrected-to-excused',
      voidedAt: FakeTimestamp.fromMillis(1_764_300_020_000),
      activeOrderId: null,
      activeAttemptId: null,
      activeSnapToken: null,
      activeCheckoutUrl: null,
      activeAttemptExpiresAt: null,
      checkoutClaim: null,
    });

    // 3. Previously opened Midtrans order settles after the bill was voided.
    state = {
      ...state,
      status_code: '200',
      transaction_status: 'settlement',
      settlement_time: '2026-11-28 20:30:00',
    };
    const webhookRes = await postWebhook(harness.baseUrl, 'TLB-CORR-001', '200', 'settlement');
    assert.equal(webhookRes.status, 200);
    const webhookBody = await webhookRes.json();
    assert.equal(webhookBody.billStatus, 'void');
    assert.equal(webhookBody.reconciliationNote, 'settled-after-void');
    assert.equal(webhookBody.attendanceCorrectionReviewRequired, true);

    const storedBill = harness.db.read('bills/bill-1');
    assert.equal(storedBill.status, 'void');
    assert.equal(storedBill.voidReason, 'attendance-corrected-to-excused');
    assert.equal(storedBill.paidOrderId, 'TLB-CORR-001');
    assert.equal(storedBill.paidAmountIdr, 15000);
    assert.equal(storedBill.reconciliationNote, 'settled-after-void');
    assert.equal(storedBill.attendanceCorrectionReviewRequired, true);
    assert.ok(storedBill.attendanceCorrectedAt);

    // 4. Bill detail endpoint exposes both flags so BillDetailScreen renders the refund review notice.
    const detailRes = await fetch(`${harness.baseUrl}/api/payments/bills/bill-1`, {
      headers: { Authorization: 'Bearer tok-alice' },
    });
    assert.equal(detailRes.status, 200);
    const detailBody = await detailRes.json();
    assert.equal(detailBody.bill.status, 'void');
    assert.equal(detailBody.bill.voidReason, 'attendance-corrected-to-excused');
    assert.equal(detailBody.bill.reconciliationNote, 'settled-after-void');
    assert.equal(detailBody.bill.attendanceCorrectionReviewRequired, true);
  } finally {
    await harness.close();
  }
});

test('unified Vercel server exposes /healthz, /api/attendance, /api/asprak-assignments, /api/practicum, and /permission/classify safely', async () => {
  const aiCalls = [];
  const db = createFakeFirestore({
    'users/alice': { role: 'praktikan', name: 'Alice', number: '240101' },
    'permissions/ses-1_alice': {
      userId: 'alice',
      reason: 'Saya sedang sakit demam tinggi sejak semalam dan perlu istirahat.',
      aiConsent: true,
      aiStatus: 'processing',
      aiClassifiedAt: FakeTimestamp.fromMillis(Date.now() - 2_000),
    },
  });
  const auth = {
    verifyIdToken: async (token) => {
      if (token === 'tok-alice') return { uid: 'alice' };
      throw new Error('invalid');
    },
  };
  const app = createPaymentApp({
    db,
    auth,
    midtrans: null,
    fieldValue: FakeFieldValue,
    timestamp: FakeTimestamp,
    lateFeeAmountIdr: 15000,
    pushSender: null,
    permissionAi: {
      baseUrl: 'https://ai.example.test/v1',
      apiKey: 'test-ai-key',
      model: 'test-model',
      fetcher: async (url, init) => {
        aiCalls.push({ url: String(url), body: JSON.parse(init.body) });
        return new Response(
          JSON.stringify({
            choices: [
              {
                finish_reason: 'stop',
                message: { content: JSON.stringify({ category: 'sakit', sentiment: 'negatif' }) },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    },
  });
  const srv = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${srv.address().port}`;
  try {
    const root = await (await fetch(`${baseUrl}/`)).json();
    assert.equal(root.ok, true);
    assert.equal(root.service, 'techlab-payment-sandbox');
    assert.equal(root.healthz, '/healthz');

    const health = await (await fetch(`${baseUrl}/healthz`)).json();
    assert.equal(health.ok, true);
    assert.equal(health.attendanceConfigured, true);
    assert.equal(health.lateFeeAmountIdr, 15000);
    assert.equal(health.permissionAiConfigured, true);
    assert.equal(health.notificationsEnabled, true);
    assert.equal(health.practicumOpsEnabled, true);
    assert.equal(health.asprakAssignmentsEnabled, true);

    // /api/attendance, /api/practicum, and /api/asprak-assignments all enforce auth
    const unauthAtt = await fetch(`${baseUrl}/api/attendance/submit-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(unauthAtt.status, 401);

    const unauthDelete = await fetch(`${baseUrl}/api/practicum/schedules/sch-1/delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(unauthDelete.status, 401);

    // /permission/classify verifies owner + processing state and returns structured AI result
    const aiRes = await fetch(`${baseUrl}/permission/classify`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer tok-alice',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ permissionId: 'ses-1_alice' }),
    });
    assert.equal(aiRes.status, 200);
    const aiBody = await aiRes.json();
    assert.equal(aiBody.aiStatus, 'completed');
    assert.equal(aiBody.aiCategory, 'sakit');
    assert.equal(aiBody.aiSentiment, 'negatif');
    assert.equal(aiCalls.length, 1);
  } finally {
    await new Promise((resolve) => srv.close(resolve));
  }
});

test('SRS-22: stalled or late-rejecting payment notification never blocks webhook settlement or causes unhandled rejection', async () => {
  const unhandled = [];
  const onUnhandled = (reason) => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);
  let state = { status_code: '201', transaction_status: 'pending', gross_amount: '15000.00', payment_type: 'qris' };
  const harness = await startHarness({
    orderIdFactory: () => 'TLB-NOTIF-SLOW',
    midtransFetcher: gatewayHarnessFetcher(() => state, 'TLB-NOTIF-SLOW'),
    paymentNotificationTimeoutMs: 40,
    notifyPaymentStatus: () =>
      new Promise((_, reject) => {
        setTimeout(() => reject(new Error('late-payment-push-boom')), 120);
      }),
  });
  try {
    await fetch(`${harness.baseUrl}/api/payments/checkout`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-alice', 'Content-Type': 'application/json' },
      body: JSON.stringify({ billId: 'bill-1' }),
    });
    state = { ...state, status_code: '200', transaction_status: 'settlement', settlement_time: '2026-11-28 20:15:00' };
    const started = Date.now();
    const settled = await postWebhook(harness.baseUrl, 'TLB-NOTIF-SLOW', '200', 'settlement');
    const elapsed = Date.now() - started;
    assert.equal(settled.status, 200);
    assert.ok(elapsed < 1000, `expected bounded payment notification wait, took ${elapsed}ms`);
    assert.equal(harness.db.read('bills/bill-1').status, 'paid');
    assert.equal(harness.db.read('paymentAttempts/TLB-NOTIF-SLOW').status, 'paid');
    await new Promise((resolve) => setTimeout(resolve, 160));
    assert.equal(unhandled.length, 0);
  } finally {
    process.off('unhandledRejection', onUnhandled);
    await harness.close();
  }
});
