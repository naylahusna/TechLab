import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { routeRedirectForRole } from '../../../core/navigation';
import { useAuth } from '../../../features/auth/AuthProvider';
import { AssistantSessionDetailScreen } from '../../../features/assistant';
import {
  getPracticumRepository,
  practicumErrorMessage,
  useSessionDetail,
} from '../../../features/practicum';
import { PracticumHeader } from '../../../features/practicum/components/PracticumHeader';
import {
  EmptyState,
  ErrorState,
  LoadingState,
} from '../../../features/practicum/components/StateViews';
import { SyncStatusBanner } from '../../../features/practicum/components/SyncStatusBanner';
import {
  toAssistantParticipants,
  toAssistantSessionItem,
  toAttendanceSummary,
  toPractitionerSessionDetail,
} from '../../../features/practicum/session-view';
import { SessionDetailScreen } from '../../../features/practitioner';
import { colors } from '../../../theme/tokens';
import { ActionButton } from '../../../components/ActionButton';
import { usePermissions } from '../../../features/permission/hooks';
import { PermissionBadge, ui } from '../../../features/permission/ui';
import { disableQr } from '../../../features/attendance-qr/service';
import type { AttendanceOverrideStatus } from '../../../features/practicum/types';

export default function SesiRoute() {
  const { id } = useLocalSearchParams<{ id?: string | string[] }>();
  const auth = useAuth();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const sessionId = typeof id === 'string' ? id : undefined;
  const detail = useSessionDetail(sessionId);
  const permissionResource = usePermissions();

  const redirect = routeRedirectForRole(auth.profile?.role, 'participant-or-assistant');
  if (redirect) return <Redirect href={redirect} />;
  if (!auth.profile) return <Redirect href="/" />;
  if (!sessionId) return <Redirect href="/jadwal" />;

  function goBack() {
    if (router.canGoBack()) router.back();
    else router.replace('/jadwal');
  }

  if (detail.status === 'loading') {
    return (
      <View style={styles.screen}>
        <PracticumHeader title="Detail Sesi" onBack={goBack} />
        <LoadingState message="Memuat sesi…" />
      </View>
    );
  }

  if (detail.status === 'error') {
    return (
      <View style={styles.screen}>
        <PracticumHeader title="Detail Sesi" onBack={goBack} />
        <ErrorState message={detail.error ?? 'Terjadi kesalahan.'} onRetry={detail.reload} />
      </View>
    );
  }

  if (detail.status === 'missing' || !detail.session || !detail.classItem) {
    return (
      <View style={styles.screen}>
        <PracticumHeader title="Detail Sesi" onBack={goBack} />
        <EmptyState
          title="Sesi tidak ditemukan"
          message="Sesi ini tidak tersedia atau kamu tidak memiliki akses."
          actionLabel="Kembali ke Jadwal"
          onAction={() => router.replace('/jadwal')}
        />
      </View>
    );
  }

  const session = detail.session;
  const classItem = detail.classItem;
  const schedule = detail.schedule;
  const userId = auth.profile.uid;

  if (auth.profile.role === 'asisten') {
    const assistantSession = toAssistantSessionItem(session, classItem, schedule);
    const participants = toAssistantParticipants(
      detail.participants,
      detail.attendance,
      session.status,
      detail.permissions,
      detail.attendanceOverrides,
    );
    const summary = toAttendanceSummary(detail.participants, detail.attendance, detail.attendanceOverrides);

    async function openSession() {
      try {
        await getPracticumRepository().openSession(session.id, userId);
        await detail.reload();
        return { ok: true, message: 'Sesi dibuka.' };
      } catch (cause) {
        const code = (cause as { code?: string })?.code;
        const message = code === 'permission-denied'
          ? 'Akses pembukaan sesi ditolak. Pastikan akun Asisten ditugaskan pada kelas dan Firestore Rules terbaru sudah diterapkan.'
          : practicumErrorMessage(cause);
        return { ok: false, message };
      }
    }

    async function closeSession() {
      try {
        await getPracticumRepository().closeSession(session.id, userId);
        try { await disableQr(session.id); } catch { /* QR may already be unavailable. */ }
        await detail.reload();
        return { ok: true, message: 'Sesi ditutup.' };
      } catch (cause) {
        return { ok: false, message: practicumErrorMessage(cause) };
      }
    }

    async function setParticipantStatus(participantId: string, status: AttendanceOverrideStatus, reason: string) {
      await getPracticumRepository().setAttendanceOverride(session.id, classItem.id, participantId, status, reason);
      await detail.reload();
    }

    return (
      <View style={styles.screen}>
        <SyncStatusBanner
          error={detail.syncError}
          fromCache={detail.fromCache}
          onRetry={detail.retrySync}
        />
        <AssistantSessionDetailScreen
          session={assistantSession}
          summary={summary}
          participants={participants}
          onBack={goBack}
          onOpenSession={openSession}
          onCloseSession={closeSession}
          onOpenRecap={() => router.push(`/sesi/${session.id}/rekap`)}
          sessionId={session.id}
          classId={classItem.id}
          onSetParticipantStatus={setParticipantStatus}
        />
      </View>
    );
  }

  const practitionerSession = toPractitionerSessionDetail(
    session,
    classItem,
    schedule,
    detail.attendance,
    userId,
    detail.attendanceOverrides.find((item) => item.userId === userId) ?? null,
  );
  const myPermission = permissionResource.data.find(
    (p) => p.sessionId === session.id && p.userId === userId,
  );
  if (!detail.attendanceOverrides.some((item) => item.userId === userId) && myPermission && practitionerSession.myAttendance.status !== 'hadir') {
    if (myPermission.status === 'approved') practitionerSession.myAttendance.status = 'izin';
    if (myPermission.status === 'pending')
      practitionerSession.myAttendance.status = 'izin-menunggu';
  }

  return (
    <View style={styles.screen}>
      <SyncStatusBanner
        error={detail.syncError}
        fromCache={detail.fromCache}
        onRetry={detail.retrySync}
      />
      <SessionDetailScreen
        session={practitionerSession}
        onBack={goBack}
        onOpenAttendance={() => router.push(`/sesi/${session.id}/presensi`)}
      />
      {session.status === 'open' && practitionerSession.myAttendance.status === 'belum-presensi' ? (
        <View style={{ paddingHorizontal: 16, paddingTop: 4, width: '100%', maxWidth: 900, alignSelf: 'center' }}>
          <ActionButton title="Scan QR Presensi" secondary onPress={() => router.push({ pathname: '/qr-attendance', params: { sessionId } })} />
        </View>
      ) : null}
      <View
        style={{
          paddingHorizontal: 16,
          paddingTop: 4,
          paddingBottom: Math.max(insets.bottom, 16),
          gap: 8,
          width: '100%',
          maxWidth: 900,
          alignSelf: 'center',
        }}
      >
        {myPermission ? (
          <View style={ui.row}>
            <PermissionBadge status={myPermission.status} />
            <ActionButton
              title="Lihat izin"
              secondary
              onPress={() => router.push(`/izin/${myPermission.id}`)}
            />
          </View>
        ) : (
          <ActionButton
            title="Berhalangan hadir? Ajukan izin"
            secondary
            disabled={
              session.status === 'cancelled' ||
              practitionerSession.myAttendance.status === 'hadir' ||
              permissionResource.status !== 'ready'
            }
            onPress={() =>
              router.push({ pathname: '/izin/new', params: { sessionId: session.id } })
            }
          />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
});
