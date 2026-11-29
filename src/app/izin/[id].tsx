import { Redirect, useLocalSearchParams } from 'expo-router';
import { routeRedirectForRole } from '../../core/navigation';
import { useAuth } from '../../features/auth/AuthProvider';
import { PermissionDetailScreen } from '../../features/permission/PermissionDetailScreen';
export default function PermissionDetailRoute() {
  const { id, created } = useLocalSearchParams<{ id?: string; created?: string }>();
  const { profile } = useAuth();
  const redirect = routeRedirectForRole(profile?.role, 'participant-or-assistant');
  if (redirect) return <Redirect href={redirect} />;
  return typeof id === 'string' && profile ? (
    <PermissionDetailScreen key={`${profile.uid}:${id}`} id={id} created={created === '1'} />
  ) : (
    <Redirect href="/izin" />
  );
}
