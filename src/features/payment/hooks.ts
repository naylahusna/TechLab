import { useCallback, useEffect, useState } from 'react';

import { useAuth } from '../auth/AuthProvider';
import { subscribeBill, subscribeBillAttempts, subscribeMyBills } from './repository';
import type { PaymentAttempt, PaymentBill } from './types';

function firestoreErrorMessage(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code: unknown }).code)
      : '';
  if (code === 'permission-denied') {
    return 'Kamu tidak memiliki akses untuk melihat data tagihan ini.';
  }
  if (code === 'unavailable') {
    return 'Koneksi ke server terputus. Periksa jaringan internet kamu lalu coba lagi.';
  }
  return 'Gagal memuat data tagihan dari Firestore.';
}

type BillsResource = {
  status: 'loading' | 'ready' | 'error';
  data: PaymentBill[];
  cached: boolean;
  error: string | null;
  retry: () => void;
};

export function useMyBills(): BillsResource {
  const { profile } = useAuth();
  const uid = profile?.uid ?? null;
  const [attempt, setAttempt] = useState(0);
  const activeKey = uid ? `${uid}:${attempt}` : '';
  const [snapshot, setSnapshot] = useState<{
    key: string;
    status: 'ready' | 'error';
    data: PaymentBill[];
    cached: boolean;
    error: string | null;
  } | null>(null);

  useEffect(() => {
    if (!uid) return;
    const key = `${uid}:${attempt}`;
    return subscribeMyBills(
      uid,
      (bills, cached) => {
        setSnapshot({ key, status: 'ready', data: bills, cached, error: null });
      },
      (error) => {
        setSnapshot({
          key,
          status: 'error',
          data: [],
          cached: false,
          error: firestoreErrorMessage(error),
        });
      },
    );
  }, [uid, attempt]);

  const retry = useCallback(() => setAttempt((count) => count + 1), []);
  if (!uid) {
    return { status: 'ready', data: [], cached: false, error: null, retry };
  }
  if (!snapshot || snapshot.key !== activeKey) {
    return { status: 'loading', data: [], cached: false, error: null, retry };
  }
  return {
    status: snapshot.status,
    data: snapshot.data,
    cached: snapshot.cached,
    error: snapshot.error,
    retry,
  };
}

type BillDetailResource = {
  status: 'loading' | 'ready' | 'error';
  bill: PaymentBill | null;
  attempts: PaymentAttempt[];
  attemptsStatus: 'loading' | 'ready' | 'error';
  attemptsError: string | null;
  cached: boolean;
  error: string | null;
  retry: () => void;
};

export function useBillDetail(billId: string): BillDetailResource {
  const { profile, isLabAdmin } = useAuth();
  const uid = profile?.uid ?? null;
  const [attempt, setAttempt] = useState(0);
  const activeKey = uid && billId ? `${uid}:${billId}:${isLabAdmin ? 1 : 0}:${attempt}` : '';
  const [billSnapshot, setBillSnapshot] = useState<{
    key: string;
    status: 'ready' | 'error';
    data: PaymentBill | null;
    cached: boolean;
    error: string | null;
  } | null>(null);
  const [attemptsSnapshot, setAttemptsSnapshot] = useState<{
    key: string;
    status: 'ready' | 'error';
    error: string | null;
    data: PaymentAttempt[];
    cached: boolean;
  } | null>(null);

  useEffect(() => {
    if (!uid || !billId) return;
    const key = `${uid}:${billId}:${isLabAdmin ? 1 : 0}:${attempt}`;
    const unsubBill = subscribeBill(
      billId,
      (bill, cached) => {
        setBillSnapshot({ key, status: 'ready', data: bill, cached, error: null });
      },
      (error) => {
        setBillSnapshot({
          key,
          status: 'error',
          data: null,
          cached: false,
          error: firestoreErrorMessage(error),
        });
      },
    );
    const unsubAttempts = subscribeBillAttempts(
      billId,
      uid,
      isLabAdmin,
      (attempts, cached) => {
        setAttemptsSnapshot({ key, data: attempts, cached, status: 'ready', error: null });
      },
      (error) => {
        // Keep the bill usable, but distinguish a failed history query from an empty history.
        setAttemptsSnapshot((previous) => ({
          key, status: 'error', error: firestoreErrorMessage(error),
          data: previous?.key === key ? previous.data : [],
          cached: previous?.key === key ? previous.cached : false,
        }));
      },
    );
    return () => {
      unsubBill();
      unsubAttempts();
    };
  }, [billId, uid, isLabAdmin, attempt]);

  const retry = useCallback(() => setAttempt((count) => count + 1), []);
  if (!uid || !billId) {
    return { status: 'ready', bill: null, attempts: [], attemptsStatus: 'ready', attemptsError: null, cached: false, error: null, retry };
  }
  const currentAttempts =
    attemptsSnapshot && attemptsSnapshot.key === activeKey
      ? attemptsSnapshot
      : { data: [], cached: false, status: 'loading' as const, error: null };
  if (!billSnapshot || billSnapshot.key !== activeKey) {
    return {
      status: 'loading',
      bill: null,
      attempts: currentAttempts.data,
      attemptsStatus: currentAttempts.status,
      attemptsError: currentAttempts.error,
      cached: currentAttempts.cached,
      error: null,
      retry,
    };
  }
  return {
    status: billSnapshot.status,
    bill: billSnapshot.data,
    attempts: currentAttempts.data,
    attemptsStatus: currentAttempts.status,
    attemptsError: currentAttempts.error,
    cached: billSnapshot.cached || currentAttempts.cached,
    error: billSnapshot.error,
    retry,
  };
}
