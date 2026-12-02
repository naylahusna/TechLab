import { useMemo, useState } from 'react';
import { useRouter } from 'expo-router';
import { FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import { Text } from '../../../components/Text';
import { useTabBarScroll } from '../../../core/tab-bar-scroll';
import { colors as themeColors } from '../../../theme/tokens';
import { useAuth } from '../../auth/AuthProvider';
import { ScreenHeader } from '../../practitioner/components/ScreenHeader';
import { ClassCard } from '../components/ClassCard';
import { PracticumHeader } from '../components/PracticumHeader';
import { EmptyState, ErrorState, LoadingState } from '../components/StateViews';
import { SyncStatusBanner } from '../components/SyncStatusBanner';
import { useAssistantClasses } from '../hooks';
import { initialsFor } from '../profile-view';
import { colors, fontWeights, radius, spacing, typography } from '../theme';

type ClassListScreenProps = {
  embeddedInTab?: boolean;
};

export function ClassListScreen({ embeddedInTab = false }: ClassListScreenProps) {
  const router = useRouter();
  const profile = useAuth().profile;
  const onScroll = useTabBarScroll();
  const isAslab = profile?.role === 'admin';
  const profileName = profile?.name ?? 'Aslab';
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
  } = useAssistantClasses();

  const courseOptions = useMemo(
    () => Array.from(new Set(classes.map((item) => item.courseName))).sort((a, b) => a.localeCompare(b)),
    [classes],
  );

  const activeCourse =
    selectedCourse !== 'ALL' && courseOptions.includes(selectedCourse) ? selectedCourse : 'ALL';

  const visibleClasses = useMemo(
    () => (activeCourse === 'ALL' ? classes : classes.filter((item) => item.courseName === activeCourse)),
    [classes, activeCourse],
  );

  const summary = useMemo(() => {
    let totalStudents = 0;
    const uniqueAssistants = new Set<string>();
    for (const item of visibleClasses) {
      totalStudents += item.studentIds.length;
      for (const assistantId of item.assistantIds) uniqueAssistants.add(assistantId);
    }
    return {
      classCount: visibleClasses.length,
      studentCount: totalStudents,
      assistantCount: uniqueAssistants.size,
    };
  }, [visibleClasses]);

  function goBack() {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace(isAslab ? '/kelola-kelas' : '/jadwal');
    }
  }

  function openCreate() {
    router.push('/kelas/new');
  }

  function openClass(classId: string) {
    router.push(`/kelas/${classId}`);
  }

  const listHeader = (
    <View style={styles.headerSection}>
      <View style={styles.summaryCard}>
        <View style={styles.summaryStats}>
          <View style={styles.statBox}>
            <Text style={styles.statNumber}>{summary.classCount}</Text>
            <Text style={styles.statLabel}>Kelas</Text>
          </View>
          <View style={styles.statDivider} />
          <View style={styles.statBox}>
            <Text style={styles.statNumber}>{summary.studentCount}</Text>
            <Text style={styles.statLabel}>Praktikan</Text>
          </View>
          <View style={styles.statDivider} />
          <View style={styles.statBox}>
            <Text style={styles.statNumber}>{summary.assistantCount}</Text>
            <Text style={styles.statLabel}>Asprak</Text>
          </View>
        </View>

        {isAslab && !aslabScopeEmpty ? (
          <Pressable
            accessibilityRole="button"
            onPress={openCreate}
            style={({ pressed }) => [styles.addButton, pressed && styles.pressed]}
          >
            <Text style={styles.addButtonText}>+ Tambah Kelas</Text>
          </Pressable>
        ) : null}
      </View>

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
          {activeCourse === 'ALL' ? 'DAFTAR KELAS PRAKTIKUM' : `KELAS · ${activeCourse.toUpperCase()}`}
        </Text>
      ) : null}
    </View>
  );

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
          contentContainerStyle={[styles.list, visibleClasses.length === 0 && styles.emptyList]}
          ItemSeparatorComponent={() => <View style={styles.separator} />}
          ListHeaderComponent={classes.length > 0 || (isAslab && !aslabScopeEmpty) ? listHeader : undefined}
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
                    ? 'Belum ada kelas dalam cakupan mata kuliahmu. Klik "+ Tambah Kelas" untuk membuat kelas baru.'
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

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  list: {
    width: '100%',
    maxWidth: 760,
    alignSelf: 'center',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    paddingBottom: spacing.xxxl,
  },
  emptyList: {
    flexGrow: 1,
  },
  headerSection: {
    gap: spacing.md,
    marginBottom: spacing.md,
  },
  summaryCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.md,
  },
  summaryStats: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  statBox: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
  },
  statNumber: {
    color: colors.text,
    fontSize: 22,
    fontWeight: fontWeights.bold,
  },
  statLabel: {
    color: colors.textMuted,
    fontSize: typography.caption,
    fontWeight: fontWeights.semibold,
  },
  statDivider: {
    width: 1,
    height: 32,
    backgroundColor: colors.border,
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
    backgroundColor: themeColors.navy,
    borderColor: themeColors.navy,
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
  separator: { height: spacing.md },
});
