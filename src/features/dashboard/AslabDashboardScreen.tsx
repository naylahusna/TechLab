import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { ActionButton } from '../../components/ActionButton';
import { Text } from '../../components/Text';
import { colors } from '../../theme/tokens';
import { formatIdr, formatPaymentDateTime } from '../payment/types';
import { PracticumHeader } from '../practicum/components/PracticumHeader';
import { EmptyState, ErrorState, LoadingState } from '../practicum/components/StateViews';
import { useAslabDashboard } from './hooks';
import {
  buildAslabDashboardMetrics,
  dashboardPeriodOptions,
  formatWibTimeRange,
  type DashboardPeriod,
} from './metrics';

function labStatusTone(status: 'ongoing' | 'upcoming' | 'idle') {
  switch (status) {
    case 'ongoing':
      return { backgroundColor: colors.lime, color: colors.success, label: 'Berlangsung' };
    case 'upcoming':
      return { backgroundColor: colors.paleBlue, color: colors.blue, label: 'Berikutnya' };
    case 'idle':
      return { backgroundColor: colors.line, color: colors.muted, label: 'Kosong' };
  }
}

function sessionStatusLabel(status: 'scheduled' | 'open' | 'closed' | 'cancelled') {
  switch (status) {
    case 'open':
      return 'Dibuka';
    case 'closed':
      return 'Selesai';
    case 'cancelled':
      return 'Dibatalkan';
    case 'scheduled':
      return 'Terjadwal';
  }
}

export function AslabDashboardScreen() {
  const router = useRouter();
  const resource = useAslabDashboard();
  const [period, setPeriod] = useState<DashboardPeriod>('day');
  const [nowMs, setNowMs] = useState(() => Date.now());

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
      period,
      nowMs,
    });
  }, [resource.data, period, nowMs]);

  return (
    <View style={styles.screen}>
      <PracticumHeader
        title="Dashboard Aslab."
        eyebrow="Ringkasan lab · Peserta · Pemasukan"
        subtitle="Pantau lab dalam cakupan mata kuliah, aktivitas real-time, dan pemasukan terverifikasi."
        onBack={() => {
          if (router.canGoBack()) router.back();
          else router.replace('/profil');
        }}
      />
      <ScrollView contentContainerStyle={styles.content}>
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
                    <Text style={styles.eyebrow}>PRAKTIKAN UNIK</Text>
                    <Text style={styles.kpiValue}>{metrics.uniquePractitioners}</Text>
                    <Text style={styles.meta}>{metrics.totalEnrollments} total penugasan</Text>
                  </View>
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
                      const tone = labStatusTone(lab.status);
                      const highlighted = lab.ongoing ?? lab.upcoming;
                      return (
                        <View key={lab.labId} style={styles.rowItem}>
                          <View style={styles.rowBetween}>
                            <View style={{ flex: 1 }}>
                              <Text style={styles.itemTitle}>{lab.name}</Text>
                              {!!lab.building && <Text style={styles.meta}>{lab.building}</Text>}
                            </View>
                            <View
                              style={[styles.badge, { backgroundColor: tone.backgroundColor }]}
                            >
                              <Text style={[styles.badgeText, { color: tone.color }]}>
                                {tone.label}
                              </Text>
                            </View>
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
                    metrics.periodActivities.map((act) => (
                      <View key={act.scheduleId} style={styles.rowItem}>
                        <View style={styles.rowBetween}>
                          <Text style={styles.itemTitle} numberOfLines={1}>
                            {act.title}
                          </Text>
                          <Text style={styles.statusTag}>{sessionStatusLabel(act.status)}</Text>
                        </View>
                        <Text style={styles.meta}>
                          {act.courseName} · {act.className} · {act.location}
                        </Text>
                        <Text style={styles.meta}>
                          {formatWibTimeRange(act.startMs, act.endMs)}
                        </Text>
                      </View>
                    ))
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
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: {
    padding: 16,
    gap: 14,
    paddingBottom: 32,
    maxWidth: 720,
    width: '100%',
    alignSelf: 'center',
  },
  notice: { backgroundColor: colors.lavender, borderRadius: 20, padding: 16 },
  scopeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  scopeChip: {
    backgroundColor: colors.paleBlue,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  scopeText: { color: colors.blue, fontSize: 12, fontWeight: '800' },
  periodBar: {
    flexDirection: 'row',
    backgroundColor: colors.white,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.line,
    padding: 4,
    gap: 4,
  },
  periodBtn: {
    flex: 1,
    borderRadius: 16,
    paddingVertical: 10,
    alignItems: 'center',
  },
  periodBtnSelected: { backgroundColor: colors.blue },
  periodLabel: { color: colors.navy, fontSize: 13, fontWeight: '700' },
  periodLabelSelected: { color: colors.white },
  periodHint: { color: colors.muted, fontSize: 12, textAlign: 'center' },
  revenueCard: {
    backgroundColor: colors.lime,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: '#DBEEA0',
    padding: 20,
    gap: 4,
  },
  revenueValue: { color: colors.navy, fontSize: 30, fontWeight: '800', letterSpacing: -0.6 },
  kpiRow: { flexDirection: 'row', gap: 12 },
  kpiCard: {
    flex: 1,
    backgroundColor: colors.white,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.line,
    padding: 16,
    gap: 4,
  },
  kpiValue: { color: colors.navy, fontSize: 26, fontWeight: '800' },
  sectionCard: {
    backgroundColor: colors.white,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: colors.line,
    padding: 20,
    gap: 12,
  },
  rowItem: {
    borderTopWidth: 1,
    borderTopColor: colors.line,
    paddingTop: 12,
    gap: 4,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  eyebrow: { color: colors.muted, fontSize: 11, fontWeight: '800', letterSpacing: 0.9 },
  itemTitle: { color: colors.navy, fontSize: 15, fontWeight: '800', flex: 1 },
  txAmount: { color: colors.success, fontSize: 16, fontWeight: '800' },
  copy: { color: colors.navy, fontSize: 13, lineHeight: 20 },
  mutedCopy: { color: colors.muted, fontSize: 13, lineHeight: 20 },
  meta: { color: colors.muted, fontSize: 12, lineHeight: 18 },
  badge: { borderRadius: 999, paddingHorizontal: 11, paddingVertical: 4 },
  badgeText: { fontSize: 11, fontWeight: '800' },
  statusTag: { color: colors.blue, fontSize: 12, fontWeight: '800' },
  pressed: { opacity: 0.78 },
});
