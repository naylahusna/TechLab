import { useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { WebView } from 'react-native-webview';

import { ActionButton } from '../../components/ActionButton';
import { Text } from '../../components/Text';
import { colors } from '../../theme/tokens';

type Props = {
  redirectUrl: string;
  onReturnDetected: () => void;
};

function isFinishNavigationUrl(url: string): boolean {
  const lower = url.toLowerCase();
  return (
    lower.startsWith('techlab://') ||
    lower.includes('/payment/finish') ||
    lower.includes('transaction_status=')
  );
}

export function CheckoutWebView({ redirectUrl, onReturnDetected }: Props) {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  if (loadError) {
    return (
      <View style={styles.fallback}>
        <Text style={styles.title}>Halaman Midtrans Sandbox gagal dimuat</Text>
        <Text style={styles.body}>
          Periksa koneksi internet kamu, lalu muat ulang halaman checkout atau periksa status
          pembayaran di server.
        </Text>
        <ActionButton
          title="Muat ulang checkout"
          onPress={() => {
            setLoadError(false);
            setLoading(true);
            setReloadKey((n) => n + 1);
          }}
        />
        <ActionButton secondary title="Periksa status pembayaran" onPress={onReturnDetected} />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <WebView
        key={reloadKey}
        source={{ uri: redirectUrl }}
        originWhitelist={['https://*']}
        javaScriptEnabled
        domStorageEnabled
        startInLoadingState={false}
        onLoadStart={() => setLoading(true)}
        onLoadEnd={() => setLoading(false)}
        onError={() => {
          setLoading(false);
          setLoadError(true);
        }}
        onShouldStartLoadWithRequest={(request) => {
          if (isFinishNavigationUrl(request.url)) {
            onReturnDetected();
            return false;
          }
          return request.url.startsWith('https://');
        }}
        style={styles.webview}
      />
      {loading && (
        <View style={styles.overlay} pointerEvents="none">
          <ActivityIndicator color={colors.blue} size="large" />
          <Text style={styles.loadingText}>Membuka Midtrans Sandbox…</Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.white },
  webview: { flex: 1 },
  overlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: '#FFFFFFEA',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  loadingText: { color: colors.navy, fontSize: 14, fontWeight: '600' },
  fallback: {
    flex: 1,
    padding: 24,
    justifyContent: 'center',
    gap: 14,
    backgroundColor: colors.background,
  },
  title: { color: colors.navy, fontSize: 18, fontWeight: '800', textAlign: 'center' },
  body: { color: colors.muted, fontSize: 14, lineHeight: 22, textAlign: 'center' },
});
