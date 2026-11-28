import { useCallback, useEffect, useState } from 'react';

import { useAuth } from '../auth/AuthProvider';
import { subscribeAslabDashboard, type AslabDashboardSnapshot } from './repository';

type DashboardResource = {
  status: 'loading' | 'ready' | 'error';
  data: AslabDashboardSnapshot | null;
  cached: boolean;
  error: string | null;
  retry: () => void;
};

export function useAslabDashboard(): DashboardResource {
  const { profile, isLabAdmin } = useAuth();
  const uid = isLabAdmin ? profile?.uid ?? null : null;
  const [attempt, setAttempt] = useState(0);
  const activeKey = uid ? `${uid}:${attempt}` : '';

  const [snapshot, setSnapshot] = useState<{
    key: string;
    status: 'ready' | 'error';
    data: AslabDashboardSnapshot | null;
    cached: boolean;
    error: string | null;
  } | null>(null);

  useEffect(() => {
    if (!uid) return;
    const key = `${uid}:${attempt}`;
    return subscribeAslabDashboard(
      uid,
      (data, cached) => {
        setSnapshot({ key, status: 'ready', data, cached, error: null });
      },
      (error) => {
        setSnapshot({
          key,
          status: 'error',
          data: null,
          cached: false,
          error: error.message || 'Gagal memuat data dashboard Aslab.',
        });
      },
    );
  }, [uid, attempt]);

  const retry = useCallback(() => setAttempt((count) => count + 1), []);
  if (!uid) {
    return { status: 'ready', data: null, cached: false, error: null, retry };
  }
  if (!snapshot || snapshot.key !== activeKey) {
    return { status: 'loading', data: null, cached: false, error: null, retry };
  }
  return {
    status: snapshot.status,
    data: snapshot.data,
    cached: snapshot.cached,
    error: snapshot.error,
    retry,
  };
}
