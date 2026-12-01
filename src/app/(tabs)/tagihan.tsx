import { Redirect } from 'expo-router';

import { routeRedirectForRole } from '../../core/navigation';
import { useAuth } from '../../features/auth/AuthProvider';
import { BillListScreen } from '../../features/payment/BillListScreen';

export default function BillListTabRoute() {
  const { profile } = useAuth();
  const redirect = routeRedirectForRole(profile?.role, 'practitioner');
  if (redirect) return <Redirect href={redirect} />;
  return <BillListScreen embeddedInTab />;
}
