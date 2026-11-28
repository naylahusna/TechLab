import { Redirect } from 'expo-router';

import { useAuth } from '../../features/auth/AuthProvider';
import { BillListScreen } from '../../features/payment/BillListScreen';

export default function BillListRoute() {
  const { profile } = useAuth();
  if (!profile) return <Redirect href="/" />;
  return <BillListScreen />;
}
