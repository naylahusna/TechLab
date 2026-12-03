import { type ComponentRef, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';

import { ActionButton } from '../../components/ActionButton';
import { Text } from '../../components/Text';
import { colors } from '../../theme/tokens';
import { isAllowedMidtransCheckoutUrl } from './api';

type Props = {
  redirectUrl: string;
  onReturnDetected: () => void;
};

type SimulatorPresetKey = 'all' | 'qris' | 'bca' | 'bni' | 'bri' | 'permata';

const SIMULATOR_PRESETS: readonly { key: SimulatorPresetKey; label: string; url: string }[] = [
  { key: 'qris', label: 'QRIS', url: 'https://simulator.sandbox.midtrans.com/v2/qris/index' },
  { key: 'bca', label: 'BCA VA', url: 'https://simulator.sandbox.midtrans.com/bca/va/index' },
  { key: 'bni', label: 'BNI VA', url: 'https://simulator.sandbox.midtrans.com/bni/va/index' },
  { key: 'bri', label: 'BRI VA', url: 'https://simulator.sandbox.midtrans.com/bri/va/index' },
  {
    key: 'permata',
    label: 'Permata VA',
    url: 'https://simulator.sandbox.midtrans.com/permata/va/index',
  },
  { key: 'all', label: 'Semua', url: 'https://simulator.sandbox.midtrans.com/' },
];

const MAX_DOWNLOAD_BASE64_LEN = 7_000_000;

function isSandboxCheckoutUrl(rawUrl: string): boolean {
  try {
    return new URL(rawUrl).hostname.toLowerCase().endsWith('.sandbox.midtrans.com');
  } catch {
    return false;
  }
}

function buildQrisAutofillScript(qrisUrl: string): string {
  const safeJson = JSON.stringify(qrisUrl);
  return `
(function () {
  var value = ${safeJson};
  var input =
    document.querySelector('input[name="qrCodeUrl"]') ||
    document.querySelector('input[type="url"]') ||
    document.querySelector('input[type="text"]') ||
    document.querySelector('input:not([type="hidden"]):not([type="submit"]):not([type="button"])');
  if (!input) return;
  var setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
  if (setter) setter.call(input, value);
  else input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
})();
true;
`;
}

const DOWNLOAD_BRIDGE_JS = `
(function () {
  if (window.__techlabDownloadBridgeInstalled) return;
  window.__techlabDownloadBridgeInstalled = true;
  var lastHandledAt = 0;
  var lastQrisUrl = '';

  function postMessage(payload) {
    if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
      window.ReactNativeWebView.postMessage(JSON.stringify(payload));
    }
  }

  function postDownload(payload) {
    lastHandledAt = Date.now();
    postMessage(payload);
  }

  function scanForQrisUrl() {
    var imgs = document.querySelectorAll('img');
    for (var i = 0; i < imgs.length; i++) {
      var src = imgs[i].getAttribute('src') || imgs[i].src || '';
      if (src.indexOf('https://') === 0 && src.indexOf('/qr-code') !== -1) {
        if (src !== lastQrisUrl) {
          lastQrisUrl = src;
          postMessage({ type: 'qris-url-detected', url: src });
        }
        return src;
      }
    }
    return '';
  }

  setInterval(scanForQrisUrl, 1200);
  if (typeof MutationObserver !== 'undefined') {
    try {
      var obs = new MutationObserver(scanForQrisUrl);
      var startObs = function () {
        if (document.body) obs.observe(document.body, { childList: true, subtree: true, attributes: true });
      };
      if (document.body) startObs();
      else document.addEventListener('DOMContentLoaded', startObs);
    } catch (e) {}
  }

  function sendBlob(blob, filename) {
    var reader = new FileReader();
    reader.onloadend = function () {
      if (typeof reader.result === 'string' && reader.result.indexOf('data:image/') === 0) {
        postDownload({ type: 'download-base64', filename: filename, dataUrl: reader.result });
      }
    };
    reader.readAsDataURL(blob);
  }

  function handleHref(href, filename) {
    if (!href || typeof href !== 'string') return false;
    var cleanName = (filename && String(filename).trim()) || 'qris-techlab.png';
    if (href.indexOf('data:image/') === 0) {
      postDownload({ type: 'download-base64', filename: cleanName, dataUrl: href });
      return true;
    }
    if (href.indexOf('blob:') === 0) {
      fetch(href)
        .then(function (res) { return res.blob(); })
        .then(function (blob) { sendBlob(blob, cleanName); })
        .catch(function () {});
      return true;
    }
    if (href.indexOf('https://') === 0 && (filename || href.indexOf('/qr-code') !== -1)) {
      postDownload({ type: 'download-url', filename: cleanName, url: href });
      return true;
    }
    return false;
  }

  function extractVisibleQrFallback() {
    var imgs = Array.prototype.slice.call(document.querySelectorAll('img'));
    for (var i = 0; i < imgs.length; i++) {
      var src = imgs[i].getAttribute('src') || imgs[i].src || '';
      var alt = (imgs[i].getAttribute('alt') || '').toLowerCase();
      if (src.indexOf('/qr-code') !== -1 || src.indexOf('data:image/') === 0 || alt.indexOf('qr') !== -1) {
        if (handleHref(src, 'qris-techlab.png')) return true;
      }
    }
    var canvases = Array.prototype.slice.call(document.querySelectorAll('canvas'));
    for (var j = 0; j < canvases.length; j++) {
      try {
        var dataUrl = canvases[j].toDataURL('image/png');
        if (dataUrl && dataUrl.indexOf('data:image/') === 0) {
          postDownload({ type: 'download-base64', filename: 'qris-techlab.png', dataUrl: dataUrl });
          return true;
        }
      } catch (e) {}
    }
    return false;
  }

  var origAnchorClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    var href = this.getAttribute('href') || this.href || '';
    var hasDownload = this.hasAttribute('download');
    if ((hasDownload || href.indexOf('blob:') === 0 || href.indexOf('data:image/') === 0 || href.indexOf('/qr-code') !== -1) &&
        handleHref(href, this.getAttribute('download') || 'qris-techlab.png')) {
      return;
    }
    return origAnchorClick.apply(this, arguments);
  };

  var origOpen = window.open;
  window.open = function (url) {
    if (typeof url === 'string' && (url.indexOf('/qr-code') !== -1 || url.indexOf('data:image/') === 0 || url.indexOf('blob:') === 0)) {
      handleHref(url, 'qris-techlab.png');
      return null;
    }
    return origOpen ? origOpen.apply(window, arguments) : null;
  };

  document.addEventListener('click', function (event) {
    var node = event.target;
    var anchor = null;
    var btn = null;
    while (node && node !== document.body) {
      if (!anchor && node.tagName === 'A') anchor = node;
      if (!btn && (node.tagName === 'BUTTON' || node.getAttribute('role') === 'button')) btn = node;
      node = node.parentElement;
    }
    if (anchor) {
      var href = anchor.getAttribute('href') || anchor.href || '';
      var hasDownload = anchor.hasAttribute('download');
      if ((hasDownload || href.indexOf('blob:') === 0 || href.indexOf('data:image/') === 0 || href.indexOf('/qr-code') !== -1) &&
          handleHref(href, anchor.getAttribute('download') || 'qris-techlab.png')) {
        event.preventDefault();
        return;
      }
    }
    var clickable = btn || anchor;
    var label = clickable ? (clickable.innerText || clickable.textContent || '').toLowerCase() : '';
    if (label.indexOf('download') !== -1 || label.indexOf('unduh') !== -1) {
      var clickedAt = Date.now();
      setTimeout(function () {
        if (lastHandledAt < clickedAt) {
          extractVisibleQrFallback();
        }
      }, 350);
    }
  }, true);
})();
true;
`;

function sanitizeFilename(raw: unknown, extension: string): string {
  const base =
    typeof raw === 'string' && raw.trim()
      ? raw.trim().replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 64)
      : `qris-techlab.${extension}`;
  return base.includes('.') ? base : `${base}.${extension}`;
}

async function shareDownloadedFile(uri: string, mimeType: string) {
  if (!(await Sharing.isAvailableAsync())) {
    Alert.alert('Unduh QRIS', 'Fitur berbagi/simpan file tidak tersedia di perangkat ini.');
    return;
  }
  await Sharing.shareAsync(uri, {
    mimeType,
    dialogTitle: 'Simpan atau Bagikan QRIS Pembayaran',
  });
}

function isFinishNavigationUrl(url: string): boolean {
  const lower = url.toLowerCase();
  return (
    lower.startsWith('techlab://') ||
    lower.includes('/payment/finish') ||
    lower.includes('transaction_status=')
  );
}

export function CheckoutWebView({ redirectUrl, onReturnDetected }: Props) {
  const isSandbox = isSandboxCheckoutUrl(redirectUrl);
  const [activeTab, setActiveTab] = useState<'checkout' | 'simulator'>('checkout');
  const [simulatorPreset, setSimulatorPreset] = useState<SimulatorPresetKey>('bca');
  const [simulatorOpened, setSimulatorOpened] = useState(false);
  const [detectedQrisUrl, setDetectedQrisUrl] = useState<string | null>(null);
  const [simLoading, setSimLoading] = useState(false);
  const simWebViewRef = useRef<ComponentRef<typeof WebView> | null>(null);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  const activePreset =
    SIMULATOR_PRESETS.find((item) => item.key === simulatorPreset) ?? SIMULATOR_PRESETS[0];

  useEffect(() => {
    if (!loading) return;
    const timer = setTimeout(() => setLoading(false), 12_000);
    return () => clearTimeout(timer);
  }, [loading, reloadKey]);

  useEffect(() => {
    if (!simLoading) return;
    const timer = setTimeout(() => setSimLoading(false), 12_000);
    return () => clearTimeout(timer);
  }, [simLoading, activePreset.url]);

  useEffect(() => {
    if (activeTab === 'simulator' && simulatorPreset === 'qris' && detectedQrisUrl) {
      simWebViewRef.current?.injectJavaScript(buildQrisAutofillScript(detectedQrisUrl));
    }
  }, [activeTab, simulatorPreset, detectedQrisUrl]);

  async function saveBase64Image(dataUrl: string, rawFilename: unknown) {
    const match = /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl);
    if (!match || match[2].length > MAX_DOWNLOAD_BASE64_LEN) {
      Alert.alert('Unduh QRIS', 'Format gambar QRIS tidak valid.');
      return;
    }
    const mimeType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
    const ext = mimeType.split('/')[1] || 'png';
    const base64 = match[2].replace(/\s+/g, '');
    const cacheDir = FileSystem.cacheDirectory;
    if (!cacheDir) {
      Alert.alert('Unduh QRIS', 'Direktori penyimpanan sementara tidak tersedia.');
      return;
    }
    const uri = `${cacheDir}${Date.now()}-${sanitizeFilename(rawFilename, ext)}`;
    await FileSystem.writeAsStringAsync(uri, base64, { encoding: FileSystem.EncodingType.Base64 });
    await shareDownloadedFile(uri, mimeType);
  }

  async function saveRemoteImage(url: string, rawFilename: unknown) {
    if (!isAllowedMidtransCheckoutUrl(url)) return;
    const cacheDir = FileSystem.cacheDirectory;
    if (!cacheDir) {
      Alert.alert('Unduh QRIS', 'Direktori penyimpanan sementara tidak tersedia.');
      return;
    }
    const uri = `${cacheDir}${Date.now()}-${sanitizeFilename(rawFilename, 'png')}`;
    const result = await FileSystem.downloadAsync(url, uri);
    await shareDownloadedFile(result.uri, 'image/png');
  }

  function handleWebViewMessage(event: WebViewMessageEvent) {
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(event.nativeEvent.data) as Record<string, unknown>;
    } catch {
      return;
    }
    if (
      payload.type === 'qris-url-detected' &&
      typeof payload.url === 'string' &&
      isAllowedMidtransCheckoutUrl(payload.url)
    ) {
      setDetectedQrisUrl(payload.url);
      return;
    }
    if (payload.type === 'download-base64' && typeof payload.dataUrl === 'string') {
      void saveBase64Image(payload.dataUrl, payload.filename).catch(() => {
        Alert.alert(
          'Unduh QRIS',
          'Gagal menyimpan gambar QRIS. Kamu juga bisa buka tab Simulator QRIS langsung di atas.',
        );
      });
    } else if (payload.type === 'download-url' && typeof payload.url === 'string') {
      void saveRemoteImage(payload.url, payload.filename).catch(() => {
        Alert.alert(
          'Unduh QRIS',
          'Gagal mengunduh gambar QRIS. Kamu juga bisa buka tab Simulator QRIS langsung di atas.',
        );
      });
    }
  }

  function handleOpenSimulatorTab() {
    if (detectedQrisUrl) {
      setSimulatorPreset('qris');
    }
    setSimulatorOpened(true);
    setActiveTab('simulator');
  }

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
      {isSandbox && (
        <View style={styles.switcherBar}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: activeTab === 'checkout' }}
            onPress={() => setActiveTab('checkout')}
            style={[styles.switchTab, activeTab === 'checkout' && styles.switchTabActive]}
          >
            <Text
              style={[styles.switchLabel, activeTab === 'checkout' && styles.switchLabelActive]}
            >
              Checkout Midtrans
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: activeTab === 'simulator' }}
            onPress={handleOpenSimulatorTab}
            style={[styles.switchTab, activeTab === 'simulator' && styles.switchTabActive]}
          >
            <Text
              style={[styles.switchLabel, activeTab === 'simulator' && styles.switchLabelActive]}
            >
              {detectedQrisUrl ? 'Simulator (QRIS siap)' : 'Simulator VA / QRIS'}
            </Text>
          </Pressable>
        </View>
      )}

      <View style={activeTab === 'checkout' ? styles.paneVisible : styles.paneHidden}>
        <WebView
          key={reloadKey}
          source={{ uri: redirectUrl }}
          originWhitelist={['https://*', 'blob:*', 'data:*']}
          javaScriptEnabled
          domStorageEnabled
          setSupportMultipleWindows={false}
          injectedJavaScriptBeforeContentLoaded={DOWNLOAD_BRIDGE_JS}
          injectedJavaScript={DOWNLOAD_BRIDGE_JS}
          onMessage={handleWebViewMessage}
          onFileDownload={({ nativeEvent }) => {
            void saveRemoteImage(nativeEvent.downloadUrl, 'qris-techlab.png').catch(() => {
              Alert.alert('Unduh QRIS', 'Gagal mengunduh gambar QRIS.');
            });
          }}
          startInLoadingState={false}
          onLoadStart={() => setLoading(true)}
          onLoadProgress={({ nativeEvent }) => {
            if (nativeEvent.progress >= 1) setLoading(false);
          }}
          onLoadEnd={() => setLoading(false)}
          onHttpError={() => setLoading(false)}
          onError={() => {
            setLoading(false);
            setLoadError(true);
          }}
          onShouldStartLoadWithRequest={(request) => {
            if (isFinishNavigationUrl(request.url)) {
              onReturnDetected();
              return false;
            }
            if (request.url.startsWith('data:image/')) {
              void saveBase64Image(request.url, 'qris-techlab.png').catch(() => {
                Alert.alert('Unduh QRIS', 'Gagal menyimpan gambar QRIS.');
              });
              return false;
            }
            if (request.url.includes('/qr-code') && isAllowedMidtransCheckoutUrl(request.url)) {
              void saveRemoteImage(request.url, 'qris-techlab.png').catch(() => {
                Alert.alert('Unduh QRIS', 'Gagal mengunduh gambar QRIS.');
              });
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

      {isSandbox && simulatorOpened && (
        <View style={activeTab === 'simulator' ? styles.paneVisible : styles.paneHidden}>
          <View style={styles.presetBar}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.presetList}>
              {SIMULATOR_PRESETS.map((preset) => {
                const selected = preset.key === simulatorPreset;
                return (
                  <Pressable
                    key={preset.key}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    onPress={() => setSimulatorPreset(preset.key)}
                    style={[styles.presetChip, selected && styles.presetChipActive]}
                  >
                    <Text style={[styles.presetText, selected && styles.presetTextActive]}>
                      {preset.label}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
            {simulatorPreset === 'qris' && detectedQrisUrl && (
              <View style={styles.qrisBar}>
                <Text style={styles.qrisHint} numberOfLines={1} selectable>
                  URL QRIS otomatis terisi · {detectedQrisUrl}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    simWebViewRef.current?.injectJavaScript(
                      buildQrisAutofillScript(detectedQrisUrl),
                    );
                  }}
                  style={styles.qrisFillBtn}
                >
                  <Text style={styles.qrisFillLabel}>Isi URL</Text>
                </Pressable>
              </View>
            )}
          </View>
          <View style={styles.paneVisible}>
            <WebView
              ref={simWebViewRef}
              key={activePreset.url}
              source={{ uri: activePreset.url }}
              originWhitelist={['https://*']}
              javaScriptEnabled
              domStorageEnabled
              onLoadStart={() => setSimLoading(true)}
              onLoadProgress={({ nativeEvent }) => {
                if (nativeEvent.progress >= 1) setSimLoading(false);
              }}
              onLoadEnd={() => {
                setSimLoading(false);
                if (simulatorPreset === 'qris' && detectedQrisUrl) {
                  simWebViewRef.current?.injectJavaScript(buildQrisAutofillScript(detectedQrisUrl));
                }
              }}
              onHttpError={() => setSimLoading(false)}
              onError={() => setSimLoading(false)}
              onShouldStartLoadWithRequest={(request) =>
                isAllowedMidtransCheckoutUrl(request.url)
              }
              style={styles.webview}
            />
            {simLoading && (
              <View style={styles.overlay} pointerEvents="none">
                <ActivityIndicator color={colors.blue} size="large" />
                <Text style={styles.loadingText}>Memuat Midtrans Simulator…</Text>
              </View>
            )}
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.white },
  switcherBar: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: colors.background,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  switchTab: {
    flex: 1,
    borderRadius: 14,
    paddingVertical: 8,
    paddingHorizontal: 10,
    alignItems: 'center',
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.line,
  },
  switchTabActive: {
    backgroundColor: colors.blue,
    borderColor: colors.blue,
  },
  switchLabel: { color: colors.navy, fontSize: 12, fontWeight: '700' },
  switchLabelActive: { color: colors.white },
  paneVisible: { flex: 1 },
  paneHidden: { height: 0, overflow: 'hidden' },
  presetBar: {
    backgroundColor: colors.paleBlue,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
    paddingVertical: 8,
    gap: 6,
  },
  presetList: { paddingHorizontal: 12, gap: 8 },
  presetChip: {
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.line,
  },
  presetChipActive: { backgroundColor: colors.lime, borderColor: colors.blue },
  presetText: { color: colors.navy, fontSize: 12, fontWeight: '700' },
  presetTextActive: { color: colors.navy, fontWeight: '800' },
  qrisBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
  },
  qrisHint: { flex: 1, color: colors.navy, fontSize: 11, fontWeight: '600' },
  qrisFillBtn: {
    backgroundColor: colors.blue,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  qrisFillLabel: { color: colors.white, fontSize: 11, fontWeight: '700' },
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
