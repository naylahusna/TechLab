import { Redirect } from 'expo-router';
import { useAuth } from '../../features/auth/AuthProvider';
import { PermissionListScreen } from '../../features/permission/PermissionListScreen';

export default function PermissionTabRoute() {
  const { profile } = useAuth();
  if (profile?.role === 'praktikan') {
    return <Redirect href={{ pathname: '/catatan', params: { tab: 'izin' } }} />;
  }
  return <PermissionListScreen />;
}
