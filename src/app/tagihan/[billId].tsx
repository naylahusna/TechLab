import { Redirect, useLocalSearchParams } from 'expo-router';

import { routeRedirectForRole } from '../../core/navigation';
import { useAuth } from '../../features/auth/AuthProvider';
import { BillDetailScreen } from '../../features/payment/BillDetailScreen';

export default function BillDetailRoute() {
  const { billId } = useLocalSearchParams<{ billId?: string }>();
  const { profile } = useAuth();
  // Praktikan opens their own bill; Aslab opens bills from the dashboard (SRS-20). Asprak has no access.
  const redirect = routeRedirectForRole(profile?.role, 'practitioner-or-aslab');
  if (redirect) return <Redirect href={redirect} />;
  if (typeof billId !== 'string' || !profile) return <Redirect href="/tagihan" />;
  return <BillDetailScreen key={`${profile.uid}:${billId}`} billId={billId} />;
}
