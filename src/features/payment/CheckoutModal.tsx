import { Alert, Linking, Modal, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Text } from '../../components/Text';
import { colors } from '../../theme/tokens';
import { isAllowedMidtransCheckoutUrl } from './api';
import { CheckoutWebView } from './CheckoutWebView';
import { formatIdr, type CheckoutSession } from './types';

type Props = {
  session: CheckoutSession | null;
  onCloseAndVerify: () => void;
};

export function CheckoutModal({ session, onCloseAndVerify }: Props) {
  const insets = useSafeAreaInsets();
  if (!session) return null;

  function handleOpenExternalBrowser() {
    if (!session || !isAllowedMidtransCheckoutUrl(session.redirectUrl)) return;
    void Linking.openURL(session.redirectUrl).catch(() => {
      Alert.alert('Buka di Browser', 'Gagal membuka tautan Midtrans Sandbox di browser.');
    });
  }

  return (
    <Modal
      visible
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={onCloseAndVerify}
    >
      <View style={styles.screen}>
        <View style={[styles.bar, { paddingTop: Math.max(insets.top, 12) + 8 }]}>
          <View style={styles.meta}>
            <Text style={styles.title}>Midtrans Sandbox</Text>
            <Text style={styles.subtitle} numberOfLines={1}>
              {formatIdr(session.amountIdr)} · {session.orderId}
            </Text>
          </View>
          <View style={styles.barActions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Buka halaman Midtrans di browser perangkat"
              onPress={handleOpenExternalBrowser}
              style={({ pressed }) => [styles.browserBtn, pressed && styles.pressed]}
            >
              <Text style={styles.browserLabel}>Browser</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Tutup checkout dan periksa status pembayaran"
              onPress={onCloseAndVerify}
              style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
            >
              <Text style={styles.closeLabel}>Selesai</Text>
            </Pressable>
          </View>
        </View>
        <View style={styles.notice}>
          <Text style={styles.noticeText}>
            Status lunas hanya diperbarui setelah verifikasi server & webhook Midtrans Sandbox.
          </Text>
        </View>
        <CheckoutWebView redirectUrl={session.redirectUrl} onReturnDetected={onCloseAndVerify} />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.white },
  bar: {
    backgroundColor: colors.blue,
    paddingHorizontal: 16,
    paddingBottom: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  meta: { flex: 1, gap: 2 },
  title: { color: colors.white, fontSize: 16, fontWeight: '800' },
  subtitle: { color: colors.onBlue, fontSize: 12, fontWeight: '600' },
  barActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  browserBtn: {
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#FFFFFF55',
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  browserLabel: { color: colors.white, fontSize: 12, fontWeight: '700' },
  closeBtn: {
    backgroundColor: colors.lime,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  closeLabel: { color: colors.navy, fontSize: 13, fontWeight: '800' },
  pressed: { opacity: 0.75 },
  notice: {
    backgroundColor: colors.paleBlue,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  noticeText: { color: colors.navy, fontSize: 12, lineHeight: 18 },
});
