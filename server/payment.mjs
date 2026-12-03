import dns from 'node:dns';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import dotenv from 'dotenv';
import express from 'express';
import { applicationDefault, cert, getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, getFirestore, Timestamp } from 'firebase-admin/firestore';
import { createAsprakAssignmentRouter } from './asprak-assignments.mjs';
import { createAttendanceRouter } from './attendance-api.mjs';
import { createMidtransClient, MIDTRANS_SANDBOX_API_URL, MIDTRANS_SANDBOX_SNAP_URL } from './midtrans.mjs';
import {
  createBillCreatedNotifier,
  createNotificationsRouter,
  sendExpoPush,
} from './notifications-api.mjs';
import { createPaymentRouter, paymentErrorHandler } from './payment-api.mjs';
import { createPaymentInboxWriter } from './payment-notifications.mjs';
import { createPermissionAiRouter } from './permission-ai.mjs';
import {
  createPracticumOpsRouter,
  reconcileLateBillForOverride,
} from './practicum-ops.mjs';

dns.setDefaultResultOrder('ipv4first');

const here = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(here, '..');
const DEFAULT_LATE_FEE_IDR = 15000;

function findServiceAccountPath(env) {
  if (env.FIREBASE_SERVICE_ACCOUNT_PATH) return resolve(here, env.FIREBASE_SERVICE_ACCOUNT_PATH);
  if (env.GOOGLE_APPLICATION_CREDENTIALS) return resolve(env.GOOGLE_APPLICATION_CREDENTIALS);
  const inRoot = readdirSync(rootDir).find(
    (name) => name.endsWith('.json') && (name.includes('firebase-adminsdk') || name.includes('service-account')),
  );
  return inRoot ? resolve(rootDir, inRoot) : null;
}

export function createPaymentApp({
  db,
  auth,
  midtrans,
  fieldValue = FieldValue,
  timestamp = Timestamp,
  allowedOrigins = [],
  finishUrl,
  now,
  orderIdFactory,
  notifyPaymentStatus,
  paymentNotificationTimeoutMs,
  lateFeeAmountIdr = DEFAULT_LATE_FEE_IDR,
  publicAppUrl = 'techlab://attendance',
  qrGenerator,
  permissionAi = null,
  notificationsEnabled = true,
  notificationsDispatchEnabled,
  pushSender = sendExpoPush,
  notifyBillCreated = null,
  billNotificationTimeoutMs,
}) {
  const app = express();
  const resolvedNotificationsEnabled =
    notificationsDispatchEnabled !== undefined ? notificationsDispatchEnabled : notificationsEnabled;
  const origins = new Set(allowedOrigins.map((item) => item.trim()).filter(Boolean));
  const permissionAiConfigured = Boolean(
    permissionAi?.baseUrl?.trim() && permissionAi?.apiKey?.trim() && permissionAi?.model?.trim(),
  );
  const resolvedBillCreatedNotifier =
    notifyBillCreated ??
    createBillCreatedNotifier({
      db,
      FieldValue: fieldValue,
      enabled: resolvedNotificationsEnabled,
      pushSender,
    });

  app.disable('x-powered-by');
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || !origins.size || origins.has(origin)) return callback(null, true);
        return callback(new Error('Origin tidak diizinkan.'));
      },
      methods: ['GET', 'POST', 'OPTIONS'],
      allowedHeaders: ['Authorization', 'Content-Type'],
      maxAge: 600,
    }),
  );
  app.use(express.json({ limit: '32kb' }));
  app.get('/', (_req, res) =>
    res.json({
      ok: true,
      service: 'techlab-payment-sandbox',
      message: 'TechLab API is running.',
      healthz: '/healthz',
    }),
  );
  app.get('/healthz', (_req, res) =>
    res.json({
      ok: true,
      service: 'techlab-payment-sandbox',
      midtransConfigured: !!midtrans,
      attendanceConfigured: true,
      lateFeeAmountIdr,
      permissionAiConfigured,
      notificationsEnabled: resolvedNotificationsEnabled,
      practicumOpsEnabled: true,
      asprakAssignmentsEnabled: true,
    }),
  );
  app.use(
    '/api/payments',
    createPaymentRouter({
      db,
      auth,
      midtrans,
      FieldValue: fieldValue,
      Timestamp: timestamp,
      finishUrl,
      now,
      orderIdFactory,
      notifyPaymentStatus,
      ...(paymentNotificationTimeoutMs !== undefined ? { paymentNotificationTimeoutMs } : {}),
    }),
  );
  app.use(
    '/api/attendance',
    createAttendanceRouter({
      db,
      auth,
      FieldValue: fieldValue,
      Timestamp: timestamp,
      lateFeeAmountIdr,
      publicAppUrl,
      ...(qrGenerator ? { qrGenerator } : {}),
      notifyBillCreated: resolvedBillCreatedNotifier,
      ...(billNotificationTimeoutMs !== undefined ? { billNotificationTimeoutMs } : {}),
    }),
  );
  app.use(
    '/api/asprak-assignments',
    createAsprakAssignmentRouter({
      db,
      auth,
      FieldValue: fieldValue,
    }),
  );
  app.use(
    '/api/notifications',
    createNotificationsRouter({
      db,
      auth,
      FieldValue: fieldValue,
      enabled: resolvedNotificationsEnabled,
      pushSender,
      onAttendanceManualOverride: (override) =>
        reconcileLateBillForOverride(db, null, override, { FieldValue: fieldValue }),
    }),
  );
  app.use(
    '/api/practicum',
    createPracticumOpsRouter({
      db,
      auth,
      FieldValue: fieldValue,
      notificationsEnabled: resolvedNotificationsEnabled,
      pushSender,
    }),
  );
  app.use(
    '/permission',
    createPermissionAiRouter({
      db,
      auth,
      baseUrl: permissionAi?.baseUrl,
      apiKey: permissionAi?.apiKey,
      model: permissionAi?.model,
      fetcher: permissionAi?.fetcher,
      timeoutMs: permissionAi?.timeoutMs,
      maxRequestsPerMinute: permissionAi?.maxRequestsPerMinute,
    }),
  );
  app.use(paymentErrorHandler);
  return app;
}

function resolveFirebaseCredential(env) {
  const inlineJson = env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (inlineJson) {
    const raw = inlineJson.startsWith('{')
      ? inlineJson
      : Buffer.from(inlineJson, 'base64').toString('utf8');
    const parsed = JSON.parse(raw);
    if (typeof parsed.private_key === 'string') {
      parsed.private_key = parsed.private_key.replace(/\\n/g, '\n');
    }
    return cert(parsed);
  }
  const serviceAccountPath = findServiceAccountPath(env);
  if (serviceAccountPath) {
    return cert(JSON.parse(readFileSync(serviceAccountPath, 'utf8')));
  }
  return applicationDefault();
}

function parseLateFeeAmountIdr(raw) {
  if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) {
    const parsed = Number(raw.trim());
    if (Number.isSafeInteger(parsed) && parsed > 0) return parsed;
  }
  return DEFAULT_LATE_FEE_IDR;
}

export function buildPaymentAppFromEnv(env = process.env, { requireMidtransKey = true } = {}) {
  for (const candidate of [
    env.PAYMENT_ENV_FILE,
    resolve(here, '.env'),
    resolve(rootDir, '.env.payment.local'),
    resolve(rootDir, '.env.ai.local'),
  ]) {
    if (candidate && existsSync(candidate)) dotenv.config({ path: candidate, processEnv: env });
  }
  const projectId = env.FIREBASE_PROJECT_ID || env.EXPO_PUBLIC_FIREBASE_PROJECT_ID || 'techlab-naylahusna-2026';
  const credential = resolveFirebaseCredential(env);
  const firebaseApp = getApps().length ? getApp() : initializeApp({ credential, projectId });

  const serverKey = env.MIDTRANS_SERVER_KEY?.trim();
  if (!serverKey && requireMidtransKey) {
    throw new Error(
      'Isi MIDTRANS_SERVER_KEY (Sandbox) di server/.env atau .env.payment.local sebelum menjalankan server pembayaran.',
    );
  }
  const midtrans = serverKey
    ? createMidtransClient({
        serverKey,
        signatureSecretKey: env.MIDTRANS_SIGNATURE_SECRET_KEY?.trim() || undefined,
        snapUrl: env.MIDTRANS_SNAP_URL || MIDTRANS_SANDBOX_SNAP_URL,
        apiBaseUrl: env.MIDTRANS_API_BASE_URL || MIDTRANS_SANDBOX_API_URL,
      })
    : null;

  const origins = [env.FRONTEND_URL, ...(env.CORS_ALLOWED_ORIGINS ?? '').split(',')].filter(Boolean);
  const db = getFirestore(firebaseApp);
  const notificationsEnabled = (env.NOTIFICATIONS_SERVER_DISPATCH ?? 'on').trim().toLowerCase() !== 'off';
  const paymentInboxEnabled = (env.PAYMENT_INBOX_NOTIFICATIONS ?? 'on').trim().toLowerCase() !== 'off';
  const pushSender = (env.EXPO_PUSH_DELIVERY ?? 'on').trim().toLowerCase() !== 'off' ? sendExpoPush : null;

  return createPaymentApp({
    db,
    auth: getAuth(firebaseApp),
    midtrans,
    allowedOrigins: origins,
    finishUrl: env.MIDTRANS_FINISH_URL || undefined,
    lateFeeAmountIdr: parseLateFeeAmountIdr(env.LATE_ATTENDANCE_FEE_IDR),
    publicAppUrl: env.PUBLIC_APP_URL || 'techlab://attendance',
    permissionAi: {
      baseUrl: env.PERMISSION_AI_BASE_URL,
      apiKey: env.PERMISSION_AI_API_KEY,
      model: env.PERMISSION_AI_MODEL,
    },
    notificationsEnabled,
    pushSender,
    // SRS-22 / D06: set to 'off' once Cloud Functions (Blaze) own payment notifications and push.
    notifyPaymentStatus: createPaymentInboxWriter({
      db,
      FieldValue,
      enabled: paymentInboxEnabled,
      pushSender,
    }),
    notifyBillCreated: createBillCreatedNotifier({
      db,
      FieldValue,
      enabled: notificationsEnabled,
      pushSender,
    }),
  });
}

export function startPaymentServer(env = process.env) {
  const app = buildPaymentAppFromEnv(env, { requireMidtransKey: true });

  const port = Number(env.PAYMENT_PORT || env.PORT || 8789);
  const host = env.PAYMENT_HOST || env.HOST || '0.0.0.0';
  const server = app.listen(port, host, () => {
    console.log(`TechLab Unified Cloud API listening on http://${host}:${port}`);
    console.log(`Webhook endpoint: POST http://${host}:${port}/api/payments/midtrans/webhook`);
  });
  server.on('error', (error) => {
    console.error('Payment API failed to start:', error.message);
    process.exitCode = 1;
  });
  return server;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    startPaymentServer();
  } catch (error) {
    console.error('Payment API configuration error:', error.message);
    process.exitCode = 1;
  }
}
