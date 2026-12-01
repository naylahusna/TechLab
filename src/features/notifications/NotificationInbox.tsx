import { useEffect, useMemo, useState } from 'react';
import { Redirect, useRouter } from 'expo-router';
import {
  collection,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  startAfter,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { StyleSheet, View } from 'react-native';
import { AppPage } from '../../components/AppPage';
import { Text } from '../../components/Text';
import { ActionButton } from '../../components/ActionButton';
import { colors, radius, spacing } from '../../theme/tokens';
import { useAuth } from '../auth/AuthProvider';
import { getFirebaseFirestore } from '../../services/firebase/firestore';
import { dateTime } from '../permission/ui';

const PAGE_SIZE = 40;
type Notice = {
  id: string;
  type?: string;
  title?: string;
  body?: string;
  path?: string;
  delivery?: string;
  createdAt?: import('firebase/firestore').Timestamp | null;
};
type NoticeStyle = { label: string; symbol: string; background: string; foreground: string };

const noticeStyles: Record<string, NoticeStyle> = {
  'session-opened': { label: 'SESI DIBUKA', symbol: '✓', background: colors.paleBlue, foreground: colors.blue },
  'session-closed': { label: 'SESI DITUTUP', symbol: 'Ⅱ', background: colors.lavender, foreground: colors.navy },
  'schedule-changed': { label: 'JADWAL BERUBAH', symbol: '↻', background: colors.paleBlue, foreground: colors.blue },
  'schedule-cancelled': { label: 'JADWAL DIBATALKAN', symbol: '!', background: colors.peach, foreground: colors.danger },
  'permission-decided': { label: 'KEPUTUSAN IZIN', symbol: '✓', background: colors.lavender, foreground: colors.navy },
  'bill-created': { label: 'TAGIHAN BARU', symbol: '+', background: colors.peach, foreground: colors.navy },
  'bill-paid': { label: 'PEMBAYARAN BERHASIL', symbol: '✓', background: colors.lime, foreground: colors.success },
  'attendance-manual-updated': { label: 'STATUS PRESENSI', symbol: '↻', background: colors.lavender, foreground: colors.navy },
};

function noticeStyle(type?: string): NoticeStyle {
  return type && noticeStyles[type]
    ? noticeStyles[type]
    : { label: 'PEMBERITAHUAN', symbol: '•', background: colors.line, foreground: colors.muted };
}

function deliveryMessage(delivery?: string): string {
  if (delivery === 'confirmed') return 'Push terkonfirmasi diterima perangkat.';
  if (delivery === 'accepted') return 'Push diterima layanan; konfirmasi perangkat belum tersedia.';
  if (['failed', 'inactive', 'no-device'].includes(delivery ?? ''))
    return 'Push tidak terkirim. Pemberitahuan ini tetap tersimpan di kotak masuk.';
  return 'Push sedang diproses. Pemberitahuan tetap bisa dibaca di sini.';
}

function validNoticePath(path?: string): path is string {
  return typeof path === 'string' && /^\/(sesi|izin|tagihan)\/[A-Za-z0-9_.-]+$/.test(path);
}

export function NotificationInbox() {
  const { account } = useAuth();
  if (!account) return <Redirect href="/" />;
  return <Inbox key={account.uid} uid={account.uid} />;
}

type InboxSnapshot = {
  requestKey: string;
  items: Notice[];
  olderItems: Notice[];
  cursor: QueryDocumentSnapshot | null;
  hasMore: boolean;
  error: boolean;
  olderError: boolean;
  cached: boolean;
};

function Inbox({ uid }: { uid: string }) {
  const router = useRouter();
  const [retry, setRetry] = useState(0);
  const requestKey = `${uid}:${retry}`;
  const [snapshot, setSnapshot] = useState<InboxSnapshot | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const inbox = useMemo(
    () => collection(getFirebaseFirestore(), 'users', uid, 'notifications'),
    [uid],
  );

  useEffect(() => {
    return onSnapshot(
      query(inbox, orderBy('createdAt', 'desc'), limit(PAGE_SIZE)),
      { includeMetadataChanges: true },
      (snap) => {
        setSnapshot((prev) => {
          const sameRequest = prev?.requestKey === requestKey;
          const keepPagination = sameRequest && prev.olderItems.length > 0;
          return {
            requestKey,
            items: snap.docs.map((doc) => ({ ...doc.data(), id: doc.id }) as Notice),
            olderItems: sameRequest ? prev.olderItems : [],
            cursor: keepPagination ? prev.cursor : (snap.docs.at(-1) ?? null),
            hasMore: keepPagination ? prev.hasMore : snap.docs.length === PAGE_SIZE,
            error: false,
            olderError: sameRequest ? prev.olderError : false,
            cached: snap.metadata.fromCache,
          };
        });
      },
      () => {
        setSnapshot({
          requestKey,
          items: [],
          olderItems: [],
          cursor: null,
          hasMore: false,
          error: true,
          olderError: false,
          cached: false,
        });
      },
    );
  }, [inbox, requestKey]);

  const active = snapshot?.requestKey === requestKey ? snapshot : null;
  const loading = active === null;
  const items = active?.items ?? [];
  const olderItems = active?.olderItems ?? [];
  const cursor = active?.cursor ?? null;
  const hasMore = active?.hasMore ?? false;
  const error = active?.error ?? false;
  const olderError = active?.olderError ?? false;
  const cached = active?.cached ?? false;

  async function loadOlder() {
    if (!cursor || loadingMore || !hasMore) return;
    const currentKey = requestKey;
    setLoadingMore(true);
    setSnapshot((prev) =>
      prev?.requestKey === currentKey ? { ...prev, olderError: false } : prev,
    );
    try {
      const snap = await getDocs(
        query(inbox, orderBy('createdAt', 'desc'), startAfter(cursor), limit(PAGE_SIZE)),
      );
      setSnapshot((prev) => {
        if (!prev || prev.requestKey !== currentKey) return prev;
        const knownIds = new Set([...prev.items, ...prev.olderItems].map((item) => item.id));
        const appended = snap.docs
          .map((doc) => ({ ...doc.data(), id: doc.id }) as Notice)
          .filter((item) => !knownIds.has(item.id));
        return {
          ...prev,
          olderItems: [...prev.olderItems, ...appended],
          cursor: snap.docs.at(-1) ?? prev.cursor,
          hasMore: snap.docs.length === PAGE_SIZE,
          olderError: false,
        };
      });
    } catch {
      setSnapshot((prev) =>
        prev?.requestKey === currentKey ? { ...prev, olderError: true } : prev,
      );
    } finally {
      setLoadingMore(false);
    }
  }

  const known = new Set(items.map((item) => item.id));
  const visibleItems = [...items, ...olderItems.filter((item) => !known.has(item.id))];

  return (
    <AppPage
      title="Pemberitahuan"
      subtitle="Pembaruan sesi, jadwal, izin, dan pembayaran praktikum."
      onBack={() => { if (router.canGoBack()) router.back(); else router.replace('/profil'); }}
    >
      <View style={styles.summary}>
        <Text style={styles.summaryTitle}>Kotak masuk</Text>
        <Text style={styles.summaryText}>
          {loading ? 'Memuat pemberitahuan…' : `${visibleItems.length}${hasMore ? '+' : ''} pemberitahuan`}
        </Text>
      </View>

      {cached && (
        <View style={styles.infoCard}>
          <Text style={styles.infoText}>Menampilkan data tersimpan. Sambungkan internet untuk melihat pembaruan terbaru.</Text>
        </View>
      )}
      {error && (
        <View style={styles.infoCard}>
          <Text style={styles.errorText}>Pemberitahuan belum dapat dimuat. Periksa koneksi, lalu coba lagi.</Text>
          <ActionButton title="Coba lagi" onPress={() => setRetry((value) => value + 1)} />
        </View>
      )}
      {!loading && !error && visibleItems.length === 0 && (
        <View style={styles.emptyCard}>
          <View style={styles.emptySymbol}><Text style={styles.emptySymbolText}>✓</Text></View>
          <Text style={styles.emptyTitle}>Belum ada pemberitahuan</Text>
          <Text style={styles.emptyText}>Pembaruan sesi, perubahan jadwal, keputusan izin, serta tagihan akan muncul di sini.</Text>
        </View>
      )}

      {visibleItems.map((item) => {
        const meta = noticeStyle(item.type);
        const targetIsBill = item.path?.startsWith('/tagihan/');
        return (
          <View key={item.id} style={styles.noticeCard}>
            <View style={styles.noticeTop}>
              <View style={[styles.symbol, { backgroundColor: meta.background }]}>
                <Text style={[styles.symbolText, { color: meta.foreground }]}>{meta.symbol}</Text>
              </View>
              <View style={styles.noticeHeading}>
                <Text style={styles.category}>{meta.label}</Text>
                <Text accessibilityRole="header" style={styles.title}>{item.title || 'Pemberitahuan TechLab'}</Text>
              </View>
            </View>
            <Text style={styles.body}>{item.body || 'Ada pembaruan untuk kegiatan praktikum kamu.'}</Text>
            <View style={styles.noticeFooter}>
              <Text style={styles.date}>{dateTime(item.createdAt ?? null)}</Text>
              <Text style={styles.delivery}>{deliveryMessage(item.delivery)}</Text>
            </View>
            {validNoticePath(item.path) && (
              <ActionButton
                title={targetIsBill ? 'Lihat tagihan' : 'Lihat detail'}
                secondary
                onPress={() => router.push(item.path as '/izin')}
              />
            )}
          </View>
        );
      })}

      {olderError && <Text accessibilityRole="alert" style={styles.errorText}>Pemberitahuan lama gagal dimuat.</Text>}
      {hasMore && !error && (
        <ActionButton
          title={loadingMore ? 'Memuat…' : 'Muat pemberitahuan lama'}
          secondary
          disabled={loadingMore || loading}
          onPress={() => void loadOlder()}
        />
      )}
    </AppPage>
  );
}

const styles = StyleSheet.create({
  summary: { backgroundColor: colors.paleBlue, borderRadius: radius.lg, padding: spacing.lg, gap: spacing.xs },
  summaryTitle: { color: colors.navy, fontSize: 17, fontWeight: '800' },
  summaryText: { color: colors.muted, fontSize: 13 },
  infoCard: { backgroundColor: colors.paleBlue, borderRadius: radius.md, padding: spacing.md, gap: spacing.sm },
  infoText: { color: colors.navy, fontSize: 13, lineHeight: 20 },
  errorText: { color: colors.danger, fontSize: 13, lineHeight: 20 },
  emptyCard: { alignItems: 'center', backgroundColor: colors.white, borderColor: colors.line, borderWidth: 1, borderRadius: radius.lg, padding: spacing.xl, gap: spacing.sm },
  emptySymbol: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.lime, alignItems: 'center', justifyContent: 'center' },
  emptySymbolText: { color: colors.success, fontSize: 23, fontWeight: '800' },
  emptyTitle: { color: colors.navy, fontSize: 17, fontWeight: '800', textAlign: 'center' },
  emptyText: { color: colors.muted, fontSize: 13, lineHeight: 20, textAlign: 'center' },
  noticeCard: { backgroundColor: colors.white, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.line, padding: spacing.lg, gap: spacing.md },
  noticeTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  symbol: { width: 44, height: 44, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  symbolText: { fontSize: 20, fontWeight: '900' },
  noticeHeading: { flex: 1, gap: 3 },
  category: { color: colors.muted, fontSize: 9, fontWeight: '900', letterSpacing: 1 },
  title: { color: colors.navy, fontSize: 16, lineHeight: 22, fontWeight: '800' },
  body: { color: colors.navy, fontSize: 14, lineHeight: 21 },
  noticeFooter: { borderTopWidth: 1, borderTopColor: colors.line, paddingTop: spacing.sm, gap: 4 },
  date: { color: colors.muted, fontSize: 11, fontWeight: '700' },
  delivery: { color: colors.muted, fontSize: 11, lineHeight: 17 },
});
