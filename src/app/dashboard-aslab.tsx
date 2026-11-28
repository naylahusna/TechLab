import { Redirect } from 'expo-router';

import { useAuth } from '../features/auth/AuthProvider';
import { AslabDashboardScreen } from '../features/dashboard/AslabDashboardScreen';

export default function AslabDashboardRoute() {
  const { profile, isLabAdmin } = useAuth();
  if (!profile || !isLabAdmin) return <Redirect href="/" />;
  return <AslabDashboardScreen />;
}
