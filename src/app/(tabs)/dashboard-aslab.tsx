import { Redirect } from 'expo-router';

import { routeRedirectForRole } from '../../core/navigation';
import { useAuth } from '../../features/auth/AuthProvider';
import { AslabDashboardScreen } from '../../features/dashboard/AslabDashboardScreen';

export default function AslabDashboardTabRoute() {
  const { profile } = useAuth();
  const redirect = routeRedirectForRole(profile?.role, 'aslab');
  if (redirect) return <Redirect href={redirect} />;
  return <AslabDashboardScreen embeddedInTab />;
}
