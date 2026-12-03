import { applicationDefault, cert, getApp, getApps, initializeApp } from 'firebase-admin/app';
import { FieldValue, getFirestore, Timestamp } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import cors from 'cors';
import dotenv from 'dotenv';
import express from 'express';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createAttendanceRouter, attendanceErrorHandler } from './attendance-api.mjs';
import { createAsprakAssignmentRouter } from './asprak-assignments.mjs';
import { createBillCreatedNotifier, sendExpoPush } from './notifications-api.mjs';

export function createAttendanceApp({ db, auth, fieldValue = FieldValue, timestamp = Timestamp, lateFeeAmountIdr = null, publicAppUrl, allowedOrigins, qrGenerator, notifyBillCreated = null, billNotificationTimeoutMs }) {
  const app = express();
  const origins = new Set((allowedOrigins ?? []).map((item) => item.trim()).filter(Boolean));
  app.disable('x-powered-by');
  app.use(cors({ origin: (origin, callback) => {
    if (!origin || origins.has(origin)) return callback(null, true);
    return callback(new Error('Origin tidak diizinkan.'));
  }, methods: ['GET', 'POST', 'OPTIONS'], allowedHeaders: ['Authorization', 'Content-Type'], maxAge: 600 }));
  app.use(express.json({ limit: '16kb' }));
  app.get('/healthz', (_req, res) => res.json({ ok: true }));
  app.use('/api/attendance', createAttendanceRouter({ db, auth, FieldValue: fieldValue, Timestamp: timestamp, lateFeeAmountIdr, publicAppUrl, qrGenerator, notifyBillCreated, ...(billNotificationTimeoutMs !== undefined ? { billNotificationTimeoutMs } : {}) }));
  app.use('/api/asprak-assignments', createAsprakAssignmentRouter({ db, auth, FieldValue: fieldValue }));
  app.use(attendanceErrorHandler);
  return app;
}

export function startAttendanceServer(env = process.env) {
  const envPath = resolve(env.ATTENDANCE_ENV_FILE || '.env');
  dotenv.config({ path: envPath });
  const projectId = env.FIREBASE_PROJECT_ID || env.EXPO_PUBLIC_FIREBASE_PROJECT_ID;
  if (!projectId) throw new Error('Isi FIREBASE_PROJECT_ID di server/.env.');
  const serviceAccountPath = env.FIREBASE_SERVICE_ACCOUNT_PATH;
  const credential = serviceAccountPath
    ? cert(JSON.parse(readFileSync(resolve(serviceAccountPath), 'utf8')))
    : applicationDefault();
  const firebaseApp = getApps().length ? getApp() : initializeApp({ credential, projectId });
  const origins = [env.FRONTEND_URL, ...(env.CORS_ALLOWED_ORIGINS ?? '').split(',')].filter(Boolean);
  if (!origins.length) throw new Error('Isi FRONTEND_URL atau CORS_ALLOWED_ORIGINS di server/.env.');
  const feeRaw = env.LATE_ATTENDANCE_FEE_IDR?.trim();
  const lateFeeAmountIdr =
    feeRaw === '0' || feeRaw?.toLowerCase() === 'off'
      ? null
      : typeof feeRaw === 'string' && /^\d+$/.test(feeRaw) && Number.isSafeInteger(Number(feeRaw)) && Number(feeRaw) > 0
        ? Number(feeRaw)
        : 15000;
  const db = getFirestore(firebaseApp);
  const notificationsEnabled = (env.NOTIFICATIONS_SERVER_DISPATCH ?? 'on').trim().toLowerCase() !== 'off';
  const pushSender = (env.EXPO_PUSH_DELIVERY ?? 'on').trim().toLowerCase() !== 'off' ? sendExpoPush : null;
  const app = createAttendanceApp({
    db,
    auth: getAuth(firebaseApp),
    lateFeeAmountIdr,
    publicAppUrl: env.PUBLIC_APP_URL || 'techlab://attendance',
    allowedOrigins: origins,
    notifyBillCreated: createBillCreatedNotifier({
      db,
      FieldValue,
      enabled: notificationsEnabled,
      pushSender,
    }),
  });
  const port = Number(env.PORT || 8788);
  const host = env.HOST || '0.0.0.0';
  const server = app.listen(port, host, () => console.log(`Attendance API listening on http://${host}:${port}`));
  server.on('error', (error) => { console.error('Attendance API failed to start:', error.message); process.exitCode = 1; });
  return server;
}
