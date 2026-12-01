import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, Linking, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { StatusChip } from '../../components/StatusChip';
import { Text } from '../../components/Text';
import { ActionButton } from '../../components/ActionButton';
import { colors, radius, spacing } from '../../theme/tokens';
import { useAuth } from '../auth/AuthProvider';
import { registerDevicePush, type PushState } from './device';
import { pushStatus, pushMessages } from './status';

const statusMeta: Record<
  PushState,
  { label: string; tone: 'neutral' | 'info' | 'success' | 'warning' | 'danger' }
> = {
  ready: { label: 'Aktif', tone: 'success' },
  loading: { label: 'Memeriksa…', tone: 'info' },
  denied: { label: 'Izin nonaktif', tone: 'danger' },
  error: { label: 'Belum terhubung', tone: 'warning' },
  unsupported: { label: 'Khusus mobile', tone: 'neutral' },
};

export function NotificationSettings() {
  const { account } = useAuth();
  const router = useRouter();
  const rawStatus = useSyncExternalStore(
    pushStatus.subscribe,
    pushStatus.getSnapshot,
    pushStatus.getSnapshot,
  );
  const [checking, setChecking] = useState(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const displayStatus: PushState = checking ? 'loading' : rawStatus;
  const badge = statusMeta[displayStatus];

  async function recheck() {
    if (!account || checking || rawStatus === 'loading') return;
    setChecking(true);
    try {
      await Promise.all([
        registerDevicePush(account.uid, pushStatus.set),
        new Promise((resolve) => setTimeout(resolve, 450)),
      ]);
    } finally {
      if (mounted.current) setChecking(false);
    }
  }

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <Text style={styles.title}>Notifikasi kegiatan</Text>
        <StatusChip label={badge.label} tone={badge.tone} />
      </View>
      <View style={styles.statusBox}>
        {displayStatus === 'loading' ? (
          <View style={styles.loadingRow}>
            <ActivityIndicator size="small" color={colors.blue} />
            <Text accessibilityLiveRegion="polite" style={styles.copy}>
              {pushMessages.loading}
            </Text>
          </View>
        ) : (
          <Text accessibilityLiveRegion="polite" style={styles.copy}>
            {pushMessages[displayStatus]}
          </Text>
        )}
      </View>
      {displayStatus === 'denied' && (
        <ActionButton
          title="Buka pengaturan notifikasi"
          secondary
          onPress={() => {
            void Linking.openSettings().catch(() => pushStatus.set('error'));
          }}
        />
      )}
      {rawStatus !== 'unsupported' && (
        <ActionButton
          title={displayStatus === 'loading' ? 'Memeriksa…' : 'Periksa ulang notifikasi'}
          secondary
          disabled={displayStatus === 'loading'}
          onPress={() => {
            void recheck();
          }}
        />
      )}
      <ActionButton title="Lihat pemberitahuan" onPress={() => router.push('/notifikasi')} />
    </View>
  );
}
const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.white,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.line,
    padding: spacing.xxl,
    gap: spacing.lg,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    flexWrap: 'wrap',
  },
  title: { color: colors.navy, fontSize: 20, fontWeight: '800' },
  statusBox: {
    minHeight: 72,
    justifyContent: 'center',
    backgroundColor: colors.background,
    borderRadius: radius.lg,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  copy: { color: colors.navy, fontSize: 14, lineHeight: 21, flexShrink: 1 },
});
