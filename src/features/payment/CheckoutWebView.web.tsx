import { Linking, StyleSheet, View } from 'react-native';

import { ActionButton } from '../../components/ActionButton';
import { Text } from '../../components/Text';
import { colors } from '../../theme/tokens';

type Props = {
  redirectUrl: string;
  onReturnDetected: () => void;
};

export function CheckoutWebView({ redirectUrl, onReturnDetected }: Props) {
  return (
    <View style={styles.container}>
      <View style={styles.card}>
        <Text style={styles.eyebrow}>MIDTRANS SANDBOX CHECKOUT</Text>
        <Text style={styles.title}>Lanjutkan di tab Midtrans Sandbox</Text>
        <Text style={styles.body}>
          Buka halaman checkout resmi Midtrans Sandbox pada tab baru, selesaikan pembayaran uji
          coba, lalu kembali ke sini untuk memverifikasi status pembayaran dari server.
        </Text>
        <ActionButton
          title="Buka halaman Midtrans Sandbox"
          onPress={() => {
            void Linking.openURL(redirectUrl);
          }}
        />
        {redirectUrl.includes('.sandbox.midtrans.com') && (
          <ActionButton
            secondary
            title="Buka Midtrans Simulator (VA / QRIS)"
            onPress={() => {
              void Linking.openURL('https://simulator.sandbox.midtrans.com/');
            }}
          />
        )}
        <ActionButton
          secondary
          title="Saya sudah selesai — Periksa status"
          onPress={onReturnDetected}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  card: {
    width: '100%',
    maxWidth: 460,
    backgroundColor: colors.white,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: colors.line,
    padding: 24,
    gap: 14,
  },
  eyebrow: {
    color: colors.blue,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1,
  },
  title: {
    color: colors.navy,
    fontSize: 20,
    fontWeight: '800',
  },
  body: {
    color: colors.muted,
    fontSize: 14,
    lineHeight: 22,
  },
});
