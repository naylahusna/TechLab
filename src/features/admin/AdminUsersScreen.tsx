import { Redirect, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ActionButton } from '../../components/ActionButton';
import { ConfirmationModal } from '../../components/ConfirmationModal';
import { StatusChip } from '../../components/StatusChip';
import { Text } from '../../components/Text';
import { useTabBarScroll } from '../../core/tab-bar-scroll';
import { roleLabels } from '../../core/roles';
import { colors, radius, spacing } from '../../theme/tokens';
import { watchAslabCourses, watchLabLocations, type LabLocation } from '../assistant/lab-locations';
import { FormField } from '../auth/AuthForm';
import { useAuth } from '../auth/AuthProvider';
import { authErrorMessage, rejectionReasonLabels, type UserProfile } from '../auth/model';
import { CsvImport } from '../imports/CsvImport';
import { formatDefaultScheduleLabel } from '../practicum/date-input';
import { useAssistantClasses } from '../practicum/hooks';
import { initialsFor } from '../practicum/profile-view';
import type { PracticumClass } from '../practicum/types';
import { ScreenHeader, type ScreenSummaryItem } from '../practitioner/components/ScreenHeader';
import { courseAsprakCsvHeaders, parseCourseAsprakRow } from './asprak-csv';
import {
  assignOrInviteCourseAsprak,
  changeUserRole,
  getTrackedAsprakClassIds,
  listAssignmentOptions,
  previewCourseAsprakEntry,
  watchUsers,
  type AssignmentClassOption,
  type RoleChange,
} from './users';

const filters = [
  { value: 'semua', label: 'Semua' },
  { value: 'calon_asprak', label: 'Menunggu' },
  { value: 'asisten', label: 'Asprak aktif' },
  { value: 'riwayat', label: 'Riwayat' },
] as const;
type Filter = (typeof filters)[number]['value'];

const NO_CLASS_CHOICE = '__no_class__';

type ActionVariant = 'primary' | 'outlineDanger' | 'outlineMuted';

export type AdminUserCounts = {
  waiting: number;
  activeAsprak: number;
  practitioners: number;
  history: number;
  activeAll: number;
};

export function useAdminUsers() {
  const [users, setUsers] = useState<UserProfile[] | null>(null);
  const [fromCache, setFromCache] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(
    () =>
      watchUsers(
        (accounts, cached) => {
          setLoadError('');
          setUsers(accounts);
          setFromCache(cached);
        },
        (error) => {
          setUsers(null);
          setLoadError(authErrorMessage(error));
        },
      ),
    [attempt],
  );

  const counts = useMemo<AdminUserCounts>(() => {
    const list = users ?? [];
    let waiting = 0;
    let activeAsprak = 0;
    let practitioners = 0;
    let history = 0;
    let activeAll = 0;
    for (const user of list) {
      if (user.role === 'asprak_ditolak' || user.role === 'asprak_dicabut') {
        history += 1;
      } else {
        activeAll += 1;
        if (user.role === 'calon_asprak') waiting += 1;
        else if (user.role === 'asisten') activeAsprak += 1;
        else if (user.role === 'praktikan') practitioners += 1;
      }
    }
    return { waiting, activeAsprak, practitioners, history, activeAll };
  }, [users]);

  const reload = useCallback(() => {
    setLoadError('');
    setAttempt((value) => value + 1);
  }, []);

  return { users, fromCache, loadError, counts, reload };
}

export type AdminUsersResource = ReturnType<typeof useAdminUsers>;

export function buildAdminUsersHeaderSummary(
  users: readonly UserProfile[] | null,
  counts: AdminUserCounts,
): ScreenSummaryItem[] | undefined {
  if (users === null) return undefined;
  return [
    {
      value: String(counts.waiting),
      label: 'menunggu',
      tone: counts.waiting > 0 ? 'danger' : 'light',
    },
    {
      value: String(counts.activeAsprak),
      label: 'asprak aktif',
      tone: counts.activeAsprak > 0 ? 'success' : 'light',
    },
    { value: String(counts.practitioners), label: 'praktikan' },
  ];
}

function availableActions({ role, rejectionReason }: UserProfile) {
  if (role === 'calon_asprak') {
    return [
      { label: 'Setujui pengajuan', nextRole: 'asisten', variant: 'primary' as ActionVariant },
      {
        label: 'Tolak: belum terdaftar sebagai Praktikan',
        nextRole: 'asprak_ditolak',
        rejectionReason: 'no_practitioner_account',
        variant: 'outlineDanger' as ActionVariant,
      },
      {
        label: 'Tolak: alasan lain',
        nextRole: 'asprak_ditolak',
        rejectionReason: 'other',
        variant: 'outlineMuted' as ActionVariant,
      },
    ] as const;
  }
  if (role === 'asprak_ditolak' && !rejectionReason) {
    return [
      {
        label: 'Catat: belum terdaftar sebagai Praktikan',
        nextRole: 'asprak_ditolak',
        rejectionReason: 'no_practitioner_account',
        variant: 'outlineMuted' as ActionVariant,
      },
    ] as const;
  }
  if (role === 'asisten') {
    return [
      {
        label: 'Cabut penugasan Asprak',
        nextRole: 'asprak_dicabut',
        variant: 'outlineDanger' as ActionVariant,
      },
    ] as const;
  }
  return [];
}

function roleVisual(role: UserProfile['role']): {
  tone: 'neutral' | 'info' | 'success' | 'warning' | 'danger';
  avatarBg: string;
  avatarText: string;
} {
  switch (role) {
    case 'asisten':
      return { tone: 'success', avatarBg: colors.lime, avatarText: colors.success };
    case 'calon_asprak':
      return { tone: 'warning', avatarBg: colors.lavender, avatarText: colors.navy };
    case 'asprak_ditolak':
    case 'asprak_dicabut':
      return { tone: 'danger', avatarBg: colors.peach, avatarText: colors.danger };
    case 'admin':
      return { tone: 'info', avatarBg: colors.paleBlue, avatarText: colors.blue };
    default:
      return { tone: 'info', avatarBg: colors.paleBlue, avatarText: colors.blue };
  }
}

export function AdminUsersScreen() {
  const { profile } = useAuth();
  if (!profile) return <Redirect href="/" />;
  if (profile.role !== 'admin') return <Redirect href="/jadwal" />;
  return <AdminUsersStandalone key={profile.uid} profileName={profile.name} />;
}

function AdminUsersStandalone({ profileName }: { profileName: string }) {
  const resource = useAdminUsers();
  const classesResource = useAssistantClasses();
  const summary = buildAdminUsersHeaderSummary(resource.users, resource.counts);

  return (
    <View style={styles.page}>
      <ScreenHeader
        title="Kelola Pengguna"
        subtitle="Kelola akun dan penugasan Asprak."
        roleLabel="Aslab"
        greeting={profileName}
        initials={initialsFor(profileName)}
        summary={summary}
      />
      <AdminUsersPanel
        resource={resource}
        classes={classesResource.classes}
        onClassesChanged={classesResource.reload}
      />
    </View>
  );
}

export function AdminUsersPanel({
  resource,
  classes = [],
  onClassesChanged,
  initialShowImport = false,
  embedded = false,
  scrollHeader,
}: {
  resource: AdminUsersResource;
  classes?: readonly PracticumClass[];
  onClassesChanged?: () => void;
  initialShowImport?: boolean;
  embedded?: boolean;
  scrollHeader?: ReactNode;
}) {
  const router = useRouter();
  const { profile } = useAuth();
  const { users, fromCache, loadError, counts, reload } = resource;
  const onScroll = useTabBarScroll();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('semua');
  const [showCourseImport, setShowCourseImport] = useState(initialShowImport);
  const [courses, setCourses] = useState<string[]>([]);
  const [labs, setLabs] = useState<LabLocation[]>([]);
  const [selectedCourseName, setSelectedCourseName] = useState('');
  const [importBusy, setImportBusy] = useState(false);
  const [detailUserId, setDetailUserId] = useState<string | null>(null);
  const [pending, setPending] = useState<RoleChange | null>(null);

  useEffect(() => {
    if (initialShowImport) setShowCourseImport(true);
  }, [initialShowImport]);

  useEffect(() => {
    const uid = profile?.uid;
    if (!uid) return;
    return watchAslabCourses(
      uid,
      (nextCourses) => setCourses(nextCourses),
      () => setCourses([]),
    );
  }, [profile?.uid]);

  useEffect(
    () =>
      watchLabLocations(
        (items) => setLabs(items),
        () => setLabs([]),
      ),
    [],
  );

  const labNameById = useMemo(
    () => new Map(labs.map((lab) => [lab.id, lab.name])),
    [labs],
  );
  const userNameById = useMemo(
    () => new Map((users ?? []).map((entry) => [entry.uid, entry.name])),
    [users],
  );
  const detailUser = useMemo(
    () => (detailUserId ? (users?.find((entry) => entry.uid === detailUserId) ?? null) : null),
    [detailUserId, users],
  );
  const detailClasses = useMemo(
    () =>
      detailUser
        ? classes.filter((item) => !item.archivedAt && item.assistantIds.includes(detailUser.uid))
        : [],
    [classes, detailUser],
  );

  const activeCourse = courses.includes(selectedCourseName) ? selectedCourseName : (courses[0] ?? '');
  const courseClasses = useMemo(
    () => classes.filter((item) => !item.archivedAt && item.courseName === activeCourse),
    [classes, activeCourse],
  );
  const [assignment, setAssignment] = useState<{
    change: RoleChange;
    classes: AssignmentClassOption[];
  } | null>(null);
  const [selectedChoice, setSelectedChoice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const [feedback, setFeedback] = useState<Record<string, { message: string; error: boolean }>>({});

  const needle = query.trim().toLowerCase();
  const filtered = users?.filter((user) => {
    const historical = user.role === 'asprak_ditolak' || user.role === 'asprak_dicabut';
    const matchesFilter =
      filter === 'semua'
        ? !historical
        : filter === 'riwayat'
          ? historical
          : user.role === filter;
    return (
      matchesFilter &&
      (user.name.toLowerCase().includes(needle) || user.number.toLowerCase().includes(needle))
    );
  });
  const currentTarget = users?.find(({ uid }) => uid === pending?.user.uid);

  async function prepare(change: RoleChange) {
    if (writing.current || fromCache) return;
    if (change.nextRole === 'asprak_ditolak') {
      setPending(change);
      return;
    }
    writing.current = true;
    setBusy(true);
    setAssignment(null);
    setSelectedChoice(null);
    try {
      const classes = await listAssignmentOptions(change.user, change.nextRole);
      if (!classes.length) {
        if (change.nextRole === 'asisten') {
          setPending({ ...change, classLabel: 'Tanpa penugasan kelas' });
          return;
        }
        const tracked = await getTrackedAsprakClassIds(change.user.uid);
        if (tracked.length > 0) {
          throw new Error(
            'Asprak ini masih terdaftar pada kelas aktif di luar cakupan mata kuliahmu.',
          );
        }
        setPending({ ...change, classLabel: 'Cabut akses Asprak' });
        return;
      }
      const firstSelectable = classes.find((item) => !item.conflictReason);
      setSelectedChoice(
        firstSelectable?.id ?? (change.nextRole === 'asisten' ? NO_CLASS_CHOICE : null),
      );
      setAssignment({ change, classes });
    } catch (error) {
      setFeedback((previous) => ({
        ...previous,
        [change.user.uid]: { message: authErrorMessage(error), error: true },
      }));
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  function proceedWithAssignment() {
    if (!assignment || !selectedChoice) return;
    if (selectedChoice === NO_CLASS_CHOICE) {
      setPending({ ...assignment.change, classLabel: 'Tanpa penugasan kelas' });
      setAssignment(null);
      setSelectedChoice(null);
      return;
    }
    const chosen = assignment.classes.find((item) => item.id === selectedChoice);
    if (!chosen || chosen.conflictReason) return;
    setPending({ ...assignment.change, classId: chosen.id, classLabel: chosen.label });
    setAssignment(null);
    setSelectedChoice(null);
  }

  async function confirm() {
    if (!pending || writing.current || fromCache || currentTarget?.role !== pending.user.role)
      return;
    writing.current = true;
    setBusy(true);
    setPending(null);
    setFeedback((previous) => ({
      ...previous,
      [pending.user.uid]: { message: 'Memproses perubahan…', error: false },
    }));
    try {
      const role = await changeUserRole(pending);
      const message =
        pending.nextRole === 'asprak_dicabut' && role === 'asisten'
          ? 'Penugasan ini dicabut. Penugasan di kelas lain tetap aktif.'
          : role === 'asprak_dicabut'
            ? 'Penugasan terakhir dan akses Asprak sudah dicabut.'
            : role === 'asisten'
              ? pending.classId
                ? 'Pengajuan disetujui dan penugasan aktif.'
                : 'Pengajuan disetujui. Asprak dapat ditugaskan ke kelas di menu Kelola Asprak.'
              : 'Status pengajuan diperbarui.';
      setFeedback((previous) => ({
        ...previous,
        [pending.user.uid]: { message, error: false },
      }));
    } catch (error) {
      setFeedback((previous) => ({
        ...previous,
        [pending.user.uid]: { message: authErrorMessage(error), error: true },
      }));
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  const assignmentIsApproval = assignment?.change.nextRole === 'asisten';

  return (
    <View style={styles.panel}>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={embedded ? styles.embeddedContent : styles.content}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        onScroll={onScroll}
        scrollEventThrottle={16}
      >
        {scrollHeader ? <View style={styles.scrollHeader}>{scrollHeader}</View> : null}
        <View style={styles.card}>
          <ActionButton
            title={showCourseImport ? 'Tutup Import CSV' : '+ Import Asprak (CSV)'}
            secondary={showCourseImport}
            disabled={importBusy}
            onPress={() => setShowCourseImport((open) => !open)}
          />
          {showCourseImport && (
            <View style={styles.importBody}>
              {courses.length === 0 ? (
                <Text style={styles.detail}>Mata kuliah belum diatur.</Text>
              ) : (
                <>
                  <Text style={styles.sectionLabel}>MATA KULIAH</Text>
                  <View style={styles.filters}>
                    {courses.map((course) => {
                      const active = course === activeCourse;
                      return (
                        <Pressable
                          key={course}
                          disabled={importBusy}
                          accessibilityRole="button"
                          accessibilityState={{ selected: active }}
                          onPress={() => setSelectedCourseName(course)}
                          style={[styles.courseChip, active && styles.courseChipActive]}
                        >
                          <Text
                            style={[
                              styles.courseChipText,
                              active && styles.courseChipTextActive,
                            ]}
                          >
                            {course}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                  {courseClasses.length === 0 ? (
                    <Text style={styles.detail}>Belum ada kelas aktif untuk {activeCourse}.</Text>
                  ) : (
                    <>
                      <Text style={styles.detail}>
                        Kelas: {courseClasses.map((item) => item.className).join(', ')}
                      </Text>
                      <CsvImport
                        key={activeCourse}
                        title={`Import Asprak · ${activeCourse}`}
                        filename="template-asprak-matkul-techlab.csv"
                        headers={courseAsprakCsvHeaders}
                        sampleRow={[
                          'Budi Santoso',
                          '24060124120001',
                          'budi.asprak@student.undip.ac.id',
                          courseClasses[0]?.className ?? 'Informatika A-1',
                        ]}
                        validate={parseCourseAsprakRow}
                        identity={(entry) =>
                          `${entry.email || entry.number}:${entry.className.toLocaleLowerCase('id')}`
                        }
                        onBusyChange={setImportBusy}
                        check={(entry) => previewCourseAsprakEntry(entry, courseClasses)}
                        save={async (entry) => {
                          if (busy) throw new Error('Tunggu perubahan pengguna selesai.');
                          const message = await assignOrInviteCourseAsprak(entry, courseClasses);
                          onClassesChanged?.();
                          return message;
                        }}
                      />
                    </>
                  )}
                </>
              )}
            </View>
          )}
        </View>
        <View style={styles.searchCard}>
          <FormField label="Cari nama atau NIM / ID" value={query} onChangeText={setQuery} />
          <View style={styles.filters}>
            {filters.map(({ value, label }) => {
              const count =
                value === 'semua'
                  ? counts.activeAll
                  : value === 'calon_asprak'
                    ? counts.waiting
                    : value === 'asisten'
                      ? counts.activeAsprak
                      : counts.history;
              const isSelected = value === filter;
              return (
                <Pressable
                  key={value}
                  accessibilityRole="button"
                  accessibilityState={{ selected: isSelected }}
                  onPress={() => setFilter(value)}
                  style={[styles.filter, isSelected && styles.selected]}
                >
                  <Text style={[styles.filterLabel, isSelected && styles.selectedLabel]}>
                    {label}
                  </Text>
                  <View style={[styles.filterCount, isSelected && styles.filterCountSelected]}>
                    <Text
                      style={[
                        styles.filterCountText,
                        isSelected && styles.filterCountTextSelected,
                      ]}
                    >
                      {count}
                    </Text>
                  </View>
                </Pressable>
              );
            })}
          </View>
        </View>

        {!!loadError && (
          <View style={styles.card}>
            <Text accessibilityRole="alert" style={styles.error}>
              {loadError}
            </Text>
            <ActionButton title="Muat ulang" secondary onPress={reload} />
          </View>
        )}

        {!loadError && users === null && (
          <View style={styles.stateBox}>
            <Text style={styles.detail}>Memuat daftar pengguna…</Text>
          </View>
        )}
        {users !== null && fromCache && (
          <View style={styles.cacheBanner}>
            <Text style={styles.cacheText}>Menunggu sinkronisasi server untuk mengubah peran.</Text>
          </View>
        )}
        {filtered?.length === 0 && (
          <View style={styles.stateBox}>
            <Text style={styles.emptyTitle}>
              {filter === 'riwayat' ? 'Riwayat kosong' : 'Tidak ada pengguna cocok'}
            </Text>
            <Text style={styles.detail}>
              {filter === 'riwayat'
                ? 'Belum ada riwayat penolakan atau pencabutan Asprak.'
                : 'Coba ubah filter atau kata kunci pencarian.'}
            </Text>
          </View>
        )}

        {filtered && filtered.length > 0 && (
          <Text style={styles.sectionLabel}>DAFTAR PENGGUNA ({filtered.length})</Text>
        )}

        {filtered && filtered.length > 0 && (
          <View style={styles.userListCard}>
            {filtered.map((user, index) => {
              const visual = roleVisual(user.role);
              const userFeedback = feedback[user.uid];
              return (
                <Pressable
                  key={user.uid}
                  accessibilityRole="button"
                  accessibilityLabel={`Detail ${user.name}`}
                  onPress={() => setDetailUserId(user.uid)}
                  style={({ pressed }) => [
                    styles.userRow,
                    index > 0 && styles.userRowDivider,
                    pressed && styles.userRowPressed,
                  ]}
                >
                  <View style={[styles.avatar, { backgroundColor: visual.avatarBg }]}>
                    <Text style={[styles.avatarText, { color: visual.avatarText }]}>
                      {initialsFor(user.name)}
                    </Text>
                  </View>
                  <View style={styles.userIdentity}>
                    <Text style={styles.name} numberOfLines={1}>
                      {user.name}
                    </Text>
                    <Text style={styles.detail} numberOfLines={1}>
                      {user.number} · {roleLabels[user.role]}
                    </Text>
                    {userFeedback ? (
                      <Text
                        numberOfLines={1}
                        style={userFeedback.error ? styles.inlineError : styles.inlineSuccess}
                      >
                        {userFeedback.message}
                      </Text>
                    ) : null}
                  </View>
                  <Text style={styles.chevron}>›</Text>
                </Pressable>
              );
            })}
          </View>
        )}
      </ScrollView>

      <Modal
        visible={detailUser !== null}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setDetailUserId(null)}
      >
        {detailUser ? (
          <SafeAreaView style={styles.modalScreen}>
            <View style={styles.modalHeader}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Kembali"
                onPress={() => setDetailUserId(null)}
                style={({ pressed }) => [styles.backButton, pressed && styles.pressed]}
              >
                <Text style={styles.backButtonText}>‹ Kembali</Text>
              </Pressable>
              <Text style={styles.modalEyebrow}>DETAIL PENGGUNA</Text>
              <Text style={styles.modalTitle}>{detailUser.name}</Text>
            </View>

            <ScrollView
              style={styles.modalScroll}
              contentContainerStyle={styles.modalContent}
              showsVerticalScrollIndicator={false}
            >
              <View style={styles.detailCard}>
                <View style={styles.detailTop}>
                  <View
                    style={[
                      styles.avatar,
                      { backgroundColor: roleVisual(detailUser.role).avatarBg },
                    ]}
                  >
                    <Text
                      style={[
                        styles.avatarText,
                        { color: roleVisual(detailUser.role).avatarText },
                      ]}
                    >
                      {initialsFor(detailUser.name)}
                    </Text>
                  </View>
                  <View style={styles.userIdentity}>
                    <Text style={styles.name}>{detailUser.name}</Text>
                    <Text style={styles.detail}>{detailUser.number}</Text>
                  </View>
                  <StatusChip
                    label={roleLabels[detailUser.role]}
                    tone={roleVisual(detailUser.role).tone}
                  />
                </View>

                <View style={styles.detailRows}>
                  <View style={styles.detailRow}>
                    <Text style={styles.detailLabel}>Nama</Text>
                    <Text style={styles.detailValue}>{detailUser.name}</Text>
                  </View>
                  <View style={styles.detailRow}>
                    <Text style={styles.detailLabel}>NIM / ID</Text>
                    <Text style={styles.detailValue}>{detailUser.number}</Text>
                  </View>
                  <View style={styles.detailRow}>
                    <Text style={styles.detailLabel}>Status</Text>
                    <Text style={styles.detailValue}>{roleLabels[detailUser.role]}</Text>
                  </View>
                </View>

                {detailUser.rejectionReason ? (
                  <Text style={styles.reasonNote}>
                    {rejectionReasonLabels[detailUser.rejectionReason]}
                  </Text>
                ) : null}

                {feedback[detailUser.uid] ? (
                  <View
                    accessibilityLiveRegion="polite"
                    style={[
                      styles.feedback,
                      feedback[detailUser.uid].error && styles.feedbackError,
                    ]}
                  >
                    <Text
                      accessibilityRole={feedback[detailUser.uid].error ? 'alert' : undefined}
                      style={feedback[detailUser.uid].error ? styles.error : styles.success}
                    >
                      {feedback[detailUser.uid].message}
                    </Text>
                  </View>
                ) : null}
              </View>

              {(detailUser.role === 'asisten' || detailClasses.length > 0) && (
                <>
                  <Text style={styles.pickerSectionLabel}>
                    KELAS & LAB DIAMPU ({detailClasses.length})
                  </Text>
                  {detailClasses.length === 0 ? (
                    <View style={styles.detailCard}>
                      <Text style={styles.detail}>Belum ditugaskan ke kelas.</Text>
                    </View>
                  ) : (
                    detailClasses.map((cls) => {
                      const labName = cls.labId
                        ? (labNameById.get(cls.labId) ?? cls.labId)
                        : 'Belum ditetapkan';
                      const defaultSchedule = formatDefaultScheduleLabel(
                        cls.defaultWeekday,
                        cls.defaultStartTime,
                        cls.defaultEndTime,
                      );
                      const partnerNames = cls.assistantIds
                        .filter((uid) => uid !== detailUser.uid)
                        .map((uid) => userNameById.get(uid) ?? 'Asprak lain');
                      return (
                        <Pressable
                          key={cls.id}
                          accessibilityRole="button"
                          accessibilityLabel={`Buka kelas ${cls.className}`}
                          onPress={() => {
                            setDetailUserId(null);
                            router.push(`/kelas/${cls.id}`);
                          }}
                          style={({ pressed }) => [
                            styles.assignedClassCard,
                            pressed && styles.pressed,
                          ]}
                        >
                          <View style={styles.assignedClassBody}>
                            <Text style={styles.choiceCourse}>{cls.courseName}</Text>
                            <Text style={styles.choiceTitle}>{cls.className}</Text>
                            <View style={styles.assignedMetaList}>
                              <Text style={styles.detail}>Lab: {labName}</Text>
                              {defaultSchedule ? (
                                <Text style={styles.detail}>Jadwal: {defaultSchedule}</Text>
                              ) : null}
                              <Text style={styles.detail}>
                                Partner:{' '}
                                {partnerNames.length > 0 ? partnerNames.join(', ') : '-'}
                              </Text>
                            </View>
                          </View>
                          <Text style={styles.chevron}>›</Text>
                        </Pressable>
                      );
                    })
                  )}
                </>
              )}

              {availableActions(detailUser).length > 0 && (
                <View style={styles.detailActions}>
                  <Text style={styles.pickerSectionLabel}>TINDAKAN</Text>
                  {availableActions(detailUser).map((action) => {
                    const disabled = busy || fromCache;
                    const triggerAction = () => {
                      setDetailUserId(null);
                      void prepare({
                        user: detailUser,
                        nextRole: action.nextRole,
                        rejectionReason:
                          'rejectionReason' in action ? action.rejectionReason : undefined,
                      });
                    };
                    if (action.variant === 'primary') {
                      return (
                        <ActionButton
                          key={action.label}
                          title={action.label}
                          disabled={disabled}
                          onPress={triggerAction}
                        />
                      );
                    }
                    const isDanger = action.variant === 'outlineDanger';
                    return (
                      <Pressable
                        key={action.label}
                        accessibilityRole="button"
                        accessibilityLabel={action.label}
                        accessibilityState={{ disabled }}
                        disabled={disabled}
                        onPress={triggerAction}
                        style={({ pressed }) => [
                          styles.outlineAction,
                          isDanger ? styles.outlineDanger : styles.outlineMuted,
                          disabled && styles.outlineDisabled,
                          pressed && !disabled && styles.pressed,
                        ]}
                      >
                        <Text
                          style={[
                            styles.outlineActionText,
                            isDanger ? styles.outlineDangerText : styles.outlineMutedText,
                            disabled && styles.outlineDisabledText,
                          ]}
                        >
                          {action.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              )}
            </ScrollView>
          </SafeAreaView>
        ) : null}
      </Modal>

      <Modal
        visible={assignment !== null}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => {
          setAssignment(null);
          setSelectedChoice(null);
        }}
      >
        <SafeAreaView style={styles.modalScreen}>
          <View style={styles.modalHeader}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Kembali"
              onPress={() => {
                setAssignment(null);
                setSelectedChoice(null);
              }}
              style={({ pressed }) => [styles.backButton, pressed && styles.pressed]}
            >
              <Text style={styles.backButtonText}>‹ Kembali</Text>
            </Pressable>
            <Text style={styles.modalEyebrow}>
              {assignmentIsApproval ? 'PERSETUJUAN ASPRAK' : 'CABUT PENUGASAN'}
            </Text>
            <Text style={styles.modalTitle}>
              {assignmentIsApproval ? 'Pilih Kelas Penugasan' : 'Pilih Kelas yang Dicabut'}
            </Text>
            <Text style={styles.modalSubtitle}>
              {assignmentIsApproval
                ? 'Tentukan kelas awal untuk Asprak ini atau setujui tanpa kelas terlebih dahulu.'
                : 'Pilih kelas yang akses Asprak-nya akan dicabut.'}
            </Text>
          </View>

          <ScrollView
            style={styles.modalScroll}
            contentContainerStyle={styles.modalContent}
            showsVerticalScrollIndicator={false}
          >
            {assignment && (
              <View style={styles.applicantBanner}>
                <Text style={styles.applicantLabel}>AKUN TERPILIH</Text>
                <Text style={styles.applicantName}>{assignment.change.user.name}</Text>
                <Text style={styles.applicantMeta}>
                  {assignment.change.user.number} · {roleLabels[assignment.change.user.role]}
                </Text>
              </View>
            )}

            <Text style={styles.pickerSectionLabel}>
              {assignmentIsApproval ? 'DAFTAR KELAS DALAM CAKUPANMU' : 'KELAS YANG SEDANG DIAMPU'}
            </Text>

            {assignment?.classes.map((item) => {
              const selected = selectedChoice === item.id;
              const blocked = Boolean(item.conflictReason);
              return (
                <Pressable
                  key={item.id}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selected, disabled: blocked }}
                  disabled={blocked}
                  onPress={() => setSelectedChoice(item.id)}
                  style={({ pressed }) => [
                    styles.choiceCard,
                    selected && styles.choiceCardSelected,
                    blocked && styles.choiceCardBlocked,
                    pressed && !blocked && styles.pressed,
                  ]}
                >
                  <View style={styles.choiceBody}>
                    <Text style={styles.choiceCourse}>{item.courseName}</Text>
                    <Text style={[styles.choiceTitle, blocked && styles.choiceTitleBlocked]}>
                      {item.className}
                    </Text>
                    {item.conflictReason && (
                      <View style={styles.conflictPill}>
                        <Text style={styles.conflictText}>{item.conflictReason}</Text>
                      </View>
                    )}
                  </View>
                  <View
                    style={[
                      styles.radioOuter,
                      selected && styles.radioOuterSelected,
                      blocked && styles.radioOuterBlocked,
                    ]}
                  >
                    {selected && <View style={styles.radioInner} />}
                  </View>
                </Pressable>
              );
            })}

            {assignmentIsApproval && (
              <>
                <Text style={styles.pickerSectionLabel}>OPSI LAINNYA</Text>
                <Pressable
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selectedChoice === NO_CLASS_CHOICE }}
                  onPress={() => setSelectedChoice(NO_CLASS_CHOICE)}
                  style={({ pressed }) => [
                    styles.choiceCard,
                    selectedChoice === NO_CLASS_CHOICE && styles.choiceCardSelected,
                    pressed && styles.pressed,
                  ]}
                >
                  <View style={styles.choiceBody}>
                    <Text style={styles.choiceTitle}>Setujui tanpa kelas dulu</Text>
                    <Text style={styles.choiceHelper}>
                      Akun menjadi Asprak aktif dan kelas dapat ditambahkan nanti lewat menu Kelola
                      Asprak.
                    </Text>
                  </View>
                  <View
                    style={[
                      styles.radioOuter,
                      selectedChoice === NO_CLASS_CHOICE && styles.radioOuterSelected,
                    ]}
                  >
                    {selectedChoice === NO_CLASS_CHOICE && <View style={styles.radioInner} />}
                  </View>
                </Pressable>
              </>
            )}
          </ScrollView>

          <View style={styles.modalFooter}>
            <ActionButton
              title={
                assignmentIsApproval
                  ? selectedChoice === NO_CLASS_CHOICE
                    ? 'Lanjutkan Tanpa Kelas'
                    : 'Lanjutkan Persetujuan'
                  : 'Lanjutkan Pencabutan'
              }
              danger={!assignmentIsApproval}
              disabled={!selectedChoice || busy || fromCache}
              onPress={proceedWithAssignment}
            />
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setAssignment(null);
                setSelectedChoice(null);
              }}
              style={({ pressed }) => [styles.cancelLink, pressed && styles.pressed]}
            >
              <Text style={styles.cancelLinkText}>Batal</Text>
            </Pressable>
          </View>
        </SafeAreaView>
      </Modal>

      <ConfirmationModal
        visible={pending !== null && !fromCache && currentTarget?.role === pending.user.role}
        title="Konfirmasi perubahan akses"
        description={
          pending
            ? `${pending.user.name} (${pending.user.number}) · ${pending.classLabel ?? roleLabels[pending.nextRole]}. ${
                pending.nextRole === 'asisten'
                  ? pending.classId
                    ? 'Akses kelas aktif setelah pengajuan disetujui.'
                    : 'Akun Asprak akan disetujui tanpa penugasan kelas. Kelas dapat ditambahkan nanti di menu Kelola Asprak.'
                  : pending.nextRole === 'asprak_dicabut'
                    ? pending.classId
                      ? 'Akses pada kelas ini akan dicabut.'
                      : 'Akses Asprak akun ini akan dicabut.'
                    : pending.rejectionReason
                      ? rejectionReasonLabels[pending.rejectionReason]
                      : ''
              }`
            : ''
        }
        eyebrow="KONFIRMASI PERAN"
        confirmLabel={
          pending?.nextRole === 'asisten' && !pending.classId
            ? 'Setujui tanpa kelas'
            : 'Konfirmasi'
        }
        confirmTestID="confirm-role-change"
        onConfirm={() => void confirm()}
        onCancel={() => setPending(null)}
      />
    </View>
  );
}

const cardShadow = {
  shadowColor: colors.navy,
  shadowOffset: { width: 0, height: 2 },
  shadowOpacity: 0.04,
  shadowRadius: 8,
  elevation: 2,
} as const;

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.background },
  panel: { flex: 1 },
  scrollHeader: { marginHorizontal: -spacing.lg, marginTop: -spacing.md },
  scroll: { flex: 1 },
  content: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    paddingBottom: spacing.xxxl,
    gap: spacing.lg,
  },
  embeddedContent: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.xxxl,
    gap: spacing.lg,
  },
  searchCard: {
    gap: spacing.md,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
    padding: spacing.lg,
    ...cardShadow,
  },
  card: {
    gap: spacing.md,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
    padding: spacing.lg,
    ...cardShadow,
  },
  importHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  importTitleWrap: {
    flex: 1,
    gap: 2,
  },
  importBody: {
    gap: spacing.md,
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.line,
  },
  courseChip: {
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.background,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  courseChipActive: {
    backgroundColor: colors.blue,
    borderColor: colors.blue,
  },
  courseChipText: {
    color: colors.navy,
    fontSize: 13,
    fontWeight: '700',
  },
  courseChipTextActive: {
    color: colors.white,
  },
  sectionLabel: {
    color: colors.muted,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  stateBox: {
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
    padding: spacing.xl,
    alignItems: 'center',
    gap: spacing.xs,
    ...cardShadow,
  },
  emptyTitle: {
    color: colors.navy,
    fontSize: 15,
    fontWeight: '800',
  },
  cacheBanner: {
    borderRadius: radius.md,
    backgroundColor: colors.paleBlue,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  cacheText: {
    color: colors.blue,
    fontSize: 12,
    fontWeight: '700',
  },
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  filter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.line,
    paddingLeft: 12,
    paddingRight: 8,
    paddingVertical: 7,
  },
  selected: { backgroundColor: colors.navy, borderColor: colors.navy },
  filterLabel: { color: colors.navy, fontWeight: '700', fontSize: 12 },
  selectedLabel: { color: colors.white },
  filterCount: {
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 5,
  },
  filterCountSelected: {
    backgroundColor: colors.lime,
  },
  filterCountText: {
    color: colors.navy,
    fontSize: 11,
    fontWeight: '800',
  },
  filterCountTextSelected: {
    color: colors.navy,
  },
  userCard: {
    backgroundColor: colors.white,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.line,
    padding: spacing.xl,
    gap: spacing.md,
    ...cardShadow,
  },
  userHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  userLeft: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: '65%',
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
  },
  avatar: {
    width: 42,
    height: 42,
    flexShrink: 0,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    fontSize: 13,
    fontWeight: '800',
  },
  userIdentity: { flex: 1, minWidth: 0, gap: 4 },
  name: { fontSize: 16, color: colors.navy, fontWeight: '800', lineHeight: 23 },
  detail: { color: colors.muted, fontSize: 12, lineHeight: 18 },
  folderShell: { position: 'relative', marginTop: 8, paddingTop: 7 },
  folderTab: { position: 'absolute', top: 0, left: 18, width: 88, height: 17, borderTopLeftRadius: 10, borderTopRightRadius: 10, backgroundColor: '#D9F58A' },
  reasonNote: {
    color: colors.muted,
    fontSize: 13,
    backgroundColor: colors.background,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  feedback: {
    padding: spacing.md,
    gap: spacing.xs,
    borderRadius: radius.md,
    backgroundColor: '#F0F9F1',
    borderWidth: 1,
    borderColor: '#CBE6CE',
  },
  feedbackError: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
  },
  errorTitle: { color: colors.danger, fontWeight: '800', fontSize: 13 },
  error: { color: colors.danger, fontSize: 13 },
  success: { color: colors.success, fontSize: 13, fontWeight: '600' },
  actions: {
    gap: spacing.sm,
    marginTop: spacing.xs,
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.line,
  },
  outlineAction: {
    borderRadius: radius.md,
    minHeight: 44,
    paddingHorizontal: spacing.lg,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  outlineDanger: {
    backgroundColor: '#FEF2F2',
    borderColor: '#F5C2C2',
  },
  outlineMuted: {
    backgroundColor: colors.background,
    borderColor: colors.line,
  },
  outlineDisabled: {
    backgroundColor: colors.disabled,
    borderColor: colors.disabled,
  },
  outlineActionText: { fontSize: 14, fontWeight: '700', textAlign: 'center' },
  outlineDangerText: { color: colors.danger },
  outlineMutedText: { color: colors.navy },
  outlineDisabledText: { color: colors.muted },
  pressed: { opacity: 0.78 },

  modalScreen: { flex: 1, backgroundColor: colors.background },
  modalHeader: {
    backgroundColor: colors.white,
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 18,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
    gap: 6,
  },
  backButton: { alignSelf: 'flex-start', paddingVertical: 6, paddingRight: 12 },
  backButtonText: { color: colors.blue, fontSize: 15, fontWeight: '800' },
  modalEyebrow: {
    color: colors.blue,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1,
    marginTop: 2,
  },
  modalTitle: { color: colors.navy, fontSize: 22, fontWeight: '800' },
  modalSubtitle: { color: colors.muted, fontSize: 13, lineHeight: 20 },
  modalScroll: { flex: 1 },
  modalContent: { padding: 20, paddingBottom: 32, gap: 12 },
  applicantBanner: {
    backgroundColor: colors.navy,
    borderRadius: 18,
    padding: 16,
    gap: 4,
  },
  applicantLabel: {
    color: colors.lime,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1,
  },
  applicantName: { color: colors.white, fontSize: 17, fontWeight: '800' },
  applicantMeta: { color: '#D5E1FF', fontSize: 13 },
  pickerSectionLabel: {
    color: colors.muted,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1,
    marginTop: 6,
    marginLeft: 2,
  },
  choiceCard: {
    backgroundColor: colors.white,
    borderRadius: radius.lg,
    borderWidth: 1.5,
    borderColor: colors.line,
    padding: spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  choiceCardSelected: {
    borderColor: colors.blue,
    backgroundColor: colors.paleBlue,
  },
  choiceCardBlocked: {
    backgroundColor: '#F7F7F5',
    borderColor: colors.line,
    opacity: 0.85,
  },
  choiceBody: { flex: 1, gap: 4 },
  choiceCourse: {
    color: colors.blue,
    fontSize: 12,
    fontWeight: '700',
  },
  choiceTitle: {
    color: colors.navy,
    fontSize: 16,
    fontWeight: '800',
  },
  choiceTitleBlocked: {
    color: colors.muted,
  },
  choiceHelper: {
    color: colors.muted,
    fontSize: 13,
    lineHeight: 19,
  },
  conflictPill: {
    alignSelf: 'flex-start',
    backgroundColor: colors.peach,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
    marginTop: 4,
  },
  conflictText: {
    color: '#8C4310',
    fontSize: 11,
    fontWeight: '700',
  },
  radioOuter: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.white,
  },
  radioOuterSelected: {
    borderColor: colors.blue,
  },
  radioOuterBlocked: {
    borderColor: colors.disabled,
    backgroundColor: colors.background,
  },
  radioInner: {
    width: 11,
    height: 11,
    borderRadius: 6,
    backgroundColor: colors.blue,
  },
  modalFooter: {
    backgroundColor: colors.white,
    borderTopWidth: 1,
    borderTopColor: colors.line,
    padding: 16,
    gap: 8,
  },
  cancelLink: {
    alignItems: 'center',
    paddingVertical: 10,
  },
  cancelLinkText: {
    color: colors.muted,
    fontSize: 14,
    fontWeight: '700',
  },
  userListCard: {
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
    overflow: 'hidden',
    ...cardShadow,
  },
  userRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: 14,
    gap: 14,
    backgroundColor: colors.white,
  },
  userRowDivider: {
    borderTopWidth: 1,
    borderTopColor: '#F0F2F6',
  },
  userRowPressed: {
    backgroundColor: '#F7F9FC',
  },
  chevron: {
    color: colors.muted,
    fontSize: 22,
    lineHeight: 24,
    fontWeight: '400',
  },
  inlineSuccess: {
    color: colors.success,
    fontSize: 12,
    fontWeight: '600',
  },
  inlineError: {
    color: colors.danger,
    fontSize: 12,
    fontWeight: '600',
  },
  detailCard: {
    backgroundColor: colors.white,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.line,
    padding: spacing.lg,
    gap: spacing.md,
    ...cardShadow,
  },
  detailTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  detailRows: {
    borderTopWidth: 1,
    borderTopColor: colors.line,
    paddingTop: spacing.md,
    gap: spacing.sm,
  },
  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.md,
  },
  detailLabel: {
    color: colors.muted,
    fontSize: 13,
  },
  detailValue: {
    color: colors.navy,
    fontSize: 14,
    fontWeight: '700',
    flexShrink: 1,
    textAlign: 'right',
  },
  assignedClassCard: {
    backgroundColor: colors.white,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.line,
    padding: spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    ...cardShadow,
  },
  assignedClassBody: {
    flex: 1,
    gap: 4,
  },
  assignedMetaList: {
    marginTop: 4,
    gap: 2,
  },
  detailActions: {
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
});
