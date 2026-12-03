import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useRouter } from 'expo-router';
import { Animated, Easing, Pressable, ScrollView, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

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

function DashboardFolder({ children, style, compact = false }: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  compact?: boolean;
}) {
  return (
    <View style={[styles.folderShell, compact && styles.folderCompact]}>
      <View pointerEvents="none" accessible={false} style={styles.folderTab} />
      <View style={[styles.sectionCard, style]}>{children}</View>
    </View>
  );
}

function DashboardPeriodTabs({ period, onChange }: {
  period: DashboardPeriod;
  onChange: (period: DashboardPeriod) => void;
}) {
  const [trackWidth, setTrackWidth] = useState(0);
  const selectedIndex = dashboardPeriodOptions.findIndex((option) => option.key === period);
  const [position] = useState(() => new Animated.Value(selectedIndex));
  const tabWidth = Math.max(0, (trackWidth - spacing.xs * (dashboardPeriodOptions.length - 1)) / dashboardPeriodOptions.length);

  useEffect(() => {
    const animation = Animated.timing(position, {
      toValue: selectedIndex,
      duration: 240,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [position, selectedIndex]);

  return (
    <View style={styles.periodBar}>
      <View style={styles.periodTrack} onLayout={(event) => setTrackWidth(event.nativeEvent.layout.width)}>
        {trackWidth > 0 && (
          <Animated.View
            pointerEvents="none"
            accessible={false}
            style={[
              styles.periodHighlight,
              { width: tabWidth, transform: [{ translateX: Animated.multiply(position, tabWidth + spacing.xs) }] },
            ]}
          />
        )}
        {dashboardPeriodOptions.map((option) => {
          const selected = option.key === period;
          return (
            <Pressable
              key={option.key}
              testID={`dashboard-period-${option.key}`}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              onPress={() => onChange(option.key)}
              style={({ pressed }) => [styles.periodBtn, pressed && styles.pressed]}
            >
              <Text style={[styles.periodLabel, selected && styles.periodLabelSelected]}>{option.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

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

                <DashboardPeriodTabs period={period} onChange={setPeriod} />
                <Text style={styles.periodHint}>Periode aktif: {metrics.periodLabel}</Text>

                <DashboardFolder style={styles.revenueCard}>
                  <Text style={styles.eyebrow}>PEMASUKAN DENDA TERVERIFIKASI</Text>
                  <Text style={styles.revenueValue}>{formatIdr(metrics.verifiedRevenueIdr)}</Text>
                  <Text style={styles.meta}>
                    {metrics.verifiedPaidCount} transaksi lunas terverifikasi pada periode ini
                    {metrics.pendingBillsCount > 0
                      ? ` · ${metrics.pendingBillsCount} tagihan belum lunas/pending (tidak dihitung)`
                      : ''}
                  </Text>
                </DashboardFolder>

                <View style={styles.kpiRow}>
                  <DashboardFolder compact style={styles.kpiCard}>
                    <Text style={styles.eyebrow}>LAB AKTIF</Text>
                    <Text style={styles.kpiValue}>{metrics.totalLabs}</Text>
                    <Text style={styles.meta}>{metrics.ongoingLabsCount} sedang berlangsung</Text>
                  </DashboardFolder>
                  <DashboardFolder compact style={styles.kpiCard}>
                    <Text style={styles.eyebrow}>PRAKTIKAN</Text>
                    <Text style={styles.kpiValue}>{metrics.uniquePractitioners}</Text>
                    <Text style={styles.meta}>{metrics.totalEnrollments} total penugasan</Text>
                  </DashboardFolder>
                </View>

                <DashboardFolder>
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
                </DashboardFolder>

                <ActionButton
                  secondary
                  title="Buka Peta Aktivitas Lab (Maps)"
                  onPress={() => router.push('/maps')}
                />

                <DashboardFolder>
                  <View style={styles.sectionHeading}>
                    <Text accessibilityRole="header" style={styles.sectionTitle}>Status laboratorium</Text>
                    <Text style={styles.meta}>{metrics.labSummaries.length} lab dalam cakupanmu</Text>
                  </View>
                  {metrics.labSummaries.length === 0 ? (
                    <Text style={styles.mutedCopy}>
                      Belum ada laboratorium aktif yang terhubung ke mata kuliah dalam cakupan kamu.
                    </Text>
                  ) : (
                    metrics.labSummaries.map((lab) => {
                      const chip = labStatusChip(lab.status);
                      const highlighted = lab.ongoing ?? lab.upcoming;
                      return (
                        <View key={lab.labId} style={styles.detailItem}>
                          <View style={styles.itemHeading}>
                            <Text style={styles.detailTitle}>{lab.name}</Text>
                            <StatusChip label={chip.label} tone={chip.tone} />
                          </View>
                          {!!lab.building && <Text style={styles.meta}>{lab.building}</Text>}
                          {highlighted ? (
                            <View style={styles.activityDetails}>
                              <Text style={styles.courseTitle}>{highlighted.courseName}</Text>
                              <Text style={styles.meta}>{highlighted.className} · {highlighted.title}</Text>
                              <View style={styles.timeStrip}>
                                <Text style={styles.timeText}>{formatWibTimeRange(highlighted.startMs, highlighted.endMs)}</Text>
                              </View>
                            </View>
                          ) : (
                            <Text style={styles.mutedCopy}>
                              Tidak ada kegiatan berlangsung atau terjadwal berikutnya.
                            </Text>
                          )}
                        </View>
                      );
                    })
                  )}
                </DashboardFolder>

                <DashboardFolder>
                  <View style={styles.sectionHeading}>
                    <Text accessibilityRole="header" style={styles.sectionTitle}>Riwayat kegiatan</Text>
                    <Text style={styles.meta}>{metrics.periodActivities.length} jadwal · {metrics.periodLabel}</Text>
                  </View>
                  {metrics.periodActivities.length === 0 ? (
                    <Text style={styles.mutedCopy}>
                      Tidak ada jadwal kegiatan pada periode {metrics.periodLabel}.
                    </Text>
                  ) : (
                    metrics.periodActivities.map((act) => {
                      const chip = sessionStatusChip(act.status);
                      return (
                        <View key={act.scheduleId} style={styles.detailItem}>
                          <View style={styles.itemHeading}>
                            <Text style={styles.detailTitle}>
                              {act.title}
                            </Text>
                            <StatusChip label={chip.label} tone={chip.tone} />
                          </View>
                          <Text style={styles.courseTitle}>{act.courseName}</Text>
                          <Text style={styles.meta}>{act.className}</Text>
                          <Text style={styles.meta}>{act.location}</Text>
                          <View style={styles.timeStrip}>
                            <Text style={styles.timeText}>{formatWibTimeRange(act.startMs, act.endMs)}</Text>
                          </View>
                        </View>
                      );
                    })
                  )}
                </DashboardFolder>

                <DashboardFolder>
                  <View style={styles.sectionHeading}>
                    <Text accessibilityRole="header" style={styles.sectionTitle}>Pemasukan terverifikasi</Text>
                    <Text style={styles.meta}>{metrics.verifiedTransactions.length} transaksi lunas · {metrics.periodLabel}</Text>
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
                        accessibilityLabel={`Lihat pembayaran ${formatIdr(tx.amountIdr)}, ${tx.archiveLabel}`}
                        onPress={() => router.push(`/tagihan/${tx.billId}`)}
                        style={({ pressed }) => [styles.detailItem, pressed && styles.pressed]}
                      >
                        <View style={styles.itemHeading}>
                          <Text style={styles.revenueAmount}>{formatIdr(tx.amountIdr)}</Text>
                          <StatusChip label="Lunas" tone="success" />
                        </View>
                        <Text style={styles.courseTitle}>{tx.archiveLabel}</Text>
                        {!!tx.courseName && <Text style={styles.meta}>{tx.courseName}</Text>}
                        <Text style={styles.meta}>{tx.paymentType ?? 'Midtrans Sandbox'}</Text>
                        {!!tx.paidOrderId && <Text style={styles.orderId}>ID transaksi: {tx.paidOrderId}</Text>}
                        <View style={styles.transactionFooter}>
                          <Text style={styles.transactionDate}>{formatPaymentDateTime(new Date(tx.paidAtMs))}</Text>
                          <Text style={styles.detailLink}>Detail ↗</Text>
                        </View>
                      </Pressable>
                    ))
                  )}
                </DashboardFolder>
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
  folderShell: { position: 'relative', marginTop: 8, paddingTop: 7 },
  folderCompact: { flex: 1, minWidth: 0 },
  folderTab: {
    position: 'absolute', top: 0, left: 18, width: 88, height: 17,
    borderTopLeftRadius: 10, borderTopRightRadius: 10, backgroundColor: '#D9F58A',
  },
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
    backgroundColor: colors.white,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.line,
    padding: spacing.xs,
  },
  periodTrack: {
    position: 'relative',
    flexDirection: 'row',
    gap: spacing.xs,
  },
  periodHighlight: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    borderRadius: radius.md,
    backgroundColor: colors.blue,
  },
  periodBtn: {
    flex: 1,
    borderRadius: radius.md,
    minHeight: controls.touchHeight,
    justifyContent: 'center',
    alignItems: 'center',
  },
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
    flexGrow: 1,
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
  sectionHeading: { gap: 4, paddingBottom: 4 },
  sectionTitle: { color: colors.navy, fontSize: 17, lineHeight: 24, fontWeight: '800' },
  detailItem: { backgroundColor: colors.background, borderRadius: 16, padding: 14, gap: 6 },
  itemHeading: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 },
  detailTitle: { color: colors.navy, fontSize: 15, lineHeight: 22, fontWeight: '800', flexGrow: 1, flexShrink: 1, flexBasis: '60%' },
  courseTitle: { color: colors.navy, fontSize: 13, lineHeight: 20, fontWeight: '600' },
  activityDetails: { borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 10, marginTop: 4, gap: 6 },
  timeStrip: { alignSelf: 'flex-start', backgroundColor: colors.paleBlue, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 7, marginTop: 4, maxWidth: '100%' },
  timeText: { color: colors.blue, fontSize: 12, lineHeight: 18, fontWeight: '700' },
  revenueAmount: { color: colors.success, fontSize: 21, lineHeight: 28, fontWeight: '800', flexShrink: 1 },
  orderId: { color: colors.muted, fontSize: 11, lineHeight: 17 },
  transactionFooter: { borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 10, marginTop: 4, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  transactionDate: { color: colors.muted, fontSize: 12, lineHeight: 18, flexShrink: 1 },
  detailLink: { color: colors.blue, fontSize: 12, lineHeight: 18, fontWeight: '700' },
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
