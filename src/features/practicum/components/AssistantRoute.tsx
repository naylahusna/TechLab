import { Redirect } from 'expo-router';
import type { ReactNode } from 'react';

import { routeRedirectForRole } from '../../../core/navigation';
import { useAuth } from '../../auth/AuthProvider';

export function AssistantRoute({
  children, access = 'assistant',
}: { children: ReactNode; access?: 'assistant' | 'aslab' | 'staff' }) {
  const auth = useAuth();
  const redirect = routeRedirectForRole(auth.profile?.role, access);
  if (redirect) return <Redirect href={redirect} />;
  return <>{children}</>;
}
