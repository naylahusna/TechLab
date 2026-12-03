import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { ActionButton } from '../../components/ActionButton';
import { StatusChip } from '../../components/StatusChip';
import { Text } from '../../components/Text';
import { roleLabels } from '../../core/roles';
import { colors, controls, radius, spacing } from '../../theme/tokens';
import { useAuth } from '../auth/AuthProvider';
import { useTabBarScroll } from '../../core/tab-bar-scroll';
import { formatIdr, formatPaymentDateTime } from '../payment/types';
import { PracticumHeader } from '../practicum/components/PracticumHeader';
import { EmptyState, ErrorState, LoadingState } from '../practicum/components/StateViews';
import { initialsFor } from '../practicum/profile-view';
import { ScreenHeader } from '../practitioner/components/ScreenHeader';
import { useAslabDashboard } from './hooks';
import {
  buildAslabDashboardMetrics,
  dashboardPeriodOptions,
  formatWibTimeRange,
  labStatusChip,
  sessionStatusChip,
  type DashboardPeriod,
} from './metrics';

export function AslabDashboardScreen({ embeddedInTab = false }: { embeddedInTab?: boolean }) {
  const router = useRouter();
  const { profile } = useAuth();
  const resource = useAslabDashboard();
  const [period, setPeriod] = useState<DashboardPeriod>('day');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const onScroll = useTabBarScroll();

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  const metrics = useMemo(() => {
    if (!resource.data) return null;
    return buildAslabDashboardMetrics({
      scopedCourseNames: resource.data.scopedCourseNames,
      labs: resource.data.labs,
      courseSettings: resource.data.courseSettings,
      labManagers: resource.data.labManagers,
      classes: resource.data.activity.classes,
      schedules: resource.data.activity.schedules,
      sessions: resource.data.activity.sessions,
      bills: resource.data.bills,
      practitioners: resource.data.practitioners,
      period,
      nowMs,
    });
  }, [resource.data, period, nowMs]);

  return (
    <View style={styles.screen}>
      <ScrollView contentContainerStyle={styles.scrollContent} onScroll={onScroll} scrollEventThrottle={16}>
        {embeddedInTab ? (
          <ScreenHeader
            title="Dashboard Aslab"
            showMascot
            subtitle="Pantau lab dalam cakupan mata kuliah, aktivitas real-time, dan pemasukan terverifikasi."
            roleLabel={profile ? roleLabels[profile.role] : 'Aslab'}
            greeting={profile?.name}
            initials={profile ? initialsFor(profile.name) : undefined}
          />
        ) : (
          <PracticumHeader
            title="Dashboard Aslab."
            eyebrow="Ringkasan lab · Peserta · Pemasukan"
            subtitle="Pantau lab dalam cakupan mata kuliah, aktivitas real-time, dan pemasukan terverifikasi."
            onBack={() => {
              if (router.canGoBack()) router.back();
              else router.replace('/profil');
            }}
          />
        )}
        <View style={styles.content}>
        {resource.status === 'loading' && <LoadingState message="Memuat dashboard Aslab…" />}
        {resource.status === 'error' && (
          <ErrorState
            message={resource.error ?? 'Gagal memuat dashboard Aslab.'}
            onRetry={resource.retry}
          />
        )}
        {resource.cached && (
          <View style={styles.notice}>
            <Text style={styles.copy}>
              Menampilkan data tersimpan di perangkat. Sambungkan internet untuk melihat status lab
              dan pemasukan terbaru dari server.
            </Text>
          </View>
        )}

        {resource.status === 'ready' && metrics && (
          <>
            {metrics.scopedCourseNames.length === 0 ? (
              <EmptyState
                title="Cakupan mata kuliah belum diatur"
                message="Akun Aslab ini belum memiliki mata kuliah pada aslabScopes. Hubungi pengelola untuk menetapkan cakupan mata kuliah."
              />
            ) : (
              <>
                <View style={styles.scopeRow}>
                  {metrics.scopedCourseNames.map((course) => (
                    <View key={course} style={styles.scopeChip}>
                      <Text style={styles.scopeText}>{course}</Text>
                    </View>
                  ))}
                </View>

                <View style={styles.periodBar}>
                  {dashboardPeriodOptions.map((opt) => {
                    const selected = opt.key === period;
                    return (
                      <Pressable
                        key={opt.key}
                        testID={`dashboard-period-${opt.key}`}
                        accessibilityRole="button"
                        accessibilityState={{ selected }}
                        onPress={() => setPeriod(opt.key)}
                        style={({ pressed }) => [
                          styles.periodBtn,
                          selected && styles.periodBtnSelected,
                          pressed && styles.pressed,
                        ]}
                      >
                        <Text style={[styles.periodLabel, selected && styles.periodLabelSelected]}>
                          {opt.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
                <Text style={styles.periodHint}>Periode aktif: {metrics.periodLabel}</Text>

                <View style={styles.revenueCard}>
                  <Text style={styles.eyebrow}>PEMASUKAN DENDA TERVERIFIKASI</Text>
                  <Text style={styles.revenueValue}>{formatIdr(metrics.verifiedRevenueIdr)}</Text>
                  <Text style={styles.meta}>
                    {metrics.verifiedPaidCount} transaksi lunas terverifikasi pada periode ini
                    {metrics.pendingBillsCount > 0
                      ? ` · ${metrics.pendingBillsCount} tagihan belum lunas/pending (tidak dihitung)`
                      : ''}
                  </Text>
                </View>

                <View style={styles.kpiRow}>
                  <View style={styles.kpiCard}>
                    <Text style={styles.eyebrow}>LAB AKTIF</Text>
                    <Text style={styles.kpiValue}>{metrics.totalLabs}</Text>
                    <Text style={styles.meta}>{metrics.ongoingLabsCount} sedang berlangsung</Text>
                  </View>
                  <View style={styles.kpiCard}>
                    <Text style={styles.eyebrow}>PRAKTIKAN</Text>
                    <Text style={styles.kpiValue}>{metrics.uniquePractitioners}</Text>
                    <Text style={styles.meta}>{metrics.totalEnrollments} total penugasan</Text>
                  </View>
                </View>

                <View style={styles.sectionCard}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.eyebrow}>PRAKTIKAN DENGAN TAGIHAN</Text>
                    <Text style={styles.meta}>
                      {metrics.outstandingBills.reduce((count, item) => count + item.billCount, 0)} tagihan
                    </Text>
                  </View>
                  {metrics.outstandingBills.length === 0 ? (
                    <Text style={styles.mutedCopy}>Tidak ada tagihan yang belum lunas.</Text>
                  ) : (
                    metrics.outstandingBills.map((item) => (
                      <View key={`${item.studentUid}-${item.classId}`} style={styles.rowItem}>
                        <View style={styles.rowBetween}>
                          <Text style={styles.itemTitle} numberOfLines={1}>{item.studentName}</Text>
                          <Text style={styles.outstandingAmount}>{formatIdr(item.amountIdr)}</Text>
                        </View>
                        <Text style={styles.meta}>NIM {item.studentNumber}</Text>
                        <Text style={styles.copy}>{item.courseName} · {item.className}</Text>
                        <Text style={styles.meta}>{item.billCount} tagihan belum lunas</Text>
                      </View>
                    ))
                  )}
                </View>

                <ActionButton
                  secondary
                  title="Buka Peta Aktivitas Lab (Maps)"
                  onPress={() => router.push('/maps')}
                />

                <View style={styles.sectionCard}>
                  <Text style={styles.eyebrow}>STATUS TIAP LABORATORIUM</Text>
                  {metrics.labSummaries.length === 0 ? (
                    <Text style={styles.mutedCopy}>
                      Belum ada laboratorium aktif yang terhubung ke mata kuliah dalam cakupan kamu.
                    </Text>
                  ) : (
                    metrics.labSummaries.map((lab) => {
                      const chip = labStatusChip(lab.status);
                      const highlighted = lab.ongoing ?? lab.upcoming;
                      return (
                        <View key={lab.labId} style={styles.rowItem}>
                          <View style={styles.rowBetween}>
                            <View style={styles.flexFill}>
                              <Text style={styles.itemTitle}>{lab.name}</Text>
                              {!!lab.building && <Text style={styles.meta}>{lab.building}</Text>}
                            </View>
                            <StatusChip label={chip.label} tone={chip.tone} />
                          </View>
                          {highlighted ? (
                            <Text style={styles.copy}>
                              {highlighted.courseName} · {highlighted.className} ·{' '}
                              {highlighted.title} ({formatWibTimeRange(highlighted.startMs, highlighted.endMs)})
                            </Text>
                          ) : (
                            <Text style={styles.mutedCopy}>
                              Tidak ada kegiatan berlangsung atau terjadwal berikutnya.
                            </Text>
                          )}
                        </View>
                      );
                    })
                  )}
                </View>

                <View style={styles.sectionCard}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.eyebrow}>RIWAYAT KEGIATAN PERIODE INI</Text>
                    <Text style={styles.meta}>{metrics.periodActivities.length} jadwal</Text>
                  </View>
                  {metrics.periodActivities.length === 0 ? (
                    <Text style={styles.mutedCopy}>
                      Tidak ada jadwal kegiatan pada periode {metrics.periodLabel}.
                    </Text>
                  ) : (
                    metrics.periodActivities.map((act) => {
                      const chip = sessionStatusChip(act.status);
                      return (
                        <View key={act.scheduleId} style={styles.rowItem}>
                          <View style={styles.rowBetween}>
                            <Text style={styles.itemTitle} numberOfLines={1}>
                              {act.title}
                            </Text>
                            <StatusChip label={chip.label} tone={chip.tone} />
                          </View>
                          <Text style={styles.meta}>
                            {act.courseName} · {act.className} · {act.location}
                          </Text>
                          <Text style={styles.meta}>
                            {formatWibTimeRange(act.startMs, act.endMs)}
                          </Text>
                        </View>
                      );
                    })
                  )}
                </View>

                <View style={styles.sectionCard}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.eyebrow}>RIWAYAT PEMASUKAN TERVERIFIKASI</Text>
                    <Text style={styles.meta}>{metrics.verifiedTransactions.length} lunas</Text>
                  </View>
                  {metrics.verifiedTransactions.length === 0 ? (
                    <Text style={styles.mutedCopy}>
                      Belum ada transaksi denda terverifikasi pada periode {metrics.periodLabel}.
                    </Text>
                  ) : (
                    metrics.verifiedTransactions.map((tx) => (
                      <Pressable
                        key={tx.billId}
                        accessibilityRole="button"
                        onPress={() => router.push(`/tagihan/${tx.billId}`)}
                        style={({ pressed }) => [styles.rowItem, pressed && styles.pressed]}
                      >
                        <View style={styles.rowBetween}>
                          <Text style={styles.txAmount}>{formatIdr(tx.amountIdr)}</Text>
                          <Text style={styles.meta}>
                            {formatPaymentDateTime(new Date(tx.paidAtMs))}
                          </Text>
                        </View>
                        <Text style={styles.copy}>{tx.archiveLabel}</Text>
                        <Text style={styles.meta}>
                          {tx.courseName ? `${tx.courseName} · ` : ''}
                          {tx.paymentType ?? 'Midtrans Sandbox'}
                          {tx.paidOrderId ? ` · ${tx.paidOrderId}` : ''}
                        </Text>
                      </Pressable>
                    ))
                  )}
                </View>
              </>
            )}
          </>
        )}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  scrollContent: { paddingBottom: spacing.xxxl },
  content: {
    padding: spacing.lg,
    gap: spacing.md,
    paddingBottom: spacing.xxxl,
    maxWidth: 720,
    width: '100%',
    alignSelf: 'center',
  },
  notice: { backgroundColor: colors.lavender, borderRadius: radius.lg, padding: spacing.lg },
  scopeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  scopeChip: {
    backgroundColor: colors.paleBlue,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
  },
  scopeText: { color: colors.blue, fontSize: 12, fontWeight: '800' },
  periodBar: {
    flexDirection: 'row',
    backgroundColor: colors.white,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.line,
    padding: spacing.xs,
    gap: spacing.xs,
  },
  periodBtn: {
    flex: 1,
    borderRadius: radius.md,
    minHeight: controls.touchHeight,
    justifyContent: 'center',
    alignItems: 'center',
  },
  periodBtnSelected: { backgroundColor: colors.blue },
  periodLabel: { color: colors.navy, fontSize: 13, fontWeight: '700' },
  periodLabelSelected: { color: colors.white },
  periodHint: { color: colors.muted, fontSize: 12, textAlign: 'center' },
  revenueCard: {
    backgroundColor: colors.lime,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: '#DBEEA0',
    padding: spacing.xl,
    gap: spacing.xs,
  },
  revenueValue: { color: colors.navy, fontSize: 30, fontWeight: '800', letterSpacing: -0.6 },
  kpiRow: { flexDirection: 'row', gap: spacing.md },
  kpiCard: {
    flex: 1,
    backgroundColor: colors.white,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.line,
    padding: spacing.lg,
    gap: spacing.xs,
  },
  kpiValue: { color: colors.navy, fontSize: 26, fontWeight: '800' },
  sectionCard: {
    backgroundColor: colors.white,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.line,
    padding: spacing.xl,
    gap: spacing.md,
  },
  rowItem: {
    borderTopWidth: 1,
    borderTopColor: colors.line,
    paddingTop: spacing.md,
    gap: spacing.xs,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  flexFill: { flex: 1 },
  eyebrow: { color: colors.muted, fontSize: 11, fontWeight: '800', letterSpacing: 0.9 },
  itemTitle: { color: colors.navy, fontSize: 15, fontWeight: '800', flex: 1 },
  txAmount: { color: colors.success, fontSize: 16, fontWeight: '800' },
  outstandingAmount: { color: colors.danger, fontSize: 15, fontWeight: '800' },
  copy: { color: colors.navy, fontSize: 13, lineHeight: 20 },
  mutedCopy: { color: colors.muted, fontSize: 13, lineHeight: 20 },
  meta: { color: colors.muted, fontSize: 12, lineHeight: 18 },
  pressed: { opacity: 0.78 },
});
