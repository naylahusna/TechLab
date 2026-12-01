import { Redirect, useLocalSearchParams } from 'expo-router';

import { useAuth } from '../../features/auth/AuthProvider';
import { BillDetailScreen } from '../../features/payment/BillDetailScreen';

export default function BillDetailRoute() {
  const { billId } = useLocalSearchParams<{ billId?: string }>();
  const { profile } = useAuth();
  return typeof billId === 'string' && profile ? (
    <BillDetailScreen key={`${profile.uid}:${billId}`} billId={billId} />
  ) : (
    <Redirect href="/tagihan" />
  );
}
