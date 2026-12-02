import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Text } from '../../../components/Text';
import { Badge } from '../components/Badge';
import { Button } from '../components/Button';
import { ConfirmAttendanceSheet } from '../components/ConfirmAttendanceSheet';
import { FeedbackBanner } from '../components/FeedbackBanner';
import { InfoRow } from '../components/InfoRow';
import { getAttendanceAction } from '../lib/attendance-action';
import { ATTENDANCE_STATUS_META, SESSION_STATUS_META } from '../lib/status';
import { colors, fontWeights, radius, spacing, typography } from '../theme';
import type { AttendanceActionResult, AttendanceLocationInput, PraktikanIdentity, SessionDetail } from '../types';
import { validateAttendanceLocation } from '../lib/location-validation';
import { useDeviceLocation } from '../lib/device-location';
import { selectLabForCourse } from '../../assistant/lab-location-policy';
import { watchLabLocations, type LabLocation } from '../../assistant/lab-locations';

type AttendanceScreenProps = {
  session: SessionDetail;
  praktikan: PraktikanIdentity;
  qrCode: string | null;
  onBack: () => void;
  onScanQr: () => void;
  onConfirmAttendance: (location: AttendanceLocationInput, labLocationId: string, qrCode: string) => AttendanceActionResult | Promise<AttendanceActionResult>;
  onOpenBill?: (billId: string | null) => void;
};

function formatRupiah(amount: number): string {
  return `Rp${amount.toLocaleString('id-ID')}`;
}

export function AttendanceScreen({
  session,
  praktikan,
  qrCode,
  onBack,
  onScanQr,
  onConfirmAttendance,
  onOpenBill,
}: AttendanceScreenProps) {
  const insets = useSafeAreaInsets();
  const [confirmVisible, setConfirmVisible] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [succeeded, setSucceeded] = useState(false);
  const [lateOutcome, setLateOutcome] = useState<{
    isLate: boolean;
    billId: string | null;
    lateFeeAmountIdr: number | null;
  } | null>(null);
  const [now, setNow] = useState(Date.now);
  const [labLocations, setLabLocations] = useState<LabLocation[]>([]);
  const location = useDeviceLocation();
  const submittingRef = useRef(false);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(
    () => watchLabLocations(setLabLocations, () => setLabLocations([])),
    [],
  );

  const isLateRecorded = session.myAttendance.isLate === true || lateOutcome?.isLate === true;
  const attendance = succeeded && session.myAttendance.status !== 'hadir'
    ? { ...session.myAttendance, status: 'hadir' as const, isLate: isLateRecorded }
    : { ...session.myAttendance, isLate: isLateRecorded };
  const sessionStatus = SESSION_STATUS_META[session.status];
  const attendanceStatus = ATTENDANCE_STATUS_META[attendance.status];
  const attendanceAction = getAttendanceAction(
    session.status,
    attendance.status,
    session.startsAt,
    session.endsAt,
    now,
  );
  const labLocation = session.labLocationSnapshot
    ? { ...session.labLocationSnapshot, id: session.labLocationSnapshot.labId }
    : (selectLabForCourse(labLocations, session.practicalName, session.lab, session.labId) ?? null);
  const locationValidation = validateAttendanceLocation(
    location.state.coordinates,
    labLocation,
  );
  const locationStatusTitle =
    location.state.status === 'loading'
      ? 'Memuat Lokasi'
      : location.state.status === 'ready'
        ? locationValidation.status === 'inside' ? 'Lokasi Sesuai' : 'Di Luar Radius'
        : location.state.status === 'permission-denied'
          ? 'Izin Lokasi Ditolak'
          : location.state.status === 'services-off'
            ? 'GPS Mati'
            : location.state.status === 'native-unavailable'
              ? 'Modul Lokasi Tidak Tersedia'
              : 'Koordinat Belum Tersedia';
  const statusTitle = succeeded
    ? (isLateRecorded ? 'Presensi terlambat tercatat' : 'Presensi berhasil')
    : qrCode && location.state.status === 'ready' && locationValidation.status === 'inside'
      ? 'Barcode valid · Lokasi sesuai'
      : locationStatusTitle;
  const lateFeeCopy = lateOutcome?.lateFeeAmountIdr
    ? `Tagihan denda keterlambatan ${formatRupiah(lateOutcome.lateFeeAmountIdr)} telah dibuat otomatis.`
    : 'Tagihan denda keterlambatan dapat dilihat dan dibayar di tab Tagihan.';
  const statusMessage = succeeded
    ? (isLateRecorded
      ? `Kehadiranmu tercatat terlambat untuk sesi ini. ${lateFeeCopy}`
      : 'Kehadiranmu sudah tercatat untuk sesi ini.')
    : [
        qrCode ? 'Barcode valid.' : 'Barcode belum dipindai.',
        location.state.status === 'ready' ? locationValidation.message : location.state.message,
        location.state.status === 'ready' && locationValidation.status === 'inside' && qrCode
          ? 'Siap catat presensi.'
          : null,
      ].filter(Boolean).join('\n');
  const statusTone = succeeded || (location.state.status === 'ready' && locationValidation.status === 'inside')
    ? 'success' as const
    : 'error' as const;

  async function confirmAttendance() {
    if (submittingRef.current || !qrCode) return;
    if (location.state.status !== 'ready' || locationValidation.status !== 'inside' || !labLocation) {
      setSubmitError(locationValidation.message);
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const result = await onConfirmAttendance(location.state.coordinates, labLocation.id, qrCode);
      if (result.ok) {
        setLateOutcome({
          isLate: result.isLate === true,
          billId: result.billId ?? null,
          lateFeeAmountIdr: result.lateFeeAmountIdr ?? null,
        });
        setSucceeded(true);
        setConfirmVisible(false);
      } else setSubmitError(result.reason);
    } catch (cause) {
      setSubmitError(cause instanceof Error ? cause.message : 'Presensi gagal dicatat. Silakan coba lagi.');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  const attendedAt = attendance.attendedAtDateLabel && attendance.attendedAtLabel
    ? `${attendance.attendedAtDateLabel} pukul ${attendance.attendedAtLabel}`
    : attendance.attendedAtLabel ? `pukul ${attendance.attendedAtLabel}` : null;

  return (
    <>
      <StatusBar style="dark" />
      <ScrollView
        style={styles.screen}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        <View style={[styles.hero, { paddingTop: insets.top + spacing.md }]}>
          <Pressable accessibilityRole="button" onPress={onBack} style={styles.backLink}>
            <Text style={styles.backText}>‹  Kembali ke jadwal</Text>
          </Pressable>
          <Text style={styles.eyebrow}>PRESENSI PRAKTIKUM</Text>
          <Text accessibilityRole="header" style={styles.title}>Presensi</Text>
          <Text style={styles.subtitle}>{session.practicalName}</Text>
          <Text style={styles.meeting}>{session.meetingLabel} · {session.className}</Text>
          <View style={styles.heroStatus}>
            <View style={[styles.statusDot, session.status === 'dibuka' && styles.statusDotOpen]} />
            <Text style={styles.heroStatusText}>Sesi {sessionStatus.label}</Text>
          </View>
          <View pointerEvents="none" style={styles.heroOrb} />
          <View pointerEvents="none" style={styles.heroRing} />
        </View>

        <View style={styles.main}>
          <View style={styles.card}>
            <Text style={styles.cardEyebrow}>SESI YANG KAMU IKUTI</Text>
            <Text style={styles.cardTitle}>Informasi Sesi</Text>
            <InfoRow label="Laboratorium" value={session.lab || 'Belum ditentukan'} />
            <InfoRow label="Tanggal" value={session.dateLabel} />
            <InfoRow label="Waktu pelaksanaan" value={session.timeRangeLabel} last />
          </View>

          <View style={styles.card}>
            <Text style={styles.cardEyebrow}>STATUS KEHADIRAN</Text>
            <View style={styles.attendanceStatusRow}>
              <View style={styles.attendanceIcon}><Text style={styles.attendanceIconText}>✓</Text></View>
              <View style={styles.attendanceCopy}>
                <Text style={styles.cardTitle}>Presensi Kamu</Text>
                {attendedAt ? <Text style={styles.note}>Tercatat {attendedAt}</Text> : <Text style={styles.note}>Status diperbarui mengikuti sesi.</Text>}
                {attendance.isLate && <Text style={styles.note}>Presensi terlambat · lihat dan bayar tagihan denda di tab Tagihan.</Text>}
              </View>
              <Badge label={attendanceStatus.label} tone={attendanceStatus.tone} />
            </View>
          </View>

          <FeedbackBanner tone={statusTone} title={statusTitle} message={statusMessage} />

          <View style={styles.locationActions}>
            {(location.state.status === 'permission-denied' || location.state.status === 'services-off') ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => void Linking.openSettings()}
                style={styles.locationAction}
              >
                <Text style={styles.locationActionText}>Buka Pengaturan</Text>
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              onPress={() => void location.refresh()}
              style={styles.locationAction}
              disabled={location.state.status === 'loading'}
            >
              <Text style={styles.locationActionText}>Periksa Ulang Lokasi</Text>
            </Pressable>
          </View>

          <View style={styles.actionBlock}>
            {!qrCode ? (
              <Button
                label="Scan Barcode Presensi"
                disabled={
                  attendance.status === 'hadir' ||
                  session.status !== 'dibuka' ||
                  location.state.status !== 'ready' ||
                  locationValidation.status !== 'inside' ||
                  !labLocation
                }
                onPress={onScanQr}
              />
            ) : null}
            {!qrCode && session.status === 'dibuka' && locationValidation.status !== 'inside' ? (
              <Text style={styles.reason}>Pastikan lokasi sudah terbaca dan berada dalam radius lab sebelum memindai barcode.</Text>
            ) : null}
            {qrCode ? (
              <Button
                label="Catat Presensi"
                disabled={
                  attendanceAction.disabled ||
                  location.state.status !== 'ready' ||
                  locationValidation.status !== 'inside' ||
                  !labLocation ||
                  succeeded
                }
                onPress={() => {
                  setSubmitError(null);
                  setConfirmVisible(true);
                }}
              />
            ) : null}
            {qrCode && !succeeded && attendance.status !== 'hadir' ? (
              <Button
                label="Scan Ulang Barcode"
                variant="secondary"
                disabled={submitting}
                onPress={onScanQr}
              />
            ) : null}
            {attendance.status === 'hadir' && isLateRecorded && onOpenBill ? (
              <Button
                label="Lihat & Bayar Tagihan"
                onPress={() => onOpenBill(lateOutcome?.billId ?? null)}
              />
            ) : null}
            {attendanceAction.reason ? <Text style={styles.reason}>{attendanceAction.reason}</Text> : null}
          </View>
        </View>
      </ScrollView>
      <ConfirmAttendanceSheet
        visible={confirmVisible}
        praktikan={praktikan}
        session={session}
        locationValidation={locationValidation}
        isSubmitting={submitting}
        errorMessage={submitError}
        onCancel={() => { if (!submittingRef.current) { setConfirmVisible(false); setSubmitError(null); } }}
        onConfirm={() => { void confirmAttendance(); }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { width: '100%', maxWidth: 720, alignSelf: 'center', paddingBottom: spacing.xl },
  hero: { position: 'relative', overflow: 'hidden', backgroundColor: colors.primary, paddingHorizontal: spacing.xl, paddingBottom: spacing.xxl, gap: spacing.xs, borderBottomLeftRadius: radius.xl, borderBottomRightRadius: radius.xl },
  backLink: { alignSelf: 'flex-start', paddingVertical: spacing.sm, paddingRight: spacing.md, marginBottom: spacing.md, zIndex: 1 },
  backText: { color: colors.white, fontSize: typography.body, fontWeight: fontWeights.semibold },
  eyebrow: { color: colors.successSoft, fontSize: typography.caption, fontWeight: fontWeights.bold, letterSpacing: 1 },
  title: { color: colors.white, fontSize: 30, lineHeight: 38, fontWeight: fontWeights.bold },
  subtitle: { color: colors.white, fontSize: typography.bodyLarge, fontWeight: fontWeights.semibold },
  meeting: { color: colors.onBlue, fontSize: typography.secondary },
  heroStatus: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: spacing.xs, marginTop: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: spacing.xs, borderRadius: radius.pill, backgroundColor: 'rgba(255,255,255,0.16)' },
  heroStatusText: { color: colors.white, fontSize: typography.caption, fontWeight: fontWeights.semibold },
  statusDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.white },
  statusDotOpen: { backgroundColor: colors.successSoft },
  heroOrb: { position: 'absolute', width: 150, height: 150, borderRadius: 75, top: -44, right: -35, backgroundColor: 'rgba(255,255,255,0.08)' },
  heroRing: { position: 'absolute', width: 190, height: 190, borderRadius: 95, borderWidth: 1, borderColor: 'rgba(255,255,255,0.16)', top: 16, right: -68 },
  main: { paddingHorizontal: spacing.lg, marginTop: -spacing.md, gap: spacing.md },
  card: { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: radius.lg, padding: spacing.lg, gap: spacing.xs },
  cardEyebrow: { color: colors.primary, fontSize: typography.caption, fontWeight: fontWeights.bold, letterSpacing: 0.8 },
  cardTitle: { color: colors.text, fontSize: typography.bodyLarge, fontWeight: fontWeights.semibold },
  attendanceStatusRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingTop: spacing.xs },
  attendanceIcon: { width: 38, height: 38, borderRadius: 19, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' },
  attendanceIconText: { color: colors.primary, fontSize: typography.bodyLarge, fontWeight: fontWeights.bold },
  attendanceCopy: { flex: 1, gap: 2 },
  note: { color: colors.textMuted, fontSize: typography.caption, lineHeight: 18 },
  locationActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: spacing.sm },
  locationAction: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  locationActionText: { color: colors.primary, fontSize: typography.caption, fontWeight: fontWeights.semibold },
  actionBlock: { gap: spacing.sm, paddingTop: spacing.xs },
  reason: { color: colors.textMuted, fontSize: typography.caption, textAlign: 'center', lineHeight: 20 },
});
