import { Redirect } from 'expo-router';

import { useAuth } from '../../features/auth/AuthProvider';

export default function ManageClassesTab() {
  const { profile } = useAuth();
  if (!profile) return <Redirect href="/" />;
  if (profile.role !== 'admin') return <Redirect href="/jadwal" />;
  return <Redirect href={{ pathname: '/kelola-pengguna', params: { tab: 'kelas' } }} />;
}
