import { useState } from 'react';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { routeRedirectForRole } from '../../core/navigation';
import { useAuth } from '../../features/auth/AuthProvider';
import { AssistantRekapScreen } from '../../features/assistant';
import { NavigationLandingScreen } from '../../features/navigation/NavigationLandingScreen';
import { usePermissions } from '../../features/permission/hooks';
import { PermissionListPanel } from '../../features/permission/PermissionListScreen';
import { RiwayatScreen } from '../../features/practitioner';
import {
  countPendingPermissions,
  resolveRiwayatSegment,
  type RiwayatSegment,
} from '../../features/practitioner/lib/history-tab';
import { useAssistantRecapOverview, usePractitionerHistory } from '../../features/practicum';
import { ErrorState, LoadingState } from '../../features/practicum/components/StateViews';
import { initialsFor } from '../../features/practicum/profile-view';
import { colors } from '../../theme/tokens';
import { SyncStatusBanner } from '../../features/practicum/components/SyncStatusBanner';

export default function RecordsRoute() {
  const auth = useAuth();

  const redirect = routeRedirectForRole(auth.profile?.role, 'participant-or-assistant');
  if (redirect) return <Redirect href={redirect} />;
  if (!auth.profile) return <Redirect href="/" />;
  if (auth.profile.role === 'asisten') return <AssistantRecords />;
  if (auth.profile.role === 'praktikan') return <PractitionerRecords />;
  return <NavigationLandingScreen page="catatan" />;
}

function AssistantRecords() {
  const auth = useAuth();
  const router = useRouter();
  const overview = useAssistantRecapOverview();
  const profile = auth.profile;

  if (overview.status === 'loading') {
    return (
      <View style={styles.screen}>
        <LoadingState message="Memuat rekap kehadiran…" />
      </View>
    );
  }

  if (overview.status === 'error') {
    return (
      <View style={styles.screen}>
        <ErrorState
          message={overview.error ?? 'Tidak dapat memuat rekap kehadiran.'}
          onRetry={overview.reload}
        />
      </View>
    );
  }

  return (
    <AssistantRekapScreen
      items={overview.items}
      assistantName={profile?.name}
      assistantInitials={profile ? initialsFor(profile.name) : undefined}
      onSelectSession={(sessionId) => router.push(`/sesi/${sessionId}`)}
    />
  );
}

function PractitionerRecords() {
  const auth = useAuth();
  const router = useRouter();
  const params = useLocalSearchParams<{ tab?: string | string[] }>();
  const history = usePractitionerHistory();
  const permissions = usePermissions();
  const profile = auth.profile;

  const [segmentOverride, setSegmentOverride] = useState<{
    paramKey: string;
    segment: RiwayatSegment;
  } | null>(null);
  const paramKey = Array.isArray(params.tab) ? (params.tab[0] ?? '') : (params.tab ?? '');
  const activeSegment: RiwayatSegment =
    segmentOverride?.paramKey === paramKey
      ? segmentOverride.segment
      : resolveRiwayatSegment(params.tab);

  function handleChangeSegment(next: RiwayatSegment) {
    setSegmentOverride({ paramKey, segment: next });
    router.setParams({ tab: next });
  }

  const presensiFallback =
    history.status === 'loading' ? (
      <LoadingState message="Memuat riwayat kehadiran…" />
    ) : history.status === 'error' ? (
      <ErrorState
        message={history.error ?? 'Tidak dapat memuat riwayat kehadiran.'}
        onRetry={history.reload}
      />
    ) : null;

  return (
    <View style={styles.screen}>
      <RiwayatScreen
        items={history.items}
        praktikanName={profile?.name}
        praktikanInitials={profile ? initialsFor(profile.name) : undefined}
        activeSegment={activeSegment}
        onChangeSegment={handleChangeSegment}
        pendingPermissionCount={countPendingPermissions(permissions.data)}
        syncBanner={
          history.status === 'ready' ? (
            <SyncStatusBanner error={null} fromCache={history.fromCache} onRetry={history.reload} />
          ) : null
        }
        presensiFallback={presensiFallback}
        permissionContent={<PermissionListPanel resource={permissions} embedded />}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
});
