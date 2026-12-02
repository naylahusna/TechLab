import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';

import { useAuth } from '../auth/AuthProvider';
import { watchAslabCourses } from '../assistant/lab-locations';
import { usePermissions } from '../permission/hooks';
import type { SessionWithSummary } from '../assistant/types';
import type { RiwayatItem } from '../practitioner/types';
import { getPracticumRepository } from './client';
import { practicumErrorMessage } from './errors';
import { toAssistantRecapItems, toPractitionerHistoryItems } from './session-view';
import type {
  PracticumAttendance,
  PracticumAttendanceOverride,
  PracticumClass,
  PracticumParticipant,
  PracticumPermission,
  PracticumSchedule,
  PracticumSession,
} from './types';

type ClassesState = {
  status: 'loading' | 'ready' | 'error';
  classes: PracticumClass[];
  error: string | null;
  refreshing: boolean;
};

type ClassState = {
  status: 'loading' | 'ready' | 'missing' | 'error';
  item: PracticumClass | null;
  error: string | null;
};

export function useAssistantClasses() {
  const auth = useAuth();
  const assistantId = auth.profile?.uid;
  const isAslab = auth.profile?.role === 'admin';
  const [aslabScope, setAslabScope] = useState<{ uid: string; courses: string[] } | null>(null);
  const aslabCourses = isAslab && aslabScope !== null && aslabScope.uid === assistantId
    ? aslabScope.courses
    : null;
  const [state, setState] = useState<ClassesState>({
    status: 'loading',
    classes: [],
    error: null,
    refreshing: false,
  });
  const [syncError, setSyncError] = useState<string | null>(null);
  const [fromCache, setFromCache] = useState(false);
  const [subscriptionEpoch, setSubscriptionEpoch] = useState(0);

  const loadForScope = useCallback(async (coursesOverride: string[] | null) => {
    if (!assistantId) {
      setState({ status: 'ready', classes: [], error: null, refreshing: false });
      return;
    }
    if (isAslab && coursesOverride === null) {
      setState((previous) => ({
        ...previous,
        status: previous.classes.length > 0 ? 'ready' : 'loading',
        error: null,
      }));
      return;
    }
    setState((previous) => ({
      ...previous,
      status: previous.classes.length > 0 ? 'ready' : 'loading',
      error: null,
      refreshing: previous.classes.length > 0,
    }));
    try {
      const repo = getPracticumRepository();
      const classes = isAslab ? await repo.listClassesForAslab(coursesOverride ?? [])
        : await repo.listClassesForAssistant(assistantId);
      setState({ status: 'ready', classes, error: null, refreshing: false });
    } catch (error) {
      setState({
        status: 'error',
        classes: [],
        error: practicumErrorMessage(error),
        refreshing: false,
      });
    }
  }, [assistantId, isAslab]);

  const load = useCallback(() => loadForScope(aslabCourses), [loadForScope, aslabCourses]);

  useEffect(() => {
    if (!isAslab || !assistantId) return;
    return watchAslabCourses(
      assistantId,
      (courses) => {
        setAslabScope({ uid: assistantId, courses });
        setSyncError(null);
        void loadForScope(courses);
      },
      (error) => {
        setAslabScope({ uid: assistantId, courses: [] });
        setSyncError(practicumErrorMessage(error));
      },
    );
  }, [isAslab, assistantId, subscriptionEpoch, loadForScope]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  useEffect(() => {
    if (!assistantId || isAslab) return;
    return getPracticumRepository().subscribeToClassesForAssistant(
      assistantId,
      (isFromCache) => {
        setFromCache(isFromCache);
        setSyncError(null);
        void load();
      },
      (error) => {
        setSyncError(practicumErrorMessage(error));
      },
    );
  }, [assistantId, isAslab, load, subscriptionEpoch]);

  const retrySync = useCallback(() => {
    setSyncError(null);
    setSubscriptionEpoch((value) => value + 1);
    void load();
  }, [load]);

  return {
    ...state,
    syncError,
    fromCache,
    aslabScopeEmpty: isAslab && aslabCourses !== null && aslabCourses.length === 0,
    reload: load,
    retrySync,
  };
}

type ListState<T> = {
  status: 'loading' | 'ready' | 'missing' | 'error';
  items: T[];
  error: string | null;
  refreshing: boolean;
};

type SubscriptionResource = (
  id: string,
  onChange: (fromCache: boolean) => void,
  onError: (error: Error) => void,
) => () => void;

function useListResource<T>(
  id: string | undefined,
  loader: (id: string) => Promise<T[]>,
  subscribe?: SubscriptionResource,
) {
  const [state, setState] = useState<ListState<T>>({
    status: 'loading',
    items: [],
    error: null,
    refreshing: false,
  });
  const [syncError, setSyncError] = useState<string | null>(null);
  const [fromCache, setFromCache] = useState(false);
  const [subscriptionEpoch, setSubscriptionEpoch] = useState(0);

  const load = useCallback(async () => {
    if (!id) {
      setState({ status: 'missing', items: [], error: null, refreshing: false });
      return;
    }
    setState((previous) => ({
      ...previous,
      status: previous.items.length > 0 ? 'ready' : 'loading',
      error: null,
      refreshing: previous.items.length > 0,
    }));
    try {
      const items = await loader(id);
      setState({ status: 'ready', items, error: null, refreshing: false });
    } catch (error) {
      setState({
        status: 'error',
        items: [],
        error: practicumErrorMessage(error),
        refreshing: false,
      });
    }
  }, [id, loader]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  useEffect(() => {
    if (!id || !subscribe) return;
    return subscribe(
      id,
      (isFromCache) => {
        setFromCache(isFromCache);
        setSyncError(null);
        void load();
      },
      (error) => {
        setSyncError(practicumErrorMessage(error));
      },
    );
  }, [id, subscribe, load, subscriptionEpoch]);

  const retrySync = useCallback(() => {
    setSyncError(null);
    setSubscriptionEpoch((value) => value + 1);
    void load();
  }, [load]);

  return { ...state, syncError, fromCache, reload: load, retrySync };
}

export function useSchedules(classId: string | undefined) {
  const loader = useCallback((id: string) => getPracticumRepository().listSchedules(id), []);
  const subscribe = useCallback<SubscriptionResource>(
    (id, onChange, onError) => getPracticumRepository().subscribeToSchedules(id, onChange, onError),
    [],
  );
  return useListResource(classId, loader, subscribe);
}

export function useSessions(classId: string | undefined) {
  const loader = useCallback((id: string) => getPracticumRepository().listSessions(id), []);
  const subscribe = useCallback<SubscriptionResource>(
    (id, onChange, onError) => getPracticumRepository().subscribeToSessions(id, onChange, onError),
    [],
  );
  return useListResource(classId, loader, subscribe);
}

export function useParticipants(classId: string | undefined) {
  const loader = useCallback((id: string) => getPracticumRepository().listParticipants(id), []);
  const subscribe = useCallback<SubscriptionResource>(
    (id, onChange, onError) =>
      getPracticumRepository().subscribeToParticipants(id, onChange, onError),
    [],
  );
  return useListResource(classId, loader, subscribe);
}

export function useRecap(sessionId: string | undefined) {
  const loader = useCallback((id: string) => getPracticumRepository().listRecap(id), []);
  const subscribe = useCallback<SubscriptionResource>(
    (id, onChange, onError) => getPracticumRepository().subscribeToRecap(id, onChange, onError),
    [],
  );
  return useListResource(sessionId, loader, subscribe);
}

type ScheduleOverviewState = {
  status: 'loading' | 'ready' | 'error';
  classes: PracticumClass[];
  schedules: PracticumSchedule[];
  sessions: PracticumSession[];
  error: string | null;
  refreshing: boolean;
};

export function useScheduleOverview() {
  const auth = useAuth();
  const userId = auth.profile?.uid;
  const role = auth.profile?.role;
  const [state, setState] = useState<ScheduleOverviewState>({
    status: 'loading',
    classes: [],
    schedules: [],
    sessions: [],
    error: null,
    refreshing: false,
  });
  const requestId = useRef(0);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [fromCache, setFromCache] = useState(false);
  const [subscriptionEpoch, setSubscriptionEpoch] = useState(0);

  const load = useCallback(async () => {
    if (!userId || !role) {
      requestId.current += 1;
      setState({
        status: 'ready',
        classes: [],
        schedules: [],
        sessions: [],
        error: null,
        refreshing: false,
      });
      return;
    }
    const request = requestId.current + 1;
    requestId.current = request;
    setState((previous) => ({
      ...previous,
      status: previous.sessions.length > 0 ? 'ready' : 'loading',
      error: null,
      refreshing: previous.sessions.length > 0,
    }));
    try {
      const repository = getPracticumRepository();
      const [classes, schedules, sessions] =
        role === 'asisten'
          ? await Promise.all([
              repository.listClassesForAssistant(userId),
              repository.listSchedulesForAssistant(userId),
              repository.listSessionsForAssistant(userId),
            ])
          : await Promise.all([
              repository.listClassesForPractitioner(userId),
              repository.listSchedulesForPractitioner(userId),
              repository.listSessionsForPractitioner(userId),
            ]);
      if (request !== requestId.current) return;
      setState({
        status: 'ready',
        classes,
        schedules,
        sessions,
        error: null,
        refreshing: false,
      });
    } catch (error) {
      if (request !== requestId.current) return;
      setState({
        status: 'error',
        classes: [],
        schedules: [],
        sessions: [],
        error: practicumErrorMessage(error),
        refreshing: false,
      });
    }
  }, [userId, role]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  useEffect(() => {
    if (!userId) return;
    return getPracticumRepository().subscribeToScheduleOverview(
      userId,
      (isFromCache) => {
        setFromCache(isFromCache);
        setSyncError(null);
        void load();
      },
      (error) => {
        setSyncError(practicumErrorMessage(error));
      },
      role === 'asisten',
    );
  }, [userId, load, role, subscriptionEpoch]);

  const retrySync = useCallback(() => {
    setSyncError(null);
    setSubscriptionEpoch((value) => value + 1);
    void load();
  }, [load]);

  return { ...state, syncError, fromCache, reload: load, retrySync };
}

type RecapOverviewState = {
  status: 'loading' | 'ready' | 'error';
  items: SessionWithSummary[];
  error: string | null;
  refreshing: boolean;
};

export function useAssistantRecapOverview() {
  const auth = useAuth();
  const assistantId = auth.profile?.role === 'asisten' ? auth.profile.uid : undefined;
  const [state, setState] = useState<RecapOverviewState>({
    status: 'loading',
    items: [],
    error: null,
    refreshing: false,
  });

  const load = useCallback(async () => {
    if (!assistantId) {
      setState({ status: 'ready', items: [], error: null, refreshing: false });
      return;
    }
    setState((previous) => ({
      ...previous,
      status: previous.items.length > 0 ? 'ready' : 'loading',
      error: null,
      refreshing: previous.items.length > 0,
    }));
    try {
      const repository = getPracticumRepository();
      const [classes, schedules, sessions] = await Promise.all([
        repository.listClassesForAssistant(assistantId),
        repository.listSchedulesForAssistant(assistantId),
        repository.listSessionsForAssistant(assistantId),
      ]);
      const attendanceBySession: Record<string, PracticumAttendance[]> = {};
      const overridesBySession: Record<string, PracticumAttendanceOverride[]> = {};
      await Promise.all(
        sessions
          .filter((session) => session.status !== 'scheduled')
          .map(async (session) => {
            [attendanceBySession[session.id], overridesBySession[session.id]] = await Promise.all([
              repository.listAttendance(session.id),
              repository.listAttendanceOverrides(session.id, session.classId),
            ]);
          }),
      );
      setState({
        status: 'ready',
        items: toAssistantRecapItems(classes, schedules, sessions, attendanceBySession, overridesBySession),
        error: null,
        refreshing: false,
      });
    } catch (error) {
      setState({
        status: 'error',
        items: [],
        error: practicumErrorMessage(error),
        refreshing: false,
      });
    }
  }, [assistantId]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  useEffect(() => {
    if (!assistantId) return;
    return getPracticumRepository().subscribeToScheduleOverview(
      assistantId,
      () => {
        void load();
      },
      (error) =>
        setState({
          status: 'error',
          items: [],
          error: practicumErrorMessage(error),
          refreshing: false,
        }),
    );
  }, [assistantId, load]);

  return { ...state, reload: load };
}

type PractitionerHistoryState = {
  status: 'loading' | 'ready' | 'error';
  items: RiwayatItem[];
  error: string | null;
  refreshing: boolean;
};

export function usePractitionerHistory() {
  const auth = useAuth();
  const permissionResource = usePermissions();
  const userId = auth.profile?.role === 'praktikan' ? auth.profile.uid : undefined;
  const [state, setState] = useState<PractitionerHistoryState>({
    status: 'loading',
    items: [],
    error: null,
    refreshing: false,
  });
  const [trackedSessionIdsKey, setTrackedSessionIdsKey] = useState('');

  const load = useCallback(async () => {
    if (!userId) {
      setTrackedSessionIdsKey('');
      setState({ status: 'ready', items: [], error: null, refreshing: false });
      return;
    }
    if (permissionResource.status === 'loading') return;
    if (permissionResource.status === 'error') {
      setState({ status: 'error', items: [], error: permissionResource.error, refreshing: false });
      return;
    }
    setState((previous) => ({
      ...previous,
      status: previous.items.length > 0 ? 'ready' : 'loading',
      error: null,
      refreshing: previous.items.length > 0,
    }));
    try {
      const repository = getPracticumRepository();
      const { classes, schedules, sessions } = await repository.listPractitionerHistoryData(userId);
      // Treat an open session as completed for history once its scheduled end has passed.
      // This keeps no-show records visible even if the assistant has not closed the session yet.
      const now = Date.now();
      const historySessions = sessions.map((session) =>
        session.status === 'open' && session.endAt.toMillis() <= now
          ? { ...session, status: 'closed' as const }
          : session,
      );
      const relevantSessions = sessions.filter(
        (session) => session.studentIds.includes(userId) && session.status !== 'scheduled',
      );
      const attendanceBySession: Record<string, PracticumAttendance[]> = {};
      const overridesBySession: Record<string, PracticumAttendanceOverride | null> = {};
      await Promise.all(
        relevantSessions.map(async (session) => {
          const [record, override] = await Promise.all([
            repository.getAttendance(session.id, userId),
            repository.getOwnAttendanceOverride(session.id, userId),
          ]);
          attendanceBySession[session.id] = record ? [record] : [];
          overridesBySession[session.id] = override;
        }),
      );
      setTrackedSessionIdsKey(
        relevantSessions
          .map((session) => session.id)
          .sort()
          .join('|'),
      );
      setState({
        status: 'ready',
        items: toPractitionerHistoryItems(
          classes,
          schedules,
          historySessions,
          attendanceBySession,
          userId,
          permissionResource.data,
          overridesBySession,
        ),
        error: null,
        refreshing: false,
      });
    } catch (error) {
      setState({
        status: 'error',
        items: [],
        error: practicumErrorMessage(error),
        refreshing: false,
      });
    }
  }, [userId, permissionResource.data, permissionResource.status, permissionResource.error]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  useEffect(() => {
    if (!userId) return;
    return getPracticumRepository().subscribeToScheduleOverview(
      userId,
      () => {
        void load();
      },
      (error) =>
        setState({
          status: 'error',
          items: [],
          error: practicumErrorMessage(error),
          refreshing: false,
        }),
      false,
    );
  }, [userId, load]);

  useEffect(() => {
    if (!userId || !trackedSessionIdsKey) return;
    const repository = getPracticumRepository();
    const sessionIds = trackedSessionIdsKey.split('|').filter(Boolean);
    const stops = sessionIds.map((sessionId) => {
      let initialized = false;
      return repository.subscribeToOwnAttendanceOverride(
        sessionId,
        userId,
        () => {
          if (!initialized) {
            initialized = true;
            return;
          }
          void load();
        },
        () => {
          // Non-fatal: manual pull-to-refresh or focus reload still reconciles overrides.
        },
      );
    });
    return () => {
      stops.forEach((stop) => stop());
    };
  }, [userId, trackedSessionIdsKey, load]);

  return {
    ...state,
    fromCache: permissionResource.cached,
    reload: () => {
      permissionResource.retry();
      void load();
    },
  };
}

type SessionDetailState = {
  status: 'loading' | 'ready' | 'missing' | 'error';
  session: PracticumSession | null;
  classItem: PracticumClass | null;
  schedule: PracticumSchedule | null;
  participants: PracticumParticipant[];
  attendance: PracticumAttendance[];
  permissions: PracticumPermission[];
  attendanceOverrides: PracticumAttendanceOverride[];
  error: string | null;
  refreshing: boolean;
};

export function useSessionDetail(sessionId: string | undefined) {
  const auth = useAuth();
  const userId = auth.profile?.uid;
  const role = auth.profile?.role;
  const [state, setState] = useState<SessionDetailState>({
    status: 'loading',
    session: null,
    classItem: null,
    schedule: null,
    participants: [],
    attendance: [],
    permissions: [],
    attendanceOverrides: [],
    error: null,
    refreshing: false,
  });
  const [syncError, setSyncError] = useState<string | null>(null);
  const [fromCache, setFromCache] = useState(false);
  const [subscriptionEpoch, setSubscriptionEpoch] = useState(0);

  const load = useCallback(async () => {
    if (!sessionId || !userId || !role) {
      setState({
        status: 'missing',
        session: null,
        classItem: null,
        schedule: null,
        participants: [],
        attendance: [],
        permissions: [],
        attendanceOverrides: [],
        error: null,
        refreshing: false,
      });
      return;
    }
    setState((previous) => ({
      ...previous,
      status: previous.session ? previous.status : 'loading',
      error: null,
      refreshing: previous.session !== null,
    }));
    try {
      const repository = getPracticumRepository();
      const session = await repository.getSession(sessionId);
      if (!session) {
        setState({
          status: 'missing',
          session: null,
          classItem: null,
          schedule: null,
          participants: [],
          attendance: [],
          permissions: [],
          attendanceOverrides: [],
          error: null,
          refreshing: false,
        });
        return;
      }
      const [classItem, schedule] = await Promise.all([
        repository.getClass(session.classId),
        repository.getSchedule(session.scheduleId),
      ]);
      if (!classItem) {
        setState((previous) => ({
          ...previous,
          status: 'error',
          error: 'Kelas tidak ditemukan.',
          refreshing: false,
        }));
        return;
      }
      let participants: PracticumParticipant[] = [];
      let attendance: PracticumAttendance[] = [];
      let permissions: PracticumPermission[] = [];
      let attendanceOverrides: PracticumAttendanceOverride[] = [];
      if (role === 'asisten') {
        [participants, attendance, permissions, attendanceOverrides] = await Promise.all([
          repository.listParticipantsByIds(session.classId, session.studentIds),
          repository.listAttendance(sessionId),
          repository.listPermissions(sessionId, session.classId),
          repository.listAttendanceOverrides(sessionId, session.classId),
        ]);
      } else {
        const [own, ownOverride] = await Promise.all([
          repository.getAttendance(sessionId, userId),
          repository.getOwnAttendanceOverride(sessionId, userId),
        ]);
        attendance = own ? [own] : [];
        attendanceOverrides = ownOverride ? [ownOverride] : [];
      }
      setState({
        status: 'ready',
        session,
        classItem,
        schedule,
        participants,
        attendance,
        permissions,
        attendanceOverrides,
        error: null,
        refreshing: false,
      });
    } catch (error) {
      setState((previous) => ({
        ...previous,
        status: 'error',
        error: practicumErrorMessage(error),
        refreshing: false,
      }));
    }
  }, [sessionId, userId, role]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  useEffect(() => {
    if (!sessionId || !userId || !role) return;
    const repository = getPracticumRepository();
    const onChange = (isFromCache: boolean) => {
      setFromCache(isFromCache);
      setSyncError(null);
      void load();
    };
    const onError = (error: Error) => {
      setSyncError(practicumErrorMessage(error));
    };
    if (role === 'asisten') {
      return repository.subscribeToRecap(sessionId, onChange, onError);
    }
    const stopSession = repository.subscribeToSession(sessionId, onChange, onError);
    const stopAttendance = repository.subscribeToOwnAttendance(
      sessionId,
      userId,
      onChange,
      onError,
    );
    const stopOverride = repository.subscribeToOwnAttendanceOverride(sessionId, userId, onChange, onError);
    return () => {
      stopSession();
      stopAttendance();
      stopOverride();
    };
  }, [sessionId, userId, role, load, subscriptionEpoch]);

  const retrySync = useCallback(() => {
    setSyncError(null);
    setSubscriptionEpoch((value) => value + 1);
    void load();
  }, [load]);

  return { ...state, syncError, fromCache, reload: load, retrySync };
}

export function usePracticumClass(classId: string | undefined) {
  const [state, setState] = useState<ClassState>({
    status: 'loading',
    item: null,
    error: null,
  });
  const [syncError, setSyncError] = useState<string | null>(null);
  const [fromCache, setFromCache] = useState(false);
  const [subscriptionEpoch, setSubscriptionEpoch] = useState(0);

  const load = useCallback(async () => {
    if (!classId) {
      setState({ status: 'missing', item: null, error: null });
      return;
    }
    setState((previous) => ({
      ...previous,
      status: previous.item ? previous.status : 'loading',
      error: null,
    }));
    try {
      const item = await getPracticumRepository().getClass(classId);
      setState({
        status: item ? 'ready' : 'missing',
        item,
        error: null,
      });
    } catch (error) {
      setState({
        status: 'error',
        item: null,
        error: practicumErrorMessage(error),
      });
    }
  }, [classId]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  useEffect(() => {
    if (!classId) return;
    return getPracticumRepository().subscribeToClass(
      classId,
      (isFromCache) => {
        setFromCache(isFromCache);
        setSyncError(null);
        void load();
      },
      (error) => {
        setSyncError(practicumErrorMessage(error));
      },
    );
  }, [classId, load, subscriptionEpoch]);

  const retrySync = useCallback(() => {
    setSyncError(null);
    setSubscriptionEpoch((value) => value + 1);
    void load();
  }, [load]);

  return { ...state, syncError, fromCache, reload: load, retrySync };
}
