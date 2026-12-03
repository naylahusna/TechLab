import { useState } from 'react';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import { Text } from '../../components/Text';
import { useAuth } from '../auth/AuthProvider';
import {
  buildClassHeaderSummary,
  ClassListPanel,
  useAssistantClasses,
} from '../practicum';
import { initialsFor } from '../practicum/profile-view';
import { ScreenHeader } from '../practitioner/components/ScreenHeader';
import { colors, fontWeights, radius, spacing, typography } from '../practitioner/theme';
import {
  AdminUsersPanel,
  buildAdminUsersHeaderSummary,
  useAdminUsers,
} from './AdminUsersScreen';
import {
  countWaitingAsprak,
  resolveAdminManageSegment,
  type AdminManageSegment,
} from './manage-tab';

export function AdminManageScreen() {
  const { profile } = useAuth();
  if (!profile) return <Redirect href="/" />;
  if (profile.role !== 'admin') return <Redirect href="/jadwal" />;
  return <AdminManageContent key={profile.uid} profileName={profile.name} />;
}

function AdminManageContent({ profileName }: { profileName: string }) {
  const router = useRouter();
  const params = useLocalSearchParams<{ tab?: string | string[]; importAsprak?: string | string[] }>();
  const classesResource = useAssistantClasses();
  const usersResource = useAdminUsers();
  const autoOpenImport =
    (Array.isArray(params.importAsprak) ? params.importAsprak[0] : params.importAsprak) === '1';

  const [segmentOverride, setSegmentOverride] = useState<{
    paramKey: string;
    segment: AdminManageSegment;
  } | null>(null);
  const paramKey = Array.isArray(params.tab) ? (params.tab[0] ?? '') : (params.tab ?? '');
  const activeSegment: AdminManageSegment =
    segmentOverride?.paramKey === paramKey
      ? segmentOverride.segment
      : resolveAdminManageSegment(params.tab);

  function handleChangeSegment(next: AdminManageSegment) {
    setSegmentOverride({ paramKey, segment: next });
    router.setParams({ tab: next });
  }

  const isUsersSegment = activeSegment === 'pengguna';
  const waitingCount = countWaitingAsprak(usersResource.users ?? []);
  const canCreateClass = !isUsersSegment && !classesResource.aslabScopeEmpty;
  const headerSummary = isUsersSegment
    ? buildAdminUsersHeaderSummary(usersResource.users, usersResource.counts)
    : classesResource.status === 'ready'
      ? buildClassHeaderSummary(classesResource.classes)
      : undefined;

  const scrollHeader = (
    <>
      <ScreenHeader
        title={isUsersSegment ? 'Kelola Pengguna' : 'Kelola Kelas'}
        subtitle={
          isUsersSegment
            ? 'Kelola akun dan penugasan Asprak.'
            : 'Kelola kelas, jadwal, peserta, dan Asprak.'
        }
        roleLabel="Aslab"
        greeting={profileName}
        initials={initialsFor(profileName)}
        summary={headerSummary}
        actionLabel={canCreateClass ? '+ Tambah kelas' : undefined}
        onAction={canCreateClass ? () => router.push('/kelas/new') : undefined}
      />

      <View style={styles.segmentWrap}>
        <View accessibilityRole="tablist" style={styles.segmentTrack}>
          <Pressable
            testID="kelola-segment-kelas"
            accessibilityRole="tab"
            accessibilityLabel="Kelola kelas"
            accessibilityState={{ selected: !isUsersSegment }}
            onPress={() => handleChangeSegment('kelas')}
            style={({ pressed }) => [
              styles.segmentButton,
              !isUsersSegment && styles.segmentButtonActive,
              pressed && styles.segmentPressed,
            ]}
          >
            <Text
              style={[
                styles.segmentLabel,
                !isUsersSegment && styles.segmentLabelActive,
              ]}
            >
              Kelas
            </Text>
          </Pressable>
          <Pressable
            testID="kelola-segment-pengguna"
            accessibilityRole="tab"
            accessibilityLabel={
              waitingCount > 0
                ? `Kelola pengguna, ${waitingCount} menunggu`
                : 'Kelola pengguna'
            }
            accessibilityState={{ selected: isUsersSegment }}
            onPress={() => handleChangeSegment('pengguna')}
            style={({ pressed }) => [
              styles.segmentButton,
              isUsersSegment && styles.segmentButtonActive,
              pressed && styles.segmentPressed,
            ]}
          >
            <Text
              style={[
                styles.segmentLabel,
                isUsersSegment && styles.segmentLabelActive,
              ]}
            >
              Pengguna
            </Text>
            {waitingCount > 0 ? (
              <View
                style={[
                  styles.segmentBadge,
                  isUsersSegment && styles.segmentBadgeActive,
                ]}
              >
                <Text
                  style={[
                    styles.segmentBadgeText,
                    isUsersSegment && styles.segmentBadgeTextActive,
                  ]}
                >
                  {waitingCount}
                </Text>
              </View>
            ) : null}
          </Pressable>
        </View>
      </View>
    </>
  );

  return (
    <View style={styles.screen}>
      <View style={styles.contentArea}>
        {isUsersSegment ? (
          <AdminUsersPanel
            resource={usersResource}
            classes={classesResource.classes}
            onClassesChanged={classesResource.reload}
            initialShowImport={autoOpenImport}
            embedded
            scrollHeader={scrollHeader}
          />
        ) : (
          <ClassListPanel resource={classesResource} embedded scrollHeader={scrollHeader} />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  segmentWrap: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.xs,
  },
  segmentTrack: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    padding: 4,
    gap: 4,
  },
  segmentButton: {
    flex: 1,
    minHeight: 44,
    borderRadius: radius.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
  },
  segmentButtonActive: {
    backgroundColor: colors.primary,
  },
  segmentPressed: {
    opacity: 0.85,
  },
  segmentLabel: {
    color: colors.textMuted,
    fontSize: typography.body,
    fontWeight: fontWeights.bold,
  },
  segmentLabelActive: {
    color: colors.white,
  },
  segmentBadge: {
    minWidth: 20,
    height: 20,
    borderRadius: radius.pill,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primarySoft,
  },
  segmentBadgeActive: {
    backgroundColor: colors.successSoft,
  },
  segmentBadgeText: {
    color: colors.text,
    fontSize: 11,
    fontWeight: fontWeights.bold,
  },
  segmentBadgeTextActive: {
    color: colors.text,
  },
  contentArea: {
    flex: 1,
  },
});
