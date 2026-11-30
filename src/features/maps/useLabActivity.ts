import { useCallback } from 'react';

import { watchAslabCourses } from '../assistant/lab-locations';
import { useAuth } from '../auth/AuthProvider';
import { getPracticumRepository } from '../practicum/client';
import type { LabActivityData } from './lab-activity';
import { useMapSubscription } from './useMapSubscription';

export function useLabActivity() {
  const { profile } = useAuth();
  const uid = profile?.uid;
  const role = profile?.role;
  const subscribe = useCallback((
    onData: (data: LabActivityData, fromCache: boolean) => void,
    onError: (error: Error) => void,
  ) => {
    if (!uid) return;
    if (role === 'admin') {
      let stopActivity: (() => void) | undefined;
      let active = true;
      const stopScope = watchAslabCourses(
        uid,
        (courses) => {
          if (!active) return;
          stopActivity?.();
          stopActivity = getPracticumRepository().subscribeToMapActivity(
            uid,
            true,
            onData,
            onError,
            courses,
          );
        },
        onError,
      );
      return () => {
        active = false;
        stopActivity?.();
        stopScope();
      };
    }
    return getPracticumRepository().subscribeToMapActivity(uid, role === 'asisten', onData, onError);
  }, [uid, role]);

  return useMapSubscription(subscribe);
}
