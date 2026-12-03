import { useMemo, useState, type ReactNode } from 'react';
import { useRouter } from 'expo-router';
import { FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import { Text } from '../../../components/Text';
import { useTabBarScroll } from '../../../core/tab-bar-scroll';
import { colors as themeColors } from '../../../theme/tokens';
import { useAuth } from '../../auth/AuthProvider';
import { ScreenHeader, type ScreenSummaryItem } from '../../practitioner/components/ScreenHeader';
import { ClassCard } from '../components/ClassCard';
import { PracticumHeader } from '../components/PracticumHeader';
import { EmptyState, ErrorState, LoadingState } from '../components/StateViews';
import { SyncStatusBanner } from '../components/SyncStatusBanner';
import { useAssistantClasses } from '../hooks';
import { initialsFor } from '../profile-view';
import { colors, fontWeights, radius, spacing, typography } from '../theme';
import type { PracticumClass } from '../types';

export type AssistantClassesResource = ReturnType<typeof useAssistantClasses>;

export function summarizeClasses(classes: readonly PracticumClass[]) {
  let studentCount = 0;
  const uniqueAssistants = new Set<string>();
  for (const item of classes) {
    studentCount += item.studentIds.length;
    for (const assistantId of item.assistantIds) uniqueAssistants.add(assistantId);
  }
  return {
    classCount: classes.length,
    studentCount,
    assistantCount: uniqueAssistants.size,
  };
}

export function buildClassHeaderSummary(
  classes: readonly PracticumClass[],
): ScreenSummaryItem[] | undefined {
  if (classes.length === 0) return undefined;
  const summary = summarizeClasses(classes);
  return [
    { value: String(summary.classCount), label: 'kelas' },
    { value: String(summary.studentCount), label: 'praktikan' },
    {
      value: String(summary.assistantCount),
      label: 'asprak',
      tone: summary.assistantCount > 0 ? 'success' : 'light',
    },
  ];
}

type ClassListPanelProps = {
  resource: AssistantClassesResource;
  embedded?: boolean;
  showStandaloneCreate?: boolean;
  scrollHeader?: ReactNode;
};

export function ClassListPanel({
  resource,
  embedded = false,
  showStandaloneCreate = false,
  scrollHeader,
}: ClassListPanelProps) {
  const router = useRouter();
  const profile = useAuth().profile;
  const onScroll = useTabBarScroll();
  const isAslab = profile?.role === 'admin';
  const [selectedCourse, setSelectedCourse] = useState<string>('ALL');
  const {
    status,
    classes,
    error,
    refreshing,
    reload,
    syncError,
    fromCache,
    aslabScopeEmpty,
    retrySync,
  } = resource;

  const courseOptions = useMemo(
    () =>
      Array.from(new Set(classes.map((item) => item.courseName))).sort((a, b) =>
        a.localeCompare(b),
      ),
    [classes],
  );

  const activeCourse =
    selectedCourse !== 'ALL' && courseOptions.includes(selectedCourse) ? selectedCourse : 'ALL';

  const visibleClasses = useMemo(
    () =>
      activeCourse === 'ALL' ? classes : classes.filter((item) => item.courseName === activeCourse),
    [classes, activeCourse],
  );

  function openCreate() {
    router.push('/kelas/new');
  }

  function openClass(classId: string) {
    router.push(`/kelas/${classId}`);
  }

  const showCreateButton =
    showStandaloneCreate && isAslab && !aslabScopeEmpty && classes.length > 0;
  const hasListHeader = showCreateButton || courseOptions.length > 1 || visibleClasses.length > 0;

  const listHeader = (
    <View style={styles.headerSection}>
      {showCreateButton ? (
        <Pressable
          accessibilityRole="button"
          onPress={openCreate}
          style={({ pressed }) => [styles.addButton, pressed && styles.pressed]}
        >
          <Text style={styles.addButtonText}>+ Tambah Kelas</Text>
        </Pressable>
      ) : null}

      {courseOptions.length > 1 ? (
        <View style={styles.filterBlock}>
          <Text style={styles.sectionLabel}>FILTER MATA KULIAH</Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chipRow}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: activeCourse === 'ALL' }}
              onPress={() => setSelectedCourse('ALL')}
              style={[styles.chip, activeCourse === 'ALL' && styles.chipActive]}
            >
              <Text style={[styles.chipText, activeCourse === 'ALL' && styles.chipTextActive]}>
                Semua ({classes.length})
              </Text>
            </Pressable>
            {courseOptions.map((course) => {
              const selected = activeCourse === course;
              return (
                <Pressable
                  key={course}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() => setSelectedCourse(course)}
                  style={[styles.chip, selected && styles.chipActive]}
                >
                  <Text style={[styles.chipText, selected && styles.chipTextActive]}>
                    {course}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      ) : null}

      {visibleClasses.length > 0 ? (
        <Text style={styles.sectionLabel}>
          {activeCourse === 'ALL'
            ? 'DAFTAR KELAS PRAKTIKUM'
            : `KELAS · ${activeCourse.toUpperCase()}`}
        </Text>
      ) : null}
    </View>
  );

  return (
    <View style={styles.panel}>
      {status !== 'ready' ? scrollHeader : null}
      <SyncStatusBanner error={syncError} fromCache={fromCache} onRetry={retrySync} />

      {status === 'loading' && classes.length === 0 ? (
        <LoadingState message="Memuat kelas…" />
      ) : null}

      {status === 'error' ? (
        <ErrorState message={error ?? 'Terjadi kesalahan.'} onRetry={reload} />
      ) : null}

      {status === 'ready' ? (
        <FlatList
          data={visibleClasses}
          keyExtractor={(item) => item.id}
          contentContainerStyle={[
            embedded ? styles.embeddedList : styles.list,
            visibleClasses.length === 0 && styles.emptyList,
          ]}
          ItemSeparatorComponent={() => <View style={styles.separator} />}
          ListHeaderComponent={
            <>
              {scrollHeader ? <View style={styles.scrollHeader}>{scrollHeader}</View> : null}
              {hasListHeader ? listHeader : null}
            </>
          }
          onScroll={onScroll}
          scrollEventThrottle={16}
          renderItem={({ item }) => (
            <ClassCard item={item} onPress={() => openClass(item.id)} />
          )}
          ListEmptyComponent={
            <EmptyState
              title={aslabScopeEmpty ? 'Cakupan mata kuliah belum diatur' : 'Belum ada kelas'}
              message={
                aslabScopeEmpty
                  ? 'Akun Aslab ini belum memiliki dokumen aslabScopes di Firestore. Minta pengelola menetapkan courseNames agar kelas dalam cakupan tampil.'
                  : isAslab
                    ? 'Belum ada kelas dalam cakupan mata kuliahmu. Klik "+ Tambah kelas" untuk membuat kelas baru.'
                    : 'Belum ada kelas yang ditugaskan kepadamu.'
              }
              actionLabel={isAslab && !aslabScopeEmpty ? 'Tambah Kelas' : undefined}
              onAction={isAslab && !aslabScopeEmpty ? openCreate : undefined}
            />
          }
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={reload}
              tintColor={colors.primary}
            />
          }
          showsVerticalScrollIndicator={false}
        />
      ) : null}
    </View>
  );
}

type ClassListScreenProps = {
  embeddedInTab?: boolean;
};

export function ClassListScreen({ embeddedInTab = false }: ClassListScreenProps) {
  const router = useRouter();
  const profile = useAuth().profile;
  const isAslab = profile?.role === 'admin';
  const profileName = profile?.name ?? 'Aslab';
  const resource = useAssistantClasses();
  const canCreate = isAslab && !resource.aslabScopeEmpty;
  const headerSummary =
    resource.status === 'ready' ? buildClassHeaderSummary(resource.classes) : undefined;

  function goBack() {
    if (router.canGoBack()) {
      router.back();
    } else if (isAslab) {
      router.replace({ pathname: '/kelola-pengguna', params: { tab: 'kelas' } });
    } else {
      router.replace('/jadwal');
    }
  }

  function openCreate() {
    router.push('/kelas/new');
  }

  return (
    <View style={styles.screen}>
      {embeddedInTab ? (
        <ScreenHeader
          title={isAslab ? 'Kelola Kelas' : 'Kelas Penugasan'}
          subtitle={
            isAslab
              ? 'Atur kelas praktikum, jadwal sesi, peserta, dan penugasan Asprak.'
              : 'Lihat kelas, partner Asprak, dan jadwal sesi penugasanmu.'
          }
          roleLabel={isAslab ? 'Aslab' : 'Asprak'}
          greeting={profileName}
          initials={initialsFor(profileName)}
          summary={headerSummary}
          actionLabel={canCreate ? '+ Tambah kelas' : undefined}
          onAction={canCreate ? openCreate : undefined}
        />
      ) : (
        <PracticumHeader
          eyebrow={isAslab ? 'Aslab' : 'Asprak'}
          title={isAslab ? 'Kelola Kelas' : 'Kelas Penugasan'}
          subtitle={
            isAslab
              ? 'Tambah kelas dan atur jadwal, peserta, serta Asprak dari detail kelas.'
              : 'Lihat kelas, partner Asprak, dan jadwal sesi penugasanmu.'
          }
          onBack={goBack}
        />
      )}

      <ClassListPanel
        resource={resource}
        embedded={embeddedInTab}
        showStandaloneCreate={!embeddedInTab}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  panel: { flex: 1 },
  scrollHeader: { marginHorizontal: -spacing.lg, marginTop: -spacing.md, marginBottom: spacing.md },
  list: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    paddingBottom: spacing.xxxl,
  },
  embeddedList: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.xxxl,
  },
  emptyList: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.xxl,
    paddingBottom: spacing.xxxl,
  },
  headerSection: {
    gap: spacing.md,
    marginBottom: spacing.md,
  },
  addButton: {
    minHeight: 46,
    borderRadius: radius.md,
    backgroundColor: themeColors.lime,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
  },
  addButtonText: {
    color: themeColors.navy,
    fontSize: typography.body,
    fontWeight: fontWeights.bold,
  },
  pressed: { opacity: 0.85 },
  filterBlock: {
    gap: spacing.xs,
  },
  sectionLabel: {
    color: colors.textMuted,
    fontSize: 11,
    fontWeight: fontWeights.bold,
    letterSpacing: 0.8,
  },
  chipRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    paddingVertical: 2,
  },
  chip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  chipActive: {
    backgroundColor: themeColors.blue,
    borderColor: themeColors.blue,
  },
  chipText: {
    color: colors.text,
    fontSize: typography.caption,
    fontWeight: fontWeights.semibold,
  },
  chipTextActive: {
    color: themeColors.white,
    fontWeight: fontWeights.bold,
  },
  separator: { height: spacing.lg },
});
