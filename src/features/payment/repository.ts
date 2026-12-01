import {
  collection,
  doc,
  onSnapshot,
  query,
  where,
  type Firestore,
  type Unsubscribe,
} from 'firebase/firestore';

import { getFirebaseFirestore } from '../../services/firebase/firestore';
import {
  parseAttemptDocument,
  parseBillDocument,
  type PaymentAttempt,
  type PaymentBill,
} from './types';

function billSortWeight(status: PaymentBill['status']): number {
  switch (status) {
    case 'pending':
      return 0;
    case 'unpaid':
      return 1;
    case 'failed':
    case 'expired':
      return 2;
    case 'paid':
      return 3;
    case 'void':
    case 'cancelled':
      return 4;
  }
}

function sortBills(bills: PaymentBill[]): PaymentBill[] {
  return [...bills].sort((a, b) => {
    const weightDiff = billSortWeight(a.status) - billSortWeight(b.status);
    if (weightDiff !== 0) return weightDiff;
    const aMs = a.createdAt?.getTime() ?? 0;
    const bMs = b.createdAt?.getTime() ?? 0;
    return bMs - aMs;
  });
}

function sortAttempts(attempts: PaymentAttempt[]): PaymentAttempt[] {
  return [...attempts].sort((a, b) => {
    const aMs = a.createdAt?.getTime() ?? 0;
    const bMs = b.createdAt?.getTime() ?? 0;
    return bMs - aMs;
  });
}

export function subscribeMyBills(
  studentUid: string,
  onData: (bills: PaymentBill[], fromCache: boolean) => void,
  onError: (error: unknown) => void,
  db: Firestore = getFirebaseFirestore(),
): Unsubscribe {
  const q = query(collection(db, 'bills'), where('studentUid', '==', studentUid));
  return onSnapshot(
    q,
    { includeMetadataChanges: true },
    (snapshot) => {
      const bills = snapshot.docs.map((item) =>
        parseBillDocument(item.id, item.data() as Record<string, unknown>),
      );
      onData(sortBills(bills), snapshot.metadata.fromCache);
    },
    onError,
  );
}

export function subscribeBill(
  billId: string,
  onData: (bill: PaymentBill | null, fromCache: boolean) => void,
  onError: (error: unknown) => void,
  db: Firestore = getFirebaseFirestore(),
): Unsubscribe {
  return onSnapshot(
    doc(db, 'bills', billId),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!snapshot.exists()) {
        onData(null, snapshot.metadata.fromCache);
        return;
      }
      onData(
        parseBillDocument(snapshot.id, snapshot.data() as Record<string, unknown>),
        snapshot.metadata.fromCache,
      );
    },
    onError,
  );
}

export function subscribeBillAttempts(
  billId: string,
  viewerUid: string,
  isAdmin: boolean,
  onData: (attempts: PaymentAttempt[], fromCache: boolean) => void,
  onError: (error: unknown) => void,
  db: Firestore = getFirebaseFirestore(),
): Unsubscribe {
  // Practitioner queries stay scoped to studentUid (matching Firestore rules without a composite index)
  // and filter billId locally; admins can query directly by billId.
  const q = isAdmin
    ? query(collection(db, 'paymentAttempts'), where('billId', '==', billId))
    : query(collection(db, 'paymentAttempts'), where('studentUid', '==', viewerUid));

  return onSnapshot(
    q,
    { includeMetadataChanges: true },
    (snapshot) => {
      const attempts = snapshot.docs
        .map((item) => parseAttemptDocument(item.id, item.data() as Record<string, unknown>))
        .filter((attempt) => attempt.billId === billId);
      onData(sortAttempts(attempts), snapshot.metadata.fromCache);
    },
    onError,
  );
}
