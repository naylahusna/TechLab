import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'expo-router';
import { ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { ActionButton } from '../../components/ActionButton';
import { Text } from '../../components/Text';
import { ConfirmationModal } from '../../components/ConfirmationModal';
import { useAuth } from '../auth/AuthProvider';
import { PracticumHeader } from '../practicum/components/PracticumHeader';
import { EmptyState, ErrorState, LoadingState } from '../practicum/components/StateViews';
import { getPermissionRepository, usePermission } from './hooks';
import { decisionBlockReason, permissionError, permissionStatusExplanation, validateDecision } from './model';
import { AiInformation, dateTime, InfoCard, PermissionBadge, ui } from './ui';
import { PermissionAiRetry } from './PermissionAiControls';
import { colors } from '../../theme/tokens';

export function PermissionDetailScreen({ id, created = false }: { id: string; created?: boolean }) {
  const { profile } = useAuth();
  const router = useRouter();
  const resource = usePermission(id);
  const [reason, setReason] = useState('');
  const [decision, setDecision] = useState<{
    status: 'approved' | 'rejected'; reason: string; description: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const guard = useRef(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const item = resource.data;
  const assistant = profile?.role === 'asisten';
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const decisionBlocked = resource.status !== 'ready'
    ? 'Data terbaru belum tersedia. Coba muat kembali pengajuan.'
    : decisionBlockReason(profile?.role, item?.status, resource.cached);
  function choose(value: 'approved' | 'rejected') {
    setError('');
    try {
      if (busy || decisionBlocked || !item) throw new Error(decisionBlocked || 'Tunggu proses sebelumnya selesai.');
      const clean = validateDecision(value, reason);
      setDecision({ status: value, reason: clean.decisionReason ?? '',
        description: `${item.studentName} · ${item.studentNumber}\n${item.sessionTitle}\n\n${clean.decisionReason || 'Tanpa catatan tambahan.'}\n\nKeputusan dicatat dengan akun dan waktu asisten. Hasil AI tidak menentukan keputusan ini.` });
    } catch (cause) {
      setError(permissionError(cause));
    }
  }
  async function decide() {
    if (guard.current || !profile || !decision) return;
    if (decisionBlocked) { setDecision(null); setError(decisionBlocked); return; }
    guard.current = true;
    setBusy(true);
    setError('');
    const target = decision;
    setDecision(null);
    try {
      await getPermissionRepository().decide(id, profile, target.status, target.reason);
      if (mounted.current) setSuccess(
        'Keputusan berhasil disimpan. Praktikan dapat melihat pembaruannya secara langsung.',
      );
    } catch (cause) {
      if (mounted.current) setError(permissionError(cause));
    } finally {
      guard.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  return (
    <View style={ui.screen}>
      <PracticumHeader
        title="Detail pengajuan."
        eyebrow={assistant ? 'Asisten · Tinjauan izin' : 'Praktikan · Status izin'}
        subtitle="Satu pengajuan, satu keputusan yang tercatat."
        onBack={() => {
          if (busy) return;
          if (router.canGoBack()) router.back();
          else router.replace('/izin');
        }}
      />
      <ScrollView contentContainerStyle={ui.content} keyboardShouldPersistTaps="handled">
        {resource.status === 'loading' && <LoadingState message="Memuat pengajuan…" />}
        {resource.status === 'error' && (
          <ErrorState message={resource.error!} onRetry={resource.retry} />
        )}
        {resource.status === 'ready' && !item && (
          <EmptyState
            title="Pengajuan tidak ditemukan"
            message="Pengajuan ini tidak tersedia. Kembali ke daftar izin."
          />
        )}
        {resource.cached && (
          <View style={ui.notice}>
            <Text style={ui.copy}>
              Data tersimpan sedang ditampilkan. Status terbaru belum dikonfirmasi server. Keputusan
              memerlukan koneksi internet.
            </Text>
          </View>
        )}
        {resource.status === 'ready' && item && (
          <>
            {created && (
              <InfoCard label="PENGAJUAN TERKIRIM" tone="lime">
                <Text accessibilityLiveRegion="polite" style={ui.success}>
                  Izin berhasil tersimpan. Pantau keputusan asisten di halaman ini.
                </Text>
              </InfoCard>
            )}
            <InfoCard label="PENGAJUAN IZIN">
              <View style={ui.row}>
                <Text style={[ui.heading, { flex: 1 }]}>{item.sessionTitle}</Text>
                <PermissionBadge status={item.status} />
              </View>
              <Text accessibilityLiveRegion="polite" style={ui.copy}>
                {permissionStatusExplanation(item.status, resource.cached)}
              </Text>
              <Text style={ui.copy}>
                {item.className} · {dateTime(item.sessionStartAt)}
              </Text>
              <Text style={ui.heading}>{item.studentName}</Text>
              <Text style={ui.meta}>NIM {item.studentNumber}</Text>
              <Text selectable style={ui.copy}>
                {item.reason}
              </Text>
              <Text style={ui.meta}>Diajukan {dateTime(item.createdAt)}</Text>
            </InfoCard>
            <AiInformation permission={item} />
            <PermissionAiRetry item={item} cached={resource.cached} />
            <InfoCard
              label="JEJAK PENGAJUAN"
              tone={
                item.status === 'approved' ? 'lime' : item.status === 'rejected' ? 'peach' : 'white'
              }
            >
              <View style={styles.timeline}>
                <View style={styles.timelineItem}>
                  <View style={styles.timelineRail}>
                    <View style={[styles.timelineDot, styles.timelineDone]}>
                      <Text style={styles.timelineDotText}>✓</Text>
                    </View>
                    <View style={styles.timelineConnector} />
                  </View>
                  <View style={styles.timelineBody}>
                    <Text style={styles.timelineTitle}>Pengajuan dibuat</Text>
                    <Text style={ui.meta}>{dateTime(item.createdAt)}</Text>
                  </View>
                </View>
                <View style={styles.timelineItem}>
                  <View style={styles.timelineRail}>
                    <View style={[styles.timelineDot, item.status === 'pending' ? styles.timelinePending : item.status === 'approved' ? styles.timelineApproved : styles.timelineRejected]}>
                      <Text style={styles.timelineDotText}>{item.status === 'pending' ? '2' : item.status === 'approved' ? '✓' : '×'}</Text>
                    </View>
                  </View>
                  <View style={[styles.timelineBody, styles.timelineLastBody]}>
                    <View style={styles.timelineHeader}>
                      <Text style={styles.timelineTitle}>Pemeriksaan Asprak</Text>
                      <PermissionBadge status={item.status} />
                    </View>
                    <Text style={ui.meta}>{item.status === 'pending' ? 'Menunggu keputusan Asprak' : 'Diputuskan ' + dateTime(item.decidedAt)}</Text>
                    {item.decisionReason ? (
                      <View style={styles.decisionNote}>
                        <Text style={styles.decisionNoteLabel}>Catatan Asprak</Text>
                        <Text selectable style={ui.copy}>{item.decisionReason}</Text>
                      </View>
                    ) : null}
                  </View>
                </View>
              </View>
              <Text style={ui.meta}>Analisis AI hanya informasi pendukung. Keputusan tetap dibuat oleh Asprak.</Text>
            </InfoCard>
            {assistant && item.status === 'pending' && (
              <InfoCard label="KEPUTUSAN ASISTEN">
                <Text style={ui.copy}>
                  Periksa alasan dan informasi pendukung. Penolakan wajib disertai alasan,
                  persetujuan dapat ditambahkan catatan.
                </Text>
                <TextInput
                  style={[ui.input, { minHeight: 100 }]}
                  textAlignVertical="top"
                  multiline
                  maxLength={1000}
                  accessibilityLabel="Catatan keputusan asisten"
                  placeholder="Tuliskan catatan atau alasan penolakan…"
                  editable={!busy}
                  value={reason}
                  onChangeText={setReason}
                />
                <ActionButton
                  title={busy ? 'Menyimpan keputusan…' : 'Setujui pengajuan'}
                  disabled={busy || !!decisionBlocked}
                  onPress={() => choose('approved')}
                  testID="permission-approve"
                />
                <ActionButton
                  title="Tolak pengajuan"
                  secondary
                  disabled={busy || !!decisionBlocked}
                  onPress={() => choose('rejected')}
                  testID="permission-reject"
                />
              </InfoCard>
            )}
            {!!success && (
              <Text accessibilityLiveRegion="polite" style={ui.success}>
                {success}
              </Text>
            )}
            {!!error && (
              <Text accessibilityRole="alert" style={ui.error}>
                {error}
              </Text>
            )}
            <ActionButton
              title="Kembali ke daftar izin"
              secondary
              onPress={() => router.replace('/izin')}
            />
          </>
        )}
      </ScrollView>
      <ConfirmationModal
        visible={!!decision}
        eyebrow="KEPUTUSAN FINAL ASISTEN"
        title={decisionBlocked ? 'Pengajuan belum dapat diputuskan' : decision?.status === 'approved' ? 'Setujui izin ini?' : 'Tolak izin ini?'}
        description={decisionBlocked || decision?.description || ''}
        confirmLabel={decisionBlocked ? 'Kembali ke detail' : 'Konfirmasi keputusan'}
        onConfirm={() => {
          void decide();
        }}
        onCancel={() => setDecision(null)}
        confirmTestID="permission-confirm-decision"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  timeline: { gap: 0 },
  timelineItem: { flexDirection: 'row', gap: 12 },
  timelineRail: { width: 22, alignItems: 'center' },
  timelineDot: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  timelineDone: { backgroundColor: colors.blue },
  timelinePending: { backgroundColor: colors.lavender, borderWidth: 1, borderColor: colors.blue },
  timelineApproved: { backgroundColor: colors.lime },
  timelineRejected: { backgroundColor: colors.peach },
  timelineDotText: { color: colors.navy, fontSize: 11, fontWeight: '800' },
  timelineConnector: { flex: 1, width: 2, minHeight: 30, backgroundColor: colors.line },
  timelineBody: { flex: 1, gap: 4, paddingBottom: 20 },
  timelineLastBody: { paddingBottom: 0 },
  timelineHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  timelineTitle: { color: colors.navy, fontSize: 15, lineHeight: 21, fontWeight: '800' },
  decisionNote: {
    marginTop: 8,
    padding: 12,
    borderRadius: 14,
    backgroundColor: '#FFFFFFA8',
    gap: 4,
  },
  decisionNoteLabel: { color: colors.muted, fontSize: 10, letterSpacing: 1, fontWeight: '800' },
});
