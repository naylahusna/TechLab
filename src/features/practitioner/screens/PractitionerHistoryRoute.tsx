import { Redirect, useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { routeRedirectForRole } from '../../../core/navigation';
import { useAuth } from '../../auth/AuthProvider';
import { usePractitionerHistory } from '../../practicum';
import { ErrorState, LoadingState } from '../../practicum/components/StateViews';
import { SyncStatusBanner } from '../../practicum/components/SyncStatusBanner';
import { initialsFor } from '../../practicum/profile-view';
import { colors } from '../../../theme/tokens';
import { RiwayatScreen } from './RiwayatScreen';

export function PractitionerHistoryRoute() {
  const auth = useAuth();
  const router = useRouter();
  const history = usePractitionerHistory();
  const profile = auth.profile;

  const redirect = routeRedirectForRole(profile?.role, 'practitioner');
  if (redirect) return <Redirect href={redirect} />;
  if (!profile) return <Redirect href="/" />;

  if (history.status === 'loading') {
    return (
      <View style={styles.screen}>
        <LoadingState message="Memuat riwayat kehadiran…" />
      </View>
    );
  }

  if (history.status === 'error') {
    return (
      <View style={styles.screen}>
        <ErrorState
          message={history.error ?? 'Tidak dapat memuat riwayat kehadiran.'}
          onRetry={history.reload}
        />
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      <SyncStatusBanner error={null} fromCache={history.fromCache} onRetry={history.reload} />
      <RiwayatScreen
        items={history.items}
        praktikanName={profile.name}
        praktikanInitials={initialsFor(profile.name)}
        onBack={() => router.back()}
      />
    </View>
  );
}

const styles = StyleSheet.create({ screen: { flex: 1, backgroundColor: colors.background } });
