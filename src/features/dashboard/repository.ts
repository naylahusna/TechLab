import { collection, onSnapshot, query, where, type Firestore, type Unsubscribe } from 'firebase/firestore';

import { getFirebaseFirestore } from '../../services/firebase/firestore';
import {
  watchAslabCourses,
  watchCourseLabSettings,
  watchLabLocations,
  watchLabManagers,
  type CourseLabSettings,
  type LabLocation,
} from '../assistant/lab-locations';
import type { LabActivityData } from '../maps/lab-activity';
import { parseBillDocument, type PaymentBill } from '../payment/types';
import { getPracticumRepository } from '../practicum/client';

export type AslabDashboardSnapshot = {
  scopedCourseNames: string[];
  labs: LabLocation[];
  courseSettings: CourseLabSettings[];
  labManagers: Record<string, string>;
  activity: LabActivityData;
  bills: PaymentBill[];
  practitioners: { uid: string; name: string; number: string }[];
};

export function subscribeAslabDashboard(
  adminUid: string,
  onData: (data: AslabDashboardSnapshot, fromCache: boolean) => void,
  onError: (error: Error) => void,
  db: Firestore = getFirebaseFirestore(),
): Unsubscribe {
  let active = true;
  let failed = false;

  let scopedCourseNames: string[] | null = null;
  let labs: LabLocation[] | null = null;
  let labsCached = false;
  let labManagers: Record<string, string> | null = null;
  let activity: LabActivityData | null = null;
  let activityCached = false;
  let bills: PaymentBill[] | null = null;
  let billsCached = false;
  let practitioners: { uid: string; name: string; number: string }[] | null = null;

  const settingsByCourse = new Map<string, CourseLabSettings | null>();
  const settingsStoppers = new Map<string, Unsubscribe>();

  function fail(error: unknown) {
    if (!active || failed) return;
    failed = true;
    onError(error instanceof Error ? error : new Error('Gagal memuat data dashboard Aslab.'));
  }

  function emit() {
    if (!active || failed) return;
    if (
      scopedCourseNames === null ||
      labs === null ||
      labManagers === null ||
      activity === null ||
      bills === null ||
      practitioners === null
    ) {
      return;
    }
    const courseSettings = [...settingsByCourse.values()].filter(
      (item): item is CourseLabSettings => item !== null,
    );
    onData(
      {
        scopedCourseNames,
        labs,
        courseSettings,
        labManagers,
        activity,
        bills,
        practitioners,
      },
      labsCached || activityCached || billsCached,
    );
  }

  const stopCourses = watchAslabCourses(
    adminUid,
    (courses) => {
      if (!active || failed) return;
      scopedCourseNames = courses;
      const desired = new Set(courses);
      for (const [course, stop] of settingsStoppers) {
        if (desired.has(course)) continue;
        stop();
        settingsStoppers.delete(course);
        settingsByCourse.delete(course);
      }
      for (const course of desired) {
        if (settingsStoppers.has(course)) continue;
        settingsStoppers.set(
          course,
          watchCourseLabSettings(
            course,
            (settings) => {
              if (!active || failed) return;
              settingsByCourse.set(course, settings);
              emit();
            },
            fail,
          ),
        );
      }
      emit();
    },
    fail,
  );

  const stopLabs = watchLabLocations(
    (nextLabs, fromCache) => {
      if (!active || failed) return;
      labs = nextLabs;
      labsCached = fromCache;
      emit();
    },
    fail,
    true,
  );

  const stopManagers = watchLabManagers(
    (nextManagers) => {
      if (!active || failed) return;
      labManagers = nextManagers;
      emit();
    },
    fail,
  );

  const stopActivity = getPracticumRepository().subscribeToAdminMapActivity(
    adminUid,
    (nextActivity, fromCache) => {
      if (!active || failed) return;
      activity = nextActivity;
      activityCached = fromCache;
      emit();
    },
    fail,
  );

  const stopBills = onSnapshot(
    collection(db, 'bills'),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!active || failed) return;
      bills = snapshot.docs.map((item) =>
        parseBillDocument(item.id, item.data() as Record<string, unknown>),
      );
      billsCached = snapshot.metadata.fromCache;
      emit();
    },
    fail,
  );

  const stopPractitioners = onSnapshot(
    query(collection(db, 'userDirectory'), where('role', '==', 'praktikan')),
    (snapshot) => {
      if (!active || failed) return;
      practitioners = snapshot.docs.map((item) => {
        const data = item.data();
        return {
          uid: item.id,
          name: typeof data.name === 'string' ? data.name : '',
          number: typeof data.number === 'string' ? data.number : '',
        };
      });
      emit();
    },
    fail,
  );

  return () => {
    active = false;
    stopCourses();
    stopLabs();
    stopManagers();
    stopActivity();
    stopBills();
    stopPractitioners();
    for (const stop of settingsStoppers.values()) stop();
    settingsStoppers.clear();
  };
}
